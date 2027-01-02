import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseBalanceHeatCsv,
  UNDERHEAT_GROUP_MT_THRESHOLD,
  isUnderheatGroup,
  diffNewBalanceHeatGroupKeys,
  roundToNearest15Min,
  formatDurationLabel,
  computeDayCutoffIndex,
  detectVdGreenTransitions,
  recalculateSequence,
  computeScheduledCounts,
  computeUncastedScheduledCounts,
  computeScheduledDetails,
  getHeatStage,
  isHeatCasted,
  isHeatCommitted,
  summarizeHeatStages,
  groupDragHeatCount,
  isGroupHtc,
  isGroupPromiseAtRisk,
  getAgedGroupPriorities,
  buildAutoSequencePlan,
  checkUnderheatOverflow,
  mapOrderTypeFromSupply,
  isHtcBlueOrderType,
  isYellowGoodsOrderType,
  orderTypeColorFor,
  inferNonHtcOrderType,
  bayFromPlateThickness,
  suggestNextDateTitle,
  rowFromBalanceHeat,
  createBreakRow,
  diffRows,
  HistoryStack,
  rowsToCsv,
  computeWidthBreakdown,
  computeBlockStats,
  detectSequenceWarnings,
  detectSequenceAlerts,
  computeAlertRanges,
  applySequenceFix,
  checkBalanceHeatMatch,
  normalizeBaseGrade,
  compatEdgeKey,
  checkGradeCompatibility,
  gradeTransitionScore,
  detectGradeCompatAlerts,
  learnGradeTransitionsFromRows,
  parseExcelHeatPaste,
  moveRowIndices,
  applyBulkPatchToIndices,
  expandColorTargetIndices,
  autoColorSequenceChanges,
} from '../public/js/modules/casting-sequencer-core.mjs';

const SAMPLE_CSV = [
  'Campaign Plan No,Serial no,Customer name.,Sales document no,Sales document item,Created On,Thickness,Width,Balance for cast,Balance qty,Bal Plate QTY,Priority,Process Route,casting status,Created On,Casting Grade,Grade Casting',
  'PM 1,10,ACME,6001,10,,300,"1,900",4,220,200,P-1,HTC,OPEN,12/20/2026,OLD-GR,JA35WYNR01-VD',
  'PM 2,11,"BETA, INC",6002,20,,300,"1,900",2,240,210,LAS,NON HTC,OPEN,12/15/2026,,JA35WYNR01-VD',
  'PM 3,12,CLOSED CO,6003,10,,300,"2,100",5,500,480,P-1,HTC,CLOSE,12/01/2026,,JA35WYNR03-VD',
  'PM 4,13,DELTA,6004,10,,300,"2,100",3,230,220,0,HTC,OPEN,12/10/2026,,JA35WYNR03-VD',
].join('\n');

test('parseBalanceHeatCsv filters OPEN only, uses last Created On, groups by T x W x Grade', () => {
  const res = parseBalanceHeatCsv(SAMPLE_CSV);
  assert.equal(res.openCount, 3);
  assert.equal(res.groups.length, 2);
  // Oldest group first: 12/10/2026 (300 x 2100 JA35WYNR03-VD)
  assert.equal(res.groups[0].castingGrade, 'JA35WYNR03-VD');
  assert.equal(res.groups[0].oldestCreatedOn, '10/12/2026');
  assert.equal(res.groups[0].heats, 1);
  // Second group aggregates 220 + 240 = 460 MT -> 2 heats @ 230 MT
  assert.equal(res.groups[1].balanceMt, 460);
  assert.equal(res.groups[1].balanceSlabs, 6);
  assert.equal(res.groups[1].heats, 2);
  assert.equal(res.groups[1].oldestCreatedOn, '15/12/2026');
  assert.equal(res.groups[1].priorityKind, 'priority');
  assert.equal(res.groups[1].rows.length, 2);
  // Rows inside group are sorted Priority first (P-1 before LAS), then oldest Created On.
  assert.equal(res.groups[1].rows[0].customer, 'ACME');
  assert.equal(res.groups[1].rows[0].tentativeHeatLabel, '1/2');
  assert.equal(res.groups[1].rows[1].customer, 'BETA, INC');
  assert.equal(res.groups[1].rows[1].tentativeHeatLabel, '1–2/2');
});

test('recalculateSequence defaults to 22:00, computes CAST END (+1h), +1h BREAK, +3h section-change break, and resets SEQ after BREAK', () => {
  const r1 = { id: '1', kind: 'heat', seq: '', castStart: '', colors: {} };
  const r2 = { id: '2', kind: 'heat', seq: '', castStart: '', colors: {} };
  const brk = createBreakRow('BREAK');
  const r3 = { id: '3', kind: 'heat', seq: '', castStart: '', colors: {} };
  const secBrk = createBreakRow('BREAK // THICKNESS CHANGE TO 260 MM', '#ff9900');
  const r4 = { id: '4', kind: 'heat', seq: '', castStart: '', colors: {} };
  const out = recalculateSequence([r1, r2, brk, r3, secBrk, r4], { autoSeq: true, autoTime: true, startOffset: 6, stepMinutes: 60 });
  assert.equal(out[0].seq, 'L+6');
  assert.equal(out[0].castStart, '22:00');
  assert.equal(out[0].castEnd, '23:00');
  assert.equal(out[1].seq, 'L+7');
  assert.equal(out[1].castStart, '23:00');
  assert.equal(out[1].castEnd, '00:00');
  // Normal BREAK adds 1 hour gap: 00:00 -> 01:00
  assert.equal(out[3].seq, 'L+0');
  assert.equal(out[3].castStart, '01:00');
  assert.equal(out[3].castEnd, '02:00');
  // Section-change BREAK adds 3 hour gap: 02:00 -> 05:00
  assert.equal(out[5].seq, 'L+0');
  assert.equal(out[5].castStart, '05:00');
  assert.equal(out[5].castEnd, '06:00');
});

test('computeScheduledCounts matches normalized dimensions and grades', () => {
  const res = parseBalanceHeatCsv(SAMPLE_CSV);
  const g = res.groups[1];
  const h1 = rowFromBalanceHeat(g, g.rows[0], []); // ACME (P-1, HTC)
  const h2 = rowFromBalanceHeat(g, null, [h1]);
  assert.equal(h1.tapWeight, '235');
  assert.equal(h1.colors.D, '#ea9999'); // 1900 width rose
  // Never green on newly added heats (green is for completion only).
  assert.equal(h1.colors.G, '#ffffff');
  assert.equal(h1.colors.I, '#ffffff');
  const counts = computeScheduledCounts([h1, h2]);
  assert.equal(counts.get(g.key), 2);
});

test('suggestNextDateTitle handles year rollover cleanly', () => {
  assert.equal(suggestNextDateTitle('31/12/2026'), '01/01/2027');
  assert.equal(suggestNextDateTitle('09/11/26'), '10/11/26');
});

test('HistoryStack undo/redo and diffRows work accurately', () => {
  const hist = new HistoryStack();
  const s0 = [];
  const s1 = [createBreakRow('BREAK')];
  hist.push(s0);
  const undone = hist.undo(s1);
  assert.deepEqual(undone, []);
  const redone = hist.redo(undone);
  assert.equal(redone.length, 1);

  const d = diffRows(s1, s0);
  assert.equal(d.added, 1);
  assert.equal(d.total, 1);
  const csv = rowsToCsv(s1);
  assert.match(csv, /BREAK/);
});

test('multi-select helpers: moveRowIndices, applyBulkPatchToIndices, width breakdown, and warnings', () => {
  const h = (id, sec, width, grade, tapWeight = '235') => ({
    id, kind: 'heat', priority: '', seq: '', sec, width, grade, tapWeight,
    route: 'VD', orderType: '', bay: '', hydris: '', castStart: '', castEnd: '',
    colors: { A: '#ffffff', B: '#ffffff', C: '#ffffff', D: '#ffffff', E: '#ffffff', F: '#ffffff', G: '#ffffff', H: '#ffffff', I: '#ffffff', J: '#ffffff', K: '#ffffff', L: '#ffffff' },
  });
  const rows = [
    h('a', '300', '2100', 'G1'),
    h('b', '300', '2300', 'G2'), // width widens!
    createBreakRow('BREAK'),
    h('c', '260', '2000', 'G3'),
  ];
  const warns = detectSequenceWarnings(rows);
  assert.equal(warns.has(0), false);
  assert.match(warns.get(1)[0], /Width widens/);
  assert.equal(warns.has(3), false); // after BREAK -> no warning

  const wb = computeWidthBreakdown(rows);
  assert.equal(wb[0].width, '2300');
  assert.equal(wb.length, 3);

  const bs = computeBlockStats(rows);
  assert.equal(bs.get(0).heats, 2);
  assert.equal(bs.get(3).heats, 1);

  // Move non-contiguous indices [0, 3] together to position 2
  const moved = moveRowIndices(rows, [0, 3], 2);
  assert.deepEqual(moved.map((x) => x.id), ['b', 'a', 'c', moved[3].id]);

  // Bulk patch updates only non-blank fields and colors on selected indices
  const patched = applyBulkPatchToIndices(rows, [0, 1], { bay: 'SHEARLINE', route: '' }, { G: '#34a853', H: '#34a853', I: '#34a853' });
  assert.equal(patched[0].bay, 'SHEARLINE');
  assert.equal(patched[0].route, 'VD'); // preserved since blank
  assert.equal(patched[1].colors.G, '#34a853');
  assert.equal(patched[3].bay, ''); // untouched
});

test('computeScheduledDetails and checkUnderheatOverflow enforce max heat cap', () => {
  const res = parseBalanceHeatCsv(SAMPLE_CSV);
  const g1 = res.groups[0]; // 230 MT -> 1 heat max
  const g2 = res.groups[1]; // 460 MT -> 2 heats max
  const h1 = rowFromBalanceHeat(g1, g1.rows[0], []);
  h1.seq = 'L+0';
  h1.castStart = '13:00';
  const h2 = rowFromBalanceHeat(g2, null, [h1]);
  h2.seq = 'L+1';

  const details = computeScheduledDetails([h1, h2]);
  assert.equal(details.byGroup.get(g1.key).count, 1);
  assert.equal(details.byGroup.get(g1.key).slots[0].seq, 'L+0');
  assert.equal(details.byGroup.get(g1.key).slots[0].sheetRow, 3);
  assert.equal(details.byRowId.get(g1.rows[0].rowId).length, 1);

  // Adding 1 more of g1 (already 1/1) triggers overflow!
  const ov1 = checkUnderheatOverflow(res.groups, [h1, h2], [{ gkey: g1.key, count: 1 }]);
  assert.equal(ov1.length, 1);
  assert.equal(ov1[0].maxHeats, 1);
  assert.equal(ov1[0].inSeq, 1);
  assert.equal(ov1[0].totalAfter, 2);
  assert.equal(ov1[0].shortfallMt, 230);

  // Adding 1 more of g2 (currently 1/2) is allowed (total 2 <= 2)!
  const ok2 = checkUnderheatOverflow(res.groups, [h1, h2], [{ gkey: g2.key, count: 1 }]);
  assert.equal(ok2.length, 0);

  // Adding 2 more of g2 (1 + 2 = 3 > 2) triggers overflow!
  const ov2 = checkUnderheatOverflow(res.groups, [h1, h2], [{ gkey: g2.key, count: 2 }]);
  assert.equal(ov2.length, 1);
  assert.equal(ov2[0].totalAfter, 3);

  // groupDragHeatCount returns remaining heats, or full group count (min 1) when already fully planned.
  const sched = computeScheduledCounts([h1, h2]);
  assert.equal(groupDragHeatCount(g2, sched), 1); // 2 total, 1 in seq -> 1 remaining
  assert.equal(groupDragHeatCount(g1, sched), 1); // 1 total, 1 in seq -> full 1 (triggers Underheat warning)
  assert.equal(groupDragHeatCount({ key: 'big', heats: 25 }, new Map()), 25); // no artificial 20-heat cap
  assert.equal(groupDragHeatCount({ key: 'under', heats: 0 }, new Map()), 1); // 0-heat underheat group -> 1 (triggers warning)
  assert.equal(groupDragHeatCount({ key: 'three', heats: 3 }, new Map()), 3); // 0 in seq -> all 3
});

test('priority sorting and tentative heat buckets (1/3, 2/3, 3/3)', () => {
  const csv = [
    'Thickness,Width,Balance for cast,Balance qty,Priority,casting status,Created On,Grade Casting,Customer name.',
    '300,2000,4,210,LAS,OPEN,12/01/2026,GR-T,LAST CO',
    '300,2000,4,220,,OPEN,12/02/2026,GR-T,NORMAL CO',
    '300,2000,4,130,P-2,OPEN,12/10/2026,GR-T,P2 CO',
    '300,2000,4,120,P-1,OPEN,12/15/2026,GR-T,P1 CO',
  ].join('\n');
  const parsed = parseBalanceHeatCsv(csv);
  assert.equal(parsed.groups.length, 1);
  const g = parsed.groups[0];
  assert.equal(g.heats, 3); // 680 / 230 = 2.96 -> 3
  assert.deepEqual(g.rows.map((r) => r.customer), ['P1 CO', 'P2 CO', 'NORMAL CO', 'LAST CO']);
  assert.deepEqual(g.rows.map((r) => r.tentativeHeatLabel), ['1/3', '1–2/3', '2–3/3', '3/3']);
  assert.equal(g.heatBuckets.length, 3);
  assert.equal(g.heatBuckets[0].priorityCount, 2);
  assert.equal(Math.round(g.heatBuckets[0].mt), 230);
  assert.equal(Math.round(g.heatBuckets[1].mt), 230);
  assert.equal(Math.round(g.heatBuckets[2].mt), 220);
});

test('supply condition Order Type, #00ffff blue, no-green default, and >32mm AB BAY/SHEARLINE majority', () => {
  // Exact confirmed mapping rules
  assert.equal(mapOrderTypeFromSupply('FURNACE NORMALIZING', 'HTC'), 'HTC-FN');
  assert.equal(mapOrderTypeFromSupply('NORMALIZED', 'HTC'), 'HTC-FN');
  assert.equal(mapOrderTypeFromSupply('QUENCHING & TEMPERING', 'HTC'), 'HTC-Q&T');
  assert.equal(mapOrderTypeFromSupply('NORMALIZED & TEMPERED', 'HTC'), 'HTC-Q&T');
  assert.equal(mapOrderTypeFromSupply('FURNACE NORMALIZED & TEMPERING', 'HTC'), 'HTC-Q&T');
  assert.equal(mapOrderTypeFromSupply('QUENCHING', 'HTC'), 'HTC-Q');
  assert.equal(mapOrderTypeFromSupply('QUENCHED/QUENCHED & TEMPERED', 'HTC'), 'HTC-Q');
  assert.equal(mapOrderTypeFromSupply('AUSTENIZING+ ACCELERATED COOLE', 'HTC'), 'HTC-Q');
  // NON HTC must never be labelled FN / Q / Q&T even for AS QUENCHED or NORMALIZED.
  assert.equal(mapOrderTypeFromSupply('AS QUENCHED', 'NON HTC'), '');
  assert.equal(mapOrderTypeFromSupply('FURNACE NORMALIZING', 'NON HTC'), '');
  assert.equal(mapOrderTypeFromSupply('QUENCHING & TEMPERING', 'NON HTC'), '');
  assert.equal(mapOrderTypeFromSupply('NORMALIZING ROLLING', 'NON HTC'), '');
  assert.equal(mapOrderTypeFromSupply('AS ROLLED', 'NON HTC'), '');
  assert.equal(mapOrderTypeFromSupply('TMCP', 'NON HTC'), '');
  assert.equal(bayFromPlateThickness('32'), 'SHEARLINE');
  assert.equal(bayFromPlateThickness('32.1'), 'AB BAY');

  // Mixed heat: Heat 1 = 150 MT (40mm AB BAY, FURNACE NORMALIZING) + 80 MT (20mm SHEARLINE, QUENCHING) -> AB BAY + HTC-FN (#00ffff)
  // Heat 2 = 230 MT (20mm SHEARLINE, AS ROLLED) -> SHEARLINE + blank (#ffffff)
  const csv = [
    'Thickness,Width,SO Thickness,Balance for cast,Balance qty,Supply Condition,Process Route,Priority,casting status,Created On,Grade Casting',
    '300,2100,40,4,150,FURNACE NORMALIZING,HTC,P-1,OPEN,12/01/2026,GR-MIX',
    '300,2100,20,3,80,QUENCHING,HTC,P-2,OPEN,12/02/2026,GR-MIX',
    '300,2100,20,6,230,AS ROLLED,NON HTC,,OPEN,12/03/2026,GR-MIX',
  ].join('\n');
  const g = parseBalanceHeatCsv(csv).groups[0];
  assert.equal(g.heats, 2);
  const heat1 = rowFromBalanceHeat(g, null, [], 0, { bucketIndex: 0 });
  const heat2 = rowFromBalanceHeat(g, null, [heat1], 1, { bucketIndex: 1 });

  assert.equal(heat1.orderType, 'HTC-FN');
  assert.equal(heat1.bay, 'AB BAY');
  assert.equal(heat1.colors.G, '#ffffff');
  assert.equal(heat1.colors.H, '#00ffff');
  assert.equal(heat1.colors.I, '#ffffff');

  assert.equal(heat2.orderType, 'DOMESTIC');
  assert.equal(heat2.bay, 'SHEARLINE');
  assert.equal(heat2.colors.G, '#ffffff');
  assert.equal(heat2.colors.H, '#ffffff');
  assert.equal(heat2.colors.I, '#ffffff');

  // ANY HTC* value gets fluorescent blue #00ffff; Rake overrides NON HTC; Export region/customer detects EXPORT
  assert.equal(isHtcBlueOrderType('HTC-FN (CU-B)'), true);
  assert.equal(isHtcBlueOrderType('HTC-QT (TRIAL)'), true);
  assert.equal(isHtcBlueOrderType('HTC-Q'), true);
  assert.equal(isHtcBlueOrderType('RAKE-KAV'), false);
  assert.equal(inferNonHtcOrderType('RAKE-KAV', 'PRAGATI ISPAT'), 'RAKE-KAV');
  assert.equal(inferNonHtcOrderType('Road', 'TERRA91 INTERNATIONAL PRIVATE LIMITED'), 'DOMESTIC');
  assert.equal(inferNonHtcOrderType('Road', 'ACME STEEL GMBH'), 'EXPORT');
  assert.equal(inferNonHtcOrderType('', 'INDIAN CO', 'EXPORT'), 'EXPORT');

  // Verify Rake number CSV extraction & rowFromBalanceHeat color (white, not blue)
  const rakeCsv = [
    'Thickness,Width,SO Thickness,Balance for cast,Balance qty,Supply Condition,Process Route,Rake number,Customer name.,Priority,casting status,Created On,Grade Casting',
    '300,2030,25,4,230,AS ROLLED,NON HTC,RAKE-KAV,PRAGATI ISPAT,P-1,OPEN,12/01/2026,JAC45AR02-VD',
  ].join('\n');
  const rakeGrp = parseBalanceHeatCsv(rakeCsv).groups[0];
  assert.equal(rakeGrp.rows[0].rakeNumber, 'RAKE-KAV');
  assert.equal(rakeGrp.heatBuckets[0].orderType, 'RAKE-KAV');
  const rakeHeat = rowFromBalanceHeat(rakeGrp, null, [], 0, { bucketIndex: 0 });
  assert.equal(rakeHeat.orderType, 'RAKE-KAV');
  assert.equal(rakeHeat.colors.H, '#ffffff');
});

test('detectSequenceAlerts and applySequenceFix resolve SEC changes and width widening', () => {
  const h = (id, sec, width) => ({
    id, kind: 'heat', priority: '', seq: '', sec, width, grade: 'G1', tapWeight: '235',
    route: 'VD', orderType: '', bay: '', hydris: '', castStart: '', castEnd: '',
    colors: { A: '#ffffff', B: '#ffffff', C: '#ffffff', D: '#ffffff', E: '#ffffff', F: '#ffffff', G: '#ffffff', H: '#ffffff', I: '#ffffff', J: '#ffffff', K: '#ffffff', L: '#ffffff' },
  });
  const rows = [h('a', '300', '2100'), h('b', '300', '2300'), h('c', '260', '2300')];
  const alerts = detectSequenceAlerts(rows);
  assert.equal(alerts.get(1)[0].kind, 'width-widen');
  assert.equal(alerts.get(2)[0].kind, 'sec-change');

  // Fix width widening by sorting block widest -> narrowest
  const sorted = applySequenceFix(rows, alerts.get(1)[0].fixes.find((f) => f.id === 'sort-block-width'));
  assert.deepEqual(sorted.map((x) => x.width), ['2300', '2300', '2100']);

  // Fix width widening by swapping with previous row
  const swapped = applySequenceFix(rows, alerts.get(1)[0].fixes.find((f) => f.id === 'swap-prev'));
  assert.deepEqual(swapped.map((x) => x.id), ['b', 'a', 'c']);

  // Fix SEC change by inserting orange thickness BREAK above with exact format
  const withBreak = applySequenceFix(rows, alerts.get(2)[0].fixes.find((f) => f.id === 'insert-thk-break'));
  assert.equal(withBreak[2].kind, 'break');
  assert.equal(withBreak[2].breakLabel, 'BREAK // THICKNESS CHANGE TO 260 MM');
  assert.equal(withBreak[2].colors.B, '#ff9900');

  // Fix SEC change by matching previous SEC
  const matched = applySequenceFix(rows, alerts.get(2)[0].fixes.find((f) => f.id === 'match-sec'));
  assert.equal(matched[2].sec, '300');

  // Trailing heats after a root alert belong to ONE outer B:I frame ending before next BREAK.
  const blockRows = [h('1', '300', '2100'), h('2', '200', '1820'), h('3', '200', '1820'), h('4', '200', '1820'), createBreakRow('BREAK')];
  const bAlerts = detectSequenceAlerts(blockRows);
  const ranges = computeAlertRanges(blockRows, bAlerts);
  assert.equal(ranges.length, 1);
  assert.deepEqual(ranges[0], { startIdx: 1, endIdx: 3, rootIdx: 1, severity: 'red' });

  // Width jump > 215 mm (narrowing) inside a continuous block triggers width-jump alert; exact 215 mm is allowed; resets after BREAK.
  const jRows = [
    h('j1', '300', '2300'),
    h('j2', '300', '2085'), // exactly 215 mm drop -> allowed
    h('j3', '300', '1860'), // 225 mm drop -> ALERT!
    createBreakRow('BREAK'),
    h('j4', '300', '2300'), // after BREAK -> allowed
    h('j5', '300', '2000'), // 300 mm drop -> ALERT!
    h('j6', '300', '2150'), // widens +150 -> width-widen; sorting block eliminates 300mm jump
  ];
  const jAlerts = detectSequenceAlerts(jRows);
  assert.equal(jAlerts.has(1), false);
  assert.equal(jAlerts.get(2)[0].kind, 'width-jump');
  assert.match(jAlerts.get(2)[0].message, /exceeds 215mm limit/);
  assert.equal(jAlerts.get(2)[0].fixes.some((f) => f.id === 'insert-break'), true);
  assert.equal(jAlerts.get(2)[0].fixes.some((f) => f.id === 'sort-block-width'), false);
  assert.equal(jAlerts.has(4), false);
  assert.equal(jAlerts.get(5)[0].kind, 'width-jump');
  assert.equal(jAlerts.get(5)[0].fixes.some((f) => f.id === 'sort-block-width'), true);
  const jRanges = computeAlertRanges(jRows, jAlerts);
  assert.deepEqual(jRanges, [
    { startIdx: 2, endIdx: 2, rootIdx: 2, severity: 'red' },
    { startIdx: 5, endIdx: 6, rootIdx: 5, severity: 'red' },
  ]);

  // Widening > 215 mm mentions the >215mm limit in width-widen message.
  const wBig = detectSequenceAlerts([h('w1', '300', '2000'), h('w2', '300', '2300')]);
  assert.equal(wBig.get(1)[0].kind, 'width-widen');
  assert.match(wBig.get(1)[0].message, /exceeds 215mm limit/);
});

test('checkBalanceHeatMatch flags missing or over-quantity heats only when SEC/W/Grade are complete', () => {
  const res = parseBalanceHeatCsv(SAMPLE_CSV);
  const g1 = res.groups[0]; // 300 x 2100 JA35WYNR03-VD (1 heat max)
  const makeH = (sec, width, grade) => ({
    id: 'x', kind: 'heat', sec, width, grade, tapWeight: '235',
  });
  // Incomplete row -> null
  assert.equal(checkBalanceHeatMatch(res.groups, [makeH('300', '2100', '')], 0), null);
  // Existing within cap (1/1) -> null
  assert.equal(checkBalanceHeatMatch(res.groups, [makeH('300', '2100', 'JA35WYNR03-VD')], 0), null);
  // Missing grade -> bh-missing
  const miss = checkBalanceHeatMatch(res.groups, [makeH('300', '2100', 'UNKNOWN-VD')], 0);
  assert.equal(miss.kind, 'bh-missing');
  assert.match(miss.message, /Heat missing/i);
  // Over max heats (2/1) -> only excess row (idx 1) is flagged bh-over; first valid heat (idx 0) stays clean.
  assert.equal(checkBalanceHeatMatch(res.groups, [makeH('300', '2100', 'JA35WYNR03-VD'), makeH('300', '2100', 'JA35WYNR03-VD')], 0), null);
  const over = checkBalanceHeatMatch(res.groups, [makeH('300', '2100', 'JA35WYNR03-VD'), makeH('300', '2100', 'JA35WYNR03-VD')], 1);
  assert.equal(over.kind, 'bh-over');
  assert.equal(over.groupKey, g1.key);

  // 3-stage SMS lifecycle: G+H+I green = Casted, G green (with/without H) = Under VD, H green only = Under Tapping, else Planned.
  const stagedHeat = (sec, width, grade, gHex = '#ffffff', hHex = '#ffffff', iHex = '#ffffff') => ({
    id: `s-${sec}-${width}-${grade}-${gHex}-${hHex}-${iHex}`,
    kind: 'heat', sec, width, grade, tapWeight: '235',
    colors: { G: gHex, H: hHex, I: iHex, D: '#ffffff' },
  });
  assert.equal(getHeatStage(stagedHeat('300', '2100', 'G1', '#34a853', '#34a853', '#34a853')), 'casted');
  assert.equal(getHeatStage(stagedHeat('300', '2100', 'G1', '#34a853', '#34a853', '#ffffff')), 'under-vd');
  assert.equal(getHeatStage(stagedHeat('300', '2100', 'G1', '#34a853', '#ffffff', '#ffffff')), 'under-vd');
  assert.equal(getHeatStage(stagedHeat('300', '2100', 'G1', '#ffffff', '#34a853', '#ffffff')), 'under-tapping');
  assert.equal(getHeatStage(stagedHeat('300', '2100', 'G1', '#ffffff', '#00ffff', '#ffffff')), 'planned');
  assert.equal(getHeatStage(stagedHeat('300', '2100', 'G1', '#b6d7a8', '#ffffff', '#ffffff')), 'planned');
  assert.equal(isHeatCasted(stagedHeat('300', '2100', 'G1', '#34a853', '#34a853', '#34a853')), true);
  assert.equal(isHeatCasted(stagedHeat('300', '2100', 'G1', '#34a853', '#ffffff', '#ffffff')), false);
  assert.equal(isHeatCommitted(stagedHeat('300', '2100', 'G1', '#34a853', '#ffffff', '#ffffff')), true);
  assert.equal(isHeatCommitted(stagedHeat('300', '2100', 'G1', '#ffffff', '#34a853', '#ffffff')), true);
  assert.equal(isHeatCommitted(stagedHeat('300', '2100', 'G1', '#ffffff', '#00ffff', '#ffffff')), false);

  const stageSummary = summarizeHeatStages([
    stagedHeat('300', '2100', 'G1', '#34a853', '#34a853', '#34a853'),
    stagedHeat('300', '2100', 'G2', '#34a853', '#ffffff', '#ffffff'),
    stagedHeat('300', '2100', 'G3', '#ffffff', '#34a853', '#ffffff'),
    stagedHeat('300', '2100', 'G4', '#ffffff', '#00ffff', '#ffffff'),
  ]);
  assert.deepEqual(stageSummary, { casted: 1, underVd: 1, underTapping: 1, planned: 1, total: 4 });

  // Active/done stages (Under VD, Under Tapping, Casted) are excluded from missing/over checks AND subtracted from open BH count.
  const castedHeat = (sec, width, grade, gHex = '#34a853') => stagedHeat(sec, width, grade, gHex, '#ffffff', '#ffffff');
  assert.equal(checkBalanceHeatMatch(res.groups, [castedHeat('300', '2100', 'UNKNOWN-VD')], 0), null);
  const mixed = [castedHeat('300', '2100', 'JA35WYNR03-VD'), makeH('300', '2100', 'JA35WYNR03-VD')];
  assert.equal(computeUncastedScheduledCounts(mixed).get(g1.key), 1);
  assert.equal(checkBalanceHeatMatch(res.groups, mixed, 1), null); // 1 planned <= 1 open BH!
  // checkUnderheatOverflow counts ALL heats in sequence (incl. VD/Tapping/Casted) and attaches stageCounts.
  const uhWithCasted = checkUnderheatOverflow(res.groups, [castedHeat('300', '2100', 'JA35WYNR03-VD')], [{ gkey: g1.key, count: 1 }]);
  assert.equal(uhWithCasted.length, 1);
  assert.equal(uhWithCasted[0].stageCounts['under-vd'], 1);

  // Sequence alerts skip active/done (Under VD, Under Tapping, Casted) rows, while still checking Planned rows after them.
  const seqWithCasted = [
    castedHeat('300', '2100', 'G1'),
    stagedHeat('200', '1820', 'G2', '#ffffff', '#34a853', '#ffffff'), // Under Tapping SEC change -> skipped
    { id: 'u', kind: 'heat', sec: '300', width: '2100', grade: 'G3', colors: { G: '#ffffff', H: '#ffffff', I: '#ffffff' } }, // Planned SEC+widen -> ALERT!
  ];
  const scAlerts = detectSequenceAlerts(seqWithCasted);
  assert.equal(scAlerts.has(1), false);
  assert.equal(scAlerts.has(2), true);
});

test('parseExcelHeatPaste parses 4-col Excel TSV, rounds MT/230, and checks Balance Heat status', () => {
  const bhCsv = [
    'Thickness,Width,SO Thickness,Balance for cast,Balance qty,Supply Condition,Process Route,Priority,casting status,Created On,Grade Casting',
    '300,2100,20,10,455,FURNACE NORMALIZING,HTC,P-1,OPEN,12/01/2026,JA35WYNR01-VD',
    '300,2100,40,10,466,QUENCHING & TEMPERING,HTC,,OPEN,12/02/2026,JA35WYNR03-VD',
  ].join('\n');
  const bh = parseBalanceHeatCsv(bhCsv);
  const clip = [
    'SEC\tWIDTH\tGRADE\tMT',
    '300\t2100\tJA35WYNR01-VD\t455',
    '300\t2100\tJA35WYNR03-VD\t466',
    '300\t2100\tJA69BMQT01-VD\t673',
    '300\t2100\tJA69BMQT02-VD\t756',
    '300\t2100\tSINGLE-GR',
  ].join('\r\n');
  const rows = parseExcelHeatPaste(clip, bh.groups, []);
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.map((r) => r.heats), [2, 2, 3, 3, 1]);
  assert.equal(rows[0].bhStatus, 'matched');
  assert.equal(rows[0].previewOrderType, 'HTC-FN');
  assert.equal(rows[0].previewBay, 'SHEARLINE');
  assert.equal(rows[1].bhStatus, 'matched');
  assert.equal(rows[1].previewOrderType, 'HTC-Q&T');
  assert.equal(rows[1].previewBay, 'AB BAY');
  assert.equal(rows[2].bhStatus, 'missing');
  assert.equal(rows[3].bhStatus, 'missing');
  assert.equal(rows[4].heats, 1);
});

test('Auto-Sequence sorts widest->narrowest per SEC with orange thickness breaks, plus HTC & Due<=7d filters', () => {
  const mkG = (sec, width, grade, heats, routes = [], promiseTs = 0, priorityKind = 'normal', sortDt = 1) => ({
    key: `${sec}|${width}|${grade}`,
    thickness: String(sec),
    width: String(width),
    castingGrade: grade,
    heats,
    routes,
    priorityKind,
    sortDt,
    rows: promiseTs ? [{ promiseTs }] : [],
  });
  const now = Date.UTC(2027, 0, 2);
  const gA = mkG(200, 1820, 'G-A', 2, ['NON HTC'], now + 3 * 86400000); // due in 3d -> risk
  const gB = mkG(300, 1900, 'G-B', 1, ['HTC'], now + 20 * 86400000); // HTC, safe
  const gC = mkG(300, 2300, 'G-C', 3, ['HTC'], now - 2 * 86400000); // overdue -> risk

  assert.equal(isGroupHtc(gA), false);
  assert.equal(isGroupHtc(gB), true);
  assert.equal(isGroupPromiseAtRisk(gA, now, 7), true);
  assert.equal(isGroupPromiseAtRisk(gB, now, 7), false);
  assert.equal(isGroupPromiseAtRisk(gC, now, 7), true);

  const plan = buildAutoSequencePlan([gA, gB, gC], new Map());
  assert.deepEqual(
    plan.map((p) => (p.type === 'sec-break' ? `BRK:${p.sec}` : `${p.group.thickness}x${p.group.width}:${p.count}`)),
    ['300x2300:3', '300x1900:1', 'BRK:200', '200x1820:2']
  );
  assert.equal(plan[2].color, '#ff9900');
  assert.equal(plan[2].label, 'BREAK // THICKNESS CHANGE TO 200 MM');
});

test('YELLOW GOODS auto-colors #ffff00 fluorescent yellow and WIDTH/GRADE colors propagate forward', () => {
  assert.equal(isYellowGoodsOrderType('YELLOW GOODS'), true);
  assert.equal(isYellowGoodsOrderType('yellow  goods'), true);
  assert.equal(orderTypeColorFor('YELLOW GOODS'), '#ffff00');
  assert.equal(orderTypeColorFor('HTC-Q&T'), '#00ffff');
  assert.equal(orderTypeColorFor('DOMESTIC'), '#ffffff');

  const rows = [
    { id: '1', kind: 'heat', width: '2100', grade: 'G1' },
    { id: '2', kind: 'heat', width: '2100', grade: 'G1' },
    { id: '3', kind: 'heat', width: '2100', grade: 'G2' },
    createBreakRow('BREAK'),
    { id: '4', kind: 'heat', width: '2100', grade: 'G2' },
  ];
  // Grade E color on row 0 propagates only to contiguous G1 (rows 0, 1).
  assert.deepEqual(expandColorTargetIndices(rows, [0], ['E']), [0, 1]);
  // Width D color on row 0 propagates to contiguous 2100 (rows 0, 1, 2) and stops at BREAK!
  assert.deepEqual(expandColorTargetIndices(rows, [0], ['D']), [0, 1, 2]);
  // Route/other column does not propagate.
  assert.deepEqual(expandColorTargetIndices(rows, [0], ['G']), [0]);
});

test('isUnderheatGroup (<100 MT) and diffNewBalanceHeatGroupKeys detect new & underheat groups', () => {
  assert.equal(UNDERHEAT_GROUP_MT_THRESHOLD, 100);
  assert.equal(isUnderheatGroup({ balanceMt: 0 }), true);
  assert.equal(isUnderheatGroup({ balanceMt: 99.9 }), true);
  assert.equal(isUnderheatGroup({ balanceMt: 100 }), false);
  assert.equal(isUnderheatGroup({ balanceMt: 230 }), false);

  const cur = [
    { key: '300|2100|G1', balanceMt: 95 },
    { key: '300|2100|G2', balanceMt: 230 },
    { key: '260|1900|G3', balanceMt: 460 },
  ];
  // Empty baseline does not mark every group as New on first load.
  assert.deepEqual([...diffNewBalanceHeatGroupKeys([], cur)], []);
  // Comparing against prior keys marks strictly added groups.
  const added = diffNewBalanceHeatGroupKeys(['300|2100|G1', '300|2100|G2'], cur);
  assert.deepEqual([...added], ['260|1900|G3']);
});

test('getAgedGroupPriorities shows PRI only when explicitly set and >1 month old', () => {
  const now = new Date('2027-01-02T12:00:00Z').getTime();
  const d = (iso) => new Date(iso).getTime();

  // Recent priority row (<1 month old) -> hidden
  assert.equal(getAgedGroupPriorities({
    rows: [{ priority: 'P-1', priorityKind: 'priority', createdTs: d('2026-12-15'), createdOn: '15/12/2026' }],
  }, now).show, false);

  // Old normal row + recent priority row -> hidden (must be the priority row itself >1 month old)
  assert.equal(getAgedGroupPriorities({
    rows: [
      { priority: '', priorityKind: 'normal', createdTs: d('2026-10-01'), createdOn: '01/10/2026' },
      { priority: 'P-1', priorityKind: 'priority', createdTs: d('2026-12-20'), createdOn: '20/12/2026' },
    ],
  }, now).show, false);

  // Old LAS row -> hidden
  assert.equal(getAgedGroupPriorities({
    rows: [{ priority: 'LAS', priorityKind: 'last', createdTs: d('2026-10-01'), createdOn: '01/10/2026' }],
  }, now).show, false);

  // Old explicit priority row (>1 month old) -> shown with label & oldest date
  const aged = getAgedGroupPriorities({
    rows: [
      { priority: 'P-2', priorityKind: 'priority', createdTs: d('2026-11-20'), createdOn: '20/11/2026' },
      { priority: 'P-1', priorityKind: 'priority', createdTs: d('2026-11-05'), createdOn: '05/11/2026' },
      { priority: 'P-3', priorityKind: 'priority', createdTs: d('2026-12-25'), createdOn: '25/12/2026' },
    ],
  }, now);
  assert.equal(aged.show, true);
  assert.deepEqual(aged.labels, ['P-2', 'P-1']);
  assert.equal(aged.oldestDate, '05/11/2026');

  // Missing createdTs -> hidden
  assert.equal(getAgedGroupPriorities({
    rows: [{ priority: 'P-1', priorityKind: 'priority', createdTs: 0, createdOn: '' }],
  }, now).show, false);
});

test('grade compatibility v2: bidirectional, n>=2, one-off soft warning, 2026 preference in Auto-Sequence, acceptance & learning', () => {
  assert.equal(normalizeBaseGrade('ja35optn01-vd'), 'JA35OPTN01');
  assert.equal(compatEdgeKey('JA35WYNR01-VD', 'JA35OPTN01-VD'), 'JA35OPTN01<>JA35WYNR01');

  const compat = {
    rules: { bidirectional: true, minCount: 2, preferYear: 2026 },
    grades: { JA35OPTN01: 400, JA35WYNR01: 200, JA35XLNR01: 180, JA69HYPQ01: 146, JA25STN05: 50 },
    pairs: {
      'JA35OPTN01<>JA35WYNR01': [41, '2026-11-30', 1], // 2026-active, n>=2
      'JA35OPTN01<>JA35XLNR01': [20, '2025-11-20', 0], // 2025-only, n>=2
      'JA25STN05<>JA35OPTN01': [1, '2026-10-12', 1],   // one-off n=1 -> soft warning!
    },
    clusters: { JA35OPTN01: 1, JA35WYNR01: 1, JA35XLNR01: 1 },
    learnedEdges: {},
    accepted: {},
  };

  assert.equal(checkGradeCompatibility('JA35OPTN01-VD', 'JA35OPTN01-VD', compat).reason, 'same');
  // Bidirectional: works both ways when n >= 2
  assert.equal(checkGradeCompatibility('JA35OPTN01-VD', 'JA35WYNR01-VD', compat).ok, true);
  assert.equal(checkGradeCompatibility('JA35WYNR01-VD', 'JA35OPTN01-VD', compat).ok, true);

  // One-off (n=1) -> soft warning
  const oneOff = checkGradeCompatibility('JA25STN05-VD', 'JA35OPTN01-VD', compat);
  assert.equal(oneOff.ok, false);
  assert.equal(oneOff.reason, 'one-off');
  assert.equal(oneOff.count, 1);

  // Standalone grade -> soft warning
  const sa = checkGradeCompatibility('JA69HYPQ01-VD', 'JA35OPTN01-VD', compat);
  assert.equal(sa.ok, false);
  assert.equal(sa.reason, 'standalone');
  assert.equal(sa.standaloneHeats, 146);

  // New/unseen grade -> soft warning
  const unseen = checkGradeCompatibility('JA99NEW01-VD', 'JA35OPTN01-VD', compat);
  assert.equal(unseen.ok, false);
  assert.equal(unseen.reason, 'new-grade');

  // Accepted pair -> clears BOTH directions immediately
  compat.accepted['JA25STN05<>JA35OPTN01'] = { at: '2027-01-03', by: 'planner' };
  assert.equal(checkGradeCompatibility('JA25STN05-VD', 'JA35OPTN01-VD', compat).reason, 'accepted');
  assert.equal(checkGradeCompatibility('JA35OPTN01-VD', 'JA25STN05-VD', compat).reason, 'accepted');

  // 2026-active proven pair outranks 2025-only pair inside Auto-Sequence
  assert.ok(
    gradeTransitionScore('JA35OPTN01', 'JA35WYNR01', compat) >
    gradeTransitionScore('JA35OPTN01', 'JA35XLNR01', compat)
  );
  const mkG = (sec, width, grade, sortDt) => ({
    key: `${sec}|${width}|${grade}`, thickness: String(sec), width: String(width),
    castingGrade: grade, heats: 1, balanceMt: 230, priorityKind: 'normal', sortDt,
  });
  const plan = buildAutoSequencePlan([
    mkG(300, 2100, 'JA35OPTN01', 1),
    mkG(300, 2100, 'JA35XLNR01', 2), // older 2025-only partner
    mkG(300, 2100, 'JA35WYNR01', 3), // 2026-active partner should come right after OPTN01!
  ], new Map(), { compatData: compat });
  assert.deepEqual(
    plan.filter((p) => p.type === 'group').map((p) => p.group.castingGrade),
    ['JA35OPTN01', 'JA35WYNR01', 'JA35XLNR01']
  );

  // detectGradeCompatAlerts resets at BREAK and skips committed heats
  const mkH = (id, grade, gColor = '#ffffff') => ({
    id, kind: 'heat', sec: '300', width: '2100', grade,
    colors: { G: gColor, H: gColor, I: gColor },
  });
  const rows = [
    mkH('1', 'JA69HYPQ01-VD'),
    mkH('2', 'JA35OPTN01-VD'), // soft warning
    createBreakRow('BREAK'),
    mkH('3', 'JA69HYPQ01-VD'),
    mkH('4', 'JA35OPTN01-VD', '#34a853'), // casted -> skip alert
  ];
  const compatAlerts = detectGradeCompatAlerts(rows, { ...compat, accepted: {} });
  assert.equal(compatAlerts.size, 1);
  assert.equal(compatAlerts.has(1), true);
  assert.equal(compatAlerts.has(3), false);

  // Learning discovers consecutive casted pairs not yet at n>=2 (incl. one-off -> n=2!)
  const learnRows = [
    mkH('a', 'JA69HYPQ01-VD', '#34a853'),
    mkH('b', 'JA25STN05-VD', '#34a853'),
    createBreakRow('BREAK'),
    mkH('c', 'JA69HYPQ01-VD', '#34a853'),
    mkH('d', 'JA35OPTN01-VD', '#ffffff'), // not casted yet
  ];
  const learned = learnGradeTransitionsFromRows(learnRows, { ...compat, accepted: {} });
  assert.deepEqual(learned.map((x) => x.key), ['JA25STN05<>JA69HYPQ01']);
});

test('dynamic castStart anchors, 15-min rounding, duration labels, and VD green transition detection', () => {
  assert.equal(roundToNearest15Min('12:07'), '12:00');
  assert.equal(roundToNearest15Min('12:08'), '12:15');
  assert.equal(roundToNearest15Min('12:22'), '12:15');
  assert.equal(roundToNearest15Min('12:23'), '12:30');
  assert.equal(roundToNearest15Min('12:38'), '12:45');
  assert.equal(roundToNearest15Min('12:53'), '13:00');
  assert.equal(roundToNearest15Min('23:55'), '00:00');
  assert.equal(formatDurationLabel(60), '1h');
  assert.equal(formatDurationLabel(90), '1h 30m');
  assert.equal(formatDurationLabel(210), '3h 30m');

  const mk = (id, gColor = '#ffffff', extra = {}) => ({
    id, kind: 'heat', sec: '300', width: '2100', grade: 'G1',
    castStart: '', castEnd: '',
    colors: { A: '#fff', B: '#fff', C: '#fff', D: '#fff', E: '#fff', F: '#fff', G: gColor, H: '#fff', I: '#fff', J: '#fff', K: '#fff', L: '#fff' },
    ...extra,
  });

  // Pinned heat after BREAK re-anchors schedule from there onward while rows above stay at 22:00.
  const rows = [
    mk('h1'),
    createBreakRow('BREAK'),
    mk('h2', '#34a853', { castStart: '04:15', castStartPinned: true }),
    mk('h3'),
  ];
  const calc = recalculateSequence(rows, { autoSeq: false, autoTime: true, forceStartTime: true, preservePinned: true });
  assert.equal(calc[0].castStart, '22:00');
  assert.equal(calc[0].castEnd, '23:00');
  assert.equal(calc[2].castStart, '04:15');
  assert.equal(calc[2].castEnd, '05:15');
  assert.equal(calc[3].castStart, '05:15');
  assert.equal(calc[3].castEnd, '06:15');

  // Unpinned cascades naturally from 22:00 -> 23:00 -> BREAK(1h) -> 00:00.
  const unpinned = rows.map((r) => (r.id === 'h2' ? { ...r, castStartPinned: false } : r));
  const calcUnpinned = recalculateSequence(unpinned, { autoSeq: false, autoTime: true, forceStartTime: true, preservePinned: true });
  assert.equal(calcUnpinned[2].castStart, '00:00');
  assert.equal(calcUnpinned[3].castStart, '01:00');

  // VD green transitions: only non-green -> green triggers; already-green or pastel width green does not.
  const prev = [mk('h1', '#ffffff'), mk('h2', '#34a853'), mk('h3', '#ffffff'), mk('h4', '#34a853')];
  const next = [mk('h1', '#34a853'), mk('h2', '#34a853'), mk('h3', '#b6d7a8'), mk('h4', '#ffffff')];
  assert.deepEqual(detectVdGreenTransitions(prev, next), [0]);
});

test('computeDayCutoffIndex dynamically tracks 24h casting day across delays and 3h breaks', () => {
  // 26 consecutive 1h heats starting 22:00 -> cutoff right after row 24 (21:00-22:00).
  const stdRows = Array.from({ length: 26 }, (_, i) => ({
    id: `s${i}`, kind: 'heat', sec: '300', width: '2100', grade: 'G1',
    castStart: '', castEnd: '',
    colors: { A: '#fff', B: '#fff', C: '#fff', D: '#fff', E: '#fff', F: '#fff', G: '#fff', H: '#fff', I: '#fff', J: '#fff', K: '#fff', L: '#fff' },
  }));
  const stdCalc = recalculateSequence(stdRows, { autoSeq: false, autoTime: true, forceStartTime: true });
  const stdCut = computeDayCutoffIndex(stdCalc, { autoTime: true });
  assert.equal(stdCut.cutoffIdx, 24);
  assert.equal(stdCut.hasOverflow, true);
  assert.equal(stdCut.dynamic, true);

  // Injecting a 4h idle delay (12:00 -> 16:00) via pinned heat after BREAK pulls cutoff up to row 22!
  const delayed = stdRows.slice(0, 24).map((r, i) => (
    i === 15 ? createBreakRow('BREAK')
      : i === 16 ? { ...r, castStart: '16:00', castStartPinned: true }
        : r
  ));
  const delCalc = recalculateSequence(delayed, { autoSeq: false, autoTime: true, forceStartTime: true, preservePinned: true });
  const delCut = computeDayCutoffIndex(delCalc, { autoTime: true });
  assert.equal(delCut.cutoffIdx, 22);
  assert.equal(delCut.hasOverflow, true);
  assert.equal(delCalc[21].castEnd, '22:00');
  assert.equal(delCalc[22].castStart, '22:00');
});

test('autoColorSequenceChanges switches colors on grade or width changes and keeps contiguous matches uniform', () => {
  const mk = (id, width, grade, d = '#ffffff', e = '#ffffff') => ({
    id, kind: 'heat', sec: '300', width, grade,
    colors: { A: '#fff', B: '#fff', C: '#fff', D: d, E: e, F: '#fff', G: '#34a853', H: '#fff', I: '#fff', J: '#fff', K: '#fff', L: '#fff' },
  });
  const rows = [
    mk('1', '2100', 'G1', '#b6d7a8', '#9fc5e8'),
    mk('2', '2100', 'G1', '#b6d7a8', '#9fc5e8'),
    mk('3', '2100', 'G2', '#b6d7a8', '#9fc5e8'),
    mk('4', '1900', 'G2', '#b6d7a8', '#9fc5e8'),
    mk('5', '2300', 'G2', '#ffffff', '#9fc5e8'),
  ];
  const out = autoColorSequenceChanges(rows);
  assert.equal(out[0].colors.E, '#9fc5e8');
  assert.equal(out[1].colors.E, '#9fc5e8');
  assert.notEqual(out[2].colors.E, out[1].colors.E);
  assert.notEqual(out[3].colors.D, out[2].colors.D);
  assert.notEqual(out[4].colors.D, out[3].colors.D);
  assert.equal(out[2].colors.G, '#34a853');
});
