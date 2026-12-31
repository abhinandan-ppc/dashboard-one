// Automated AI metric regression suite — validates core PPC rules in <100ms.
// Run: node scripts/test-ai-metrics.mjs
import assert from 'node:assert/strict';
import {
  buildSlabStockSummary,
  buildBalanceHeatDigest,
  computeZstkCards,
  buildOrder360Flow,
  buildFreshnessMeta,
  buildEbtpModeSummary,
  sidingLabel,
  wantsSlabRowPassThrough,
  parseSheetDate,
} from '../api/ai/_metrics.js';
import { getRelevantSchemaContext, CORE_SCHEMA_LESSONS } from '../api/ai/_schema-catalog.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS ${name}`);
}

test('Slab Stock labels PRI1=Plate Mill and SRLA=SMS and includes both in total', () => {
  const hdr = ['Batch', 'SO No', 'HEAT ID', 'Slocation', 'Total Qty', 'ROLLABLE STATUS', 'FINAL REMARKS', 'Aging Days', 'INTERNAL GRADE'];
  const rows = [
    ['S1', '601', 'H1', 'PRI1', '20.5', 'EXECUTABLE', 'Clear', '12', 'E250'],
    ['S2', '602', 'H2', 'SRLA', '15.0', 'EXECUTABLE', 'Clear', '30', 'E350'],
    ['S3', '603', 'H3', 'HLDS', '5.5', 'HOLD', 'QC Wait', '4', 'E250'],
  ];
  const res = buildSlabStockSummary(hdr, rows, 'give me aging watchlist');
  assert.equal(res.totals.totalMt, 41.0);
  assert.equal(res.totals.pri1Mt, 20.5);
  assert.equal(res.totals.srlaMt, 15.0);
  assert.equal(res.totals.executableCount, 2);
  assert.match(res.text, /PRI1 \(Plate Mill\): 20\.5 MT/);
  assert.match(res.text, /SRLA \(SMS\): 15\.0 MT/);
  assert.match(res.text, /Oldest EXECUTABLE Slabs Waiting to Roll/);
  assert.ok(res.text.indexOf('S2') < res.text.indexOf('S1'), 'older EXECUTABLE slab S2 must appear first');
});

test('Slab row pass-through triggers on filtered asks, not plain Shift Brief', () => {
  assert.equal(wantsSlabRowPassThrough('Give me a crisp IST PPC Shift Brief'), false);
  assert.equal(wantsSlabRowPassThrough('Slab stock summary'), false);
  assert.equal(wantsSlabRowPassThrough('Show EXECUTABLE slabs in PRI1'), true);
  assert.equal(wantsSlabRowPassThrough('Find oldest slabs for Suzlon'), true);
  assert.equal(wantsSlabRowPassThrough('List Mandatory pile cooling slabs'), true);
});

test('Balance Heat uses PIVOT grouping, ROUND(qty/230), duplicate Created On col 74, oldest first', () => {
  // Col 8 Created On is EMPTY, col 74 Created On has the real date (matching live SAP sheet!)
  const hdr = [
    'casting status', 'Balance for cast', 'Balance qty', 'Bal Plate QTY',
    'Thickness', 'Width', 'Casting Grade', 'Created On', 'Casting Plan Rel Date', 'Created On',
  ];
  const rows = [
    ['CLOSE', '10', '2000', '1800', '300', '2300', 'OLD-CLOSED', '', '2026-01-01', '2026-01-01'],
    ['OPEN', '5', '150', '120', '300', '2300', 'GR-A', '', '2026-12-20', '2026-11-10'],
    ['OPEN', '8', '400', '360', '200', '1800', 'GR-B', '', '2026-11-05', '2026-12-01'],
    ['OPEN', '6', '260', '230', '200', '1800', 'GR-B', '', '2026-11-05', '2026-12-02'],
  ];
  const res = buildBalanceHeatDigest('Balance Heat (SMS)', hdr, rows);
  assert.equal(res.openN, 3, 'must exclude CLOSE rows');
  assert.equal(res.totalGroups, 2);
  assert.equal(res.slabMt, 810);
  // GR-A: ROUND(150/230)=1 heat; GR-B: 400+260=660 => ROUND(660/230)=3 heats => total 4 heats
  assert.equal(res.totalHeats, 4);
  // Created On col 74 puts GR-A (2026-11-10) BEFORE GR-B (2026-12-01), even though GR-B has earlier RelDt!
  assert.equal(res.oldest[0].gr, 'GR-A');
  assert.equal(res.oldest[1].gr, 'GR-B');
  assert.match(res.text, /SAP tab ONLY — ignore MES/);
  assert.match(res.text, /Created=2026-11-10/);
  // Exact PIVOT table check: ascending Slab Thk (200 before 300), subtotals + Grand Total, noAutoTotal=true
  assert.equal(res.tables.length, 1);
  const pt = res.tables[0];
  assert.deepEqual(pt.columns, ['Slab Thk', 'Slab Width', 'Casting Grade', 'Balance Qty (MT)', 'No of Heats', 'Created On']);
  assert.equal(pt.noAutoTotal, true);
  assert.equal(pt.rows[0][0], '200');
  assert.equal(pt.rows[1][0], '200 Total');
  assert.equal(pt.rows[1][3], 660);
  assert.equal(pt.rows[1][4], 3);
  assert.equal(pt.rows[pt.rows.length - 1][0], 'Grand Total');
  assert.equal(pt.rows[pt.rows.length - 1][3], 810);
  assert.equal(pt.rows[pt.rows.length - 1][4], 4);
});

test('parseSheetDate handles Excel serials and formatted date strings', () => {
  const s1 = parseSheetDate(46330); // Excel serial
  const s2 = parseSheetDate('2026-11-04');
  assert.ok(s1 > 0 && s2 > 0);
  assert.ok(parseSheetDate('11/4/2026') < parseSheetDate('11/17/2026'));
});

test('ZSTK computes exact 3 cards (FG, WIP & Other, DECT) plus MotherPlate PRI1 tracking', () => {
  const hdr = ['SLocation', 'Total Qty'];
  const rows = [
    ['FG', '100'], ['ZFST', '50'], ['NCOS', '25'],
    ['PRI1', '40'], ['WIP', '60'], ['DECT', '10'],
  ];
  const c = computeZstkCards(hdr, rows);
  assert.equal(c.fg.mt, 175);
  assert.equal(c.wip.mt, 100);
  assert.equal(c.dect.mt, 10);
  assert.equal(c.motherPlate.mt, 40);
  assert.equal(c.total.mt, 285);
});

test('Order 360° emits complete cross-sheet stage flow', () => {
  const txt = buildOrder360Flow(['607893622'], {
    bhOpenRows: 2, bhOpenMt: 230,
    slabSrlaMt: 50, slabPri1Mt: 70,
    zstkFgMt: 40, zstkWipMt: 20, zstkMotherMt: 12, zstkDectMt: 0,
    ebtpOrderMt: 120, ebtpDelMt: 40, ebtpBtrMt: 60, ebtpBtcMt: 10, ebtpBtpMt: 0,
  });
  assert.match(txt, /Order 360° Stage Flow/);
  assert.match(txt, /SRLA \(SMS\) 50\.00 MT/);
  assert.match(txt, /PRI1 \(Plate Mill\) 70\.00 MT/);
  assert.match(txt, /MotherPlate PRI1: 12\.00 MT/);
});

test('Freshness metadata flags snapshots >= 12h old as stale and formats IST time', () => {
  const now = Date.UTC(2026, 11, 30, 9, 0, 0); // 14:30 IST
  const fresh = now - 2 * 3600000; // 12:30 IST
  const old = now - 15 * 3600000; // stale
  const meta = buildFreshnessMeta(
    ['Balance Heat (SMS)', 'Slab Stock', 'Live Web'],
    { 'sheets/balance-heat.csv': fresh, 'sheets/slab-stock.json': old },
    now,
  );
  assert.equal(meta[0].stale, false);
  assert.match(meta[0].istTime, /IST$/);
  assert.equal(meta[1].stale, true);
  assert.ok(meta[1].ageHours >= 15);
  assert.equal(meta[2].updatedAt, null);
});

test('Schema catalog locks PRI1 distinction, Slab Stock rule, and Balance Heat SAP-only rule', () => {
  const slabCtx = getRelevantSchemaContext('What does PRI1 mean in Slab Stock vs ZSTK?');
  assert.match(slabCtx, /Plate Mill/i);
  assert.match(slabCtx, /MotherPlate/i);
  assert.match(slabCtx, /SRLA/i);
  const bhCtx = getRelevantSchemaContext('oldest balance heat');
  assert.match(bhCtx, /ignore\s+`?MES`?/i);
  assert.match(bhCtx, /Created On/i);
  assert.ok(CORE_SCHEMA_LESSONS.length >= 10);
});

test('EBTP MODE/MODE_2 finds RAKE-ALGV even when absent from Plan UID Bot and uses verified siding names', () => {
  assert.equal(sidingLabel('RAKE-ALGV'), 'GCT Adani Virochannagar, Gujarat (West)');
  assert.equal(sidingLabel('RAKE-KAV'), 'Kalamna, Nagpur, Maharashtra (West)');
  const hdr = ['SO No.', 'SOItm', 'UID', 'MODE', 'MODE_2', 'Sold To Party Name', 'Ship To Party City', 'Int Grade', 'Thick', 'Width', 'Length Plan', 'Order Qty_Live', 'Bal To deliver', 'FG UR Stock', 'BTR', 'BTC', 'BTP', 'Remarks'];
  const rows = [
    ['607862399', '280', '607862399280', 'RAKE-ALGV', 'RAKE-ALGV', 'GMM PFAUDLER LTD', 'KARAMSAD', 'SA516GR70', '20', '2500', '10000', '10', '8.9', '8.9', '0', '0', '0', 'FI Released(2)'],
    ['607882827', '20', '60788282720', '', 'RAKE-ALGV', 'SMS INDIA PVT LTD', 'AHMEDABAD', 'E250', '16', '2000', '8000', '20', '18.5', '0', '5', '0', '0', 'SBU Released'],
    ['607899999', '10', '60789999910', 'RAKE-KAV', 'RAKE-KAV', 'SUZLON ENERGY', 'NAGPUR', 'E350', '25', '2500', '12000', '30', '30', '30', '0', '0', '0', 'SBU Released'],
  ];
  const out = buildEbtpModeSummary(hdr, rows, 'which orders are planned in ALGV rake?');
  assert.match(out, /EXACT MATCHED ORDERS IN \*\*RAKE-ALGV\*\*/);
  assert.match(out, /GCT Adani Virochannagar/);
  assert.match(out, /2 rows \(2 Released \/ 0 Unreleased\)/);
  assert.match(out, /BalToDeliver=27\.40/);
  assert.match(out, /GMM PFAUDLER LTD/);
  assert.match(out, /SMS INDIA PVT LTD/);
  assert.match(out, /Kalamna, Nagpur/);
});

console.log(`\nALL_${passed}_AI_METRIC_TESTS_PASSED`);
