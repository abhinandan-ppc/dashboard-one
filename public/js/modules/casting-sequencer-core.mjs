// Pure domain logic for Casting Sequencer (DOM-free, unit-testable).
// Mirrors plate-tracker-core.mjs so browser UI and node --test share exact rules.

export const COL_KEYS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];
export const DEFAULT_HEADERS = [
  'CASTING PRIORITY',
  'SEQ',
  'SEC',
  'WIDTH',
  'GRADE',
  'TAP WEIGHT',
  'ROUTE',
  'ORDER TYPE',
  'SHEARLINE /AB BAY',
  'Hydris Value',
  'CAST START',
  'CAST END',
];

export const BALANCE_HEAT_MT_PER_HEAT = 230;
export const UNDERHEAT_GROUP_MT_THRESHOLD = 100;
export const DEFAULT_TAP_WEIGHT = 235;
export const DEFAULT_STEP_MINUTES = 60;
export const DEFAULT_CAST_START = '22:00';
export const SECTION_BREAK_HOURS = 3;
export const SECTION_BREAK_COLOR = '#ff9900'; // Google Sheets standard orange
export const DAY_ROLLOVER_ROWS = 24;
export const MAX_WIDTH_JUMP_MM = 215;

export function formatSectionBreakLabel(sec = '') {
  const s = String(sec ?? '').trim();
  return s ? `BREAK // THICKNESS CHANGE TO ${s} MM` : 'BREAK // THICKNESS CHANGE TO ---';
}

export function isSectionChangeBreak(row) {
  if (!row || row.kind !== 'break') return false;
  return /thickness\s*change|section\s*change/i.test(String(row.breakLabel || ''));
}

export const GRADE_PALETTE = [
  '#9fc5e8', // soft blue (matches screenshot)
  '#ffe599', // soft yellow
  '#ea9999', // soft rose/red
  '#b6d7a8', // soft green
  '#d9d2e9', // soft lavender
  '#f9cb9c', // soft apricot
  '#a2c4c9', // soft teal
];

export const WIDTH_COLOR_MAP = {
  '2300': '#ffffff',
  '2100': '#b6d7a8',
  '1900': '#ea9999',
  '2090': '#ffe599',
  '2030': '#cfe2f3',
  '1820': '#d9d2e9',
  '1750': '#f9cb9c',
  '1550': '#a2c4c9',
};

export const BREAK_SWATCHES = ['#00ff00', '#ff9900', '#34a853', '#ffe599', '#00ffff'];
export const SEQ_SWATCHES = ['#ffffff', '#00ff00', '#34a853', '#ffe599', '#00ffff'];
export const WIDTH_SWATCHES = ['#ffffff', '#b6d7a8', '#ea9999', '#ffe599', '#cfe2f3', '#d9d2e9', '#f9cb9c'];
export const GI_SWATCHES = ['#34a853', '#ffffff', '#ff0000'];

export function defaultColors(kind = 'heat') {
  if (kind === 'break') {
    return {
      A: '#ffffff', B: '#00ff00', C: '#00ff00', D: '#00ff00', E: '#00ff00', F: '#00ff00',
      G: '#00ff00', H: '#00ff00', I: '#00ff00', J: '#ffffff', K: '#ffffff', L: '#ffffff',
    };
  }
  return {
    A: '#ffffff', B: '#ffffff', C: '#ffffff', D: '#ffffff', E: '#ffffff', F: '#ffffff',
    G: '#ffffff', H: '#ffffff', I: '#ffffff', J: '#ffffff', K: '#ffffff', L: '#ffffff',
  };
}

export function cleanNum(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const s = String(val ?? '').replace(/,/g, '').trim();
  if (!s) return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

export function normalizeDimKey(val) {
  const n = cleanNum(val);
  if (n > 0) return String(Math.round(n * 100) / 100);
  return String(val ?? '').trim();
}

export function normalizeGradeKey(val) {
  return String(val ?? '').trim().toUpperCase();
}

export function makeGroupKey(thickness, width, grade) {
  return `${normalizeDimKey(thickness)}|${normalizeDimKey(width)}|${normalizeGradeKey(grade)}`;
}

// RFC 4180 CSV parser handling quoted commas, escaped quotes, and embedded newlines.
export function parseCsv(text) {
  const src = String(text ?? '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

// Converts Excel serial numbers (Sheets UNFORMATTED_VALUE), DD.MM.YYYY, DD/MM/YYYY, or M/D/YYYY to ms timestamp.
export function parseSheetDate(val) {
  if (val === null || val === undefined || val === '') return 0;
  const raw = String(val).trim();
  if (!raw || raw === '0') return 0;

  if (/^-?\d+(?:\.\d+)?$/.test(raw)) {
    const num = Number(raw);
    if (num > 20000 && num < 80000) {
      return Math.round((num - 25569) * 86400 * 1000);
    }
    return 0;
  }

  // ISO YYYY-MM-DD
  let m = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) {
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  // SAP dot format DD.MM.YYYY
  m = raw.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/);
  if (m) {
    let yr = Number(m[3]);
    if (yr < 100) yr += 2000;
    return Date.UTC(yr, Number(m[2]) - 1, Number(m[1]));
  }

  // Slash format: Balance Heat SAP CSV uses M/D/YYYY when formatted, or DD/MM/YYYY.
  // Disambiguate when one side > 12; default to M/D/YYYY (matching live Google Sheets inspect).
  m = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    let yr = Number(m[3]);
    if (yr < 100) yr += 2000;
    if (a > 12 && b <= 12) return Date.UTC(yr, b - 1, a);
    if (b > 12 && a <= 12) return Date.UTC(yr, a - 1, b);
    return Date.UTC(yr, a - 1, b);
  }

  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function formatIsoDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (!Number.isFinite(d.getTime())) return '';
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function findHeaderIndices(headers, regex) {
  const out = [];
  headers.forEach((h, i) => {
    if (regex.test(String(h || '').trim().replace(/\s+/g, ' '))) out.push(i);
  });
  return out;
}

function firstCol(headers, regexes) {
  for (const re of regexes) {
    const hits = findHeaderIndices(headers, re);
    if (hits.length) return hits[0];
  }
  return -1;
}

function lastCol(headers, regexes) {
  const list = Array.isArray(regexes) ? regexes : [regexes];
  for (const re of list) {
    const hits = findHeaderIndices(headers, re);
    if (hits.length) return hits[hits.length - 1];
  }
  return -1;
}

export function classifyPriority(val) {
  const s = String(val ?? '').trim().toUpperCase();
  if (!s || s === '0' || s === '-') return 'normal';
  if (s === 'LAS' || s === 'LAST') return 'last';
  return 'priority';
}

export function prioritySortRank(val) {
  const kind = classifyPriority(val);
  if (kind === 'last') return { tier: 2, num: 9999, label: String(val ?? '').trim().toUpperCase() };
  if (kind === 'normal') return { tier: 1, num: 9999, label: '' };
  const s = String(val ?? '').trim().toUpperCase();
  const m = s.match(/^P-?(\d+)$/);
  return { tier: 0, num: m ? Number(m[1]) : 500, label: s };
}

export function compareBalanceHeatRows(a, b) {
  const ra = prioritySortRank(a.priority);
  const rb = prioritySortRank(b.priority);
  if (ra.tier !== rb.tier) return ra.tier - rb.tier;
  if (ra.num !== rb.num) return ra.num - rb.num;
  if (ra.label !== rb.label) return ra.label.localeCompare(rb.label);
  const ca = a.createdTs || 9e15;
  const cb = b.createdTs || 9e15;
  if (ca !== cb) return ca - cb;
  const pa = a.promiseTs || 9e15;
  const pb = b.promiseTs || 9e15;
  if (pa !== pb) return pa - pb;
  return String(a.soNo || '').localeCompare(String(b.soNo || ''));
}

export function mapOrderTypeFromSupply(supplyCondition, processRoute = '') {
  const u = String(supplyCondition ?? '').toUpperCase().replace(/\s+/g, ' ').trim();
  const rte = String(processRoute ?? '').toUpperCase().replace(/\s+/g, ' ').trim();
  // NON HTC orders must never be labelled HTC-FN / HTC-Q / HTC-Q&T.
  if (rte && rte !== 'HTC') {
    return '';
  }
  // User-confirmed HTC edge-case rules (checked BEFORE generic TEMPER match!):
  if (
    u.includes('QUENCHED/QUENCHED') ||
    u.includes('AUSTENIZ') ||
    u.includes('ACCELERATED') ||
    u.includes('AS QUENCHED')
  ) {
    return 'HTC-Q';
  }
  // Matches QUENCHING & TEMPERING, NORMALIZED & TEMPERED, FURNACE NORMALIZED & TEMPERING (matches Orderbook Studio).
  if (u.includes('TEMPER') || u.includes('Q&T') || u.includes('QNT')) {
    return 'HTC-Q&T';
  }
  if (u.includes('QUENCH') || u === 'Q') {
    return 'HTC-Q';
  }
  // Normalizing Rolling is non-HTC — exclude it before matching NORMALIZ*.
  if (u.includes('NORMALIZING ROLL') || u.includes('NORMALISING ROLL')) {
    return '';
  }
  if (u.includes('FURNACE') || u === 'FN' || u.includes('NORMALIZED') || u.includes('NORMALISED')) {
    return 'HTC-FN';
  }
  return '';
}

export function isHtcBlueOrderType(orderType) {
  const t = String(orderType ?? '').trim().toUpperCase();
  if (!t) return false;
  return /^HTC\b/.test(t) || t.includes('HTC-') || t.includes('HTC ');
}

export function isYellowGoodsOrderType(orderType) {
  return /\byellow\s*goods\b/i.test(String(orderType ?? '').trim());
}

export function orderTypeColorFor(orderType) {
  if (isHtcBlueOrderType(orderType)) return '#00ffff';
  if (isYellowGoodsOrderType(orderType)) return '#ffff00';
  return '#ffffff';
}

export const STATIC_ORDER_TYPE_GROUPS = [
  {
    group: 'HTC (auto blue)',
    isHtc: true,
    items: ['HTC-FN', 'HTC-Q', 'HTC-Q&T'],
  },
  {
    group: 'Order / Dispatch',
    isHtc: false,
    items: ['DOMESTIC', 'EXPORT', 'ROAD', 'YELLOW GOODS', 'WIND', 'WIND + YG', 'VAYONA'],
  },
];

export function inferNonHtcOrderType(rakeNumber, customerName = '', ebtpRegion = '') {
  const rk = String(rakeNumber ?? '').trim().toUpperCase();
  if (/^RAKE[-\s]/i.test(rk)) return rk;
  const reg = String(ebtpRegion ?? '').trim().toUpperCase();
  if (reg.includes('EXPORT')) return 'EXPORT';
  const cust = String(customerName ?? '').trim().toUpperCase();
  if (cust && !/PRIVATE\s+LIMITED|PVT\.?\s*LTD|\bINDIA\b/.test(cust)) {
    if (/\b(EXPORT|OVERSEAS|GMBH|LLC|FZE|B\.V\.|PTE\.?\s*LTD|S\.A\.|JSC|FZCO)\b/.test(cust)) {
      return 'EXPORT';
    }
  }
  return 'DOMESTIC';
}

export function extractLiveRakes(bhGroups) {
  const set = new Set(['RAKE-KAV', 'RAKE-ALGV', 'RAKE-CCJS', 'RAKE-BNHT', 'RAKE-CJ']);
  for (const g of bhGroups || []) {
    for (const r of g.rows || []) {
      const rk = String(r.rakeNumber || '').trim().toUpperCase();
      if (/^RAKE[-\s]/.test(rk)) set.add(rk);
    }
  }
  return [...set].sort();
}

export function bayFromPlateThickness(soThickness) {
  const thk = cleanNum(soThickness);
  if (thk <= 0) return '';
  return thk > 32 ? 'AB BAY' : 'SHEARLINE';
}

function resolveBucketAssignments(bucket) {
  // Bay: AB BAY if >= 50% (tie picks AB BAY), else SHEARLINE.
  const totalBayMt = bucket.abBayMt + bucket.shearlineMt;
  const bay = totalBayMt > 0 ? (bucket.abBayMt >= bucket.shearlineMt ? 'AB BAY' : 'SHEARLINE') : '';
  // Order Type: highest Balance qty (MT) inside this tentative heat bucket.
  let bestOt = '';
  let bestMt = -1;
  for (const [ot, mt] of Object.entries(bucket.orderTypeMt)) {
    if (mt > bestMt) {
      bestMt = mt;
      bestOt = ot;
    }
  }
  const orderType = bestMt > 0 ? bestOt : '';
  return {
    bay,
    orderType,
    orderTypeColor: orderTypeColorFor(orderType),
  };
}

// Assigns tentative heat slots (e.g. "1/3", "2/3", "3/3", or "1–2/3" when a line straddles 230 MT)
// across priority-sorted rows inside a Balance Heat group, plus per-bucket Order Type & Bay majority.
export function assignTentativeHeats(rows, groupHeats = 0, heatMt = BALANCE_HEAT_MT_PER_HEAT) {
  const totalBuckets = Math.max(1, Number(groupHeats) || 0);
  const isUnderheat = (Number(groupHeats) || 0) === 0;
  let cumMt = 0;
  const buckets = Array.from({ length: totalBuckets }, (_, i) => ({
    heatNo: i + 1,
    totalHeats: totalBuckets,
    label: `${i + 1}/${totalBuckets}`,
    mt: 0,
    rowCount: 0,
    priorityCount: 0,
    isUnderheat,
    abBayMt: 0,
    shearlineMt: 0,
    orderTypeMt: {},
  }));

  const annotated = (rows || []).map((row) => {
    const qty = Math.max(0, cleanNum(row.balanceMt));
    const startMt = cumMt;
    const endMt = cumMt + qty;
    cumMt = endMt;

    const rowOrderType = mapOrderTypeFromSupply(row.supplyCondition, row.processRoute)
      || inferNonHtcOrderType(row.rakeNumber, row.customer, row.ebtpRegion);
    const rowBay = bayFromPlateThickness(row.soThickness);

    const startHeat = Math.min(totalBuckets, Math.floor(startMt / heatMt) + 1);
    const endHeat = qty > 0
      ? Math.min(totalBuckets, Math.max(startHeat, Math.ceil(endMt / heatMt)))
      : startHeat;
    const heatSlotLabel = startHeat === endHeat
      ? `${startHeat}/${totalBuckets}`
      : `${startHeat}–${endHeat}/${totalBuckets}`;

    // Attribute MT proportionally to each bucket it occupies for accurate H1/H2/H3 majorities.
    const weightForRow = (bIdx, take) => {
      const b = buckets[bIdx];
      b.mt += take;
      b.rowCount++;
      if (row.priorityKind === 'priority') b.priorityCount++;
      if (rowBay === 'AB BAY') b.abBayMt += take;
      else if (rowBay === 'SHEARLINE') b.shearlineMt += take;
      b.orderTypeMt[rowOrderType] = (b.orderTypeMt[rowOrderType] || 0) + take;
    };

    if (qty > 0) {
      let remStart = startMt;
      for (let h = startHeat; h <= endHeat; h++) {
        const cap = h === totalBuckets ? Infinity : h * heatMt;
        const takeEnd = Math.min(endMt, cap);
        const take = Math.max(0, takeEnd - remStart);
        weightForRow(h - 1, take);
        remStart = takeEnd;
      }
    } else {
      weightForRow(startHeat - 1, 0);
    }

    return {
      ...row,
      inferredOrderType: rowOrderType,
      inferredBay: rowBay,
      tentativeHeatStart: startHeat,
      tentativeHeatEnd: endHeat,
      tentativeTotalHeats: totalBuckets,
      tentativeHeatLabel: heatSlotLabel,
      tentativeIsSpan: endHeat > startHeat,
      tentativeIsUnderheat: isUnderheat,
      tentativeCumStartMt: startMt,
      tentativeCumEndMt: endMt,
    };
  });

  const resolvedBuckets = buckets.map((b) => ({
    ...b,
    ...resolveBucketAssignments(b),
  }));

  return { rows: annotated, buckets: resolvedBuckets };
}

export function parseBalanceHeatCsv(csvText) {
  const table = parseCsv(csvText);
  if (table.length < 2) {
    return { groups: [], openCount: 0, totalBalanceMt: 0, totalPlateMt: 0, totalSlabs: 0, totalHeats: 0, thicknesses: [], headers: [] };
  }
  const headers = table[0].map((h) => String(h ?? '').trim());

  const iStatus = firstCol(headers, [/^casting\s*status$/i]);
  if (iStatus === -1) {
    throw new Error('Balance Heat SAP CSV is missing the "casting status" column.');
  }

  const col = {
    campaignPlanNo: firstCol(headers, [/^campaign\s*plan\s*no$/i]),
    serialNo: firstCol(headers, [/^serial\s*no$/i]),
    uid: firstCol(headers, [/^uid$/i]),
    customer: firstCol(headers, [/^customer\s*name\.?$/i]),
    soNo: firstCol(headers, [/^sales\s*document\s*no$/i]),
    soItem: firstCol(headers, [/^sales\s*document\s*item$/i]),
    externalGrade: firstCol(headers, [/^external\s*grade$/i]),
    slabInternalGrade: firstCol(headers, [/^slab\s*internal\s*grade$/i]),
    thickness: firstCol(headers, [/^thickness$/i]),
    width: firstCol(headers, [/^width$/i]),
    slabLength: firstCol(headers, [/^slab\s*length$/i]),
    slabRequired: firstCol(headers, [/^no\.?\s*of\s*slab\s*required$/i]),
    slabCasted: firstCol(headers, [/^no\s*of\s*slab\s*casted$/i]),
    balanceSlabs: firstCol(headers, [/^balance\s*for\s*cast$/i]),
    balanceMt: firstCol(headers, [/^balance\s*qty$/i]),
    balPlateMt: firstCol(headers, [/^bal\s*plate\s*qty$/i]),
    soThickness: firstCol(headers, [/^so\s*thickness$/i]),
    soWidth: firstCol(headers, [/^so\s*width$/i]),
    plateLength: firstCol(headers, [/^plate\s*length$/i]),
    yieldPct: firstCol(headers, [/^yield\s*%?$/i]),
    ratio: firstCol(headers, [/^ratio$/i]),
    chargingRemarks: firstCol(headers, [/^charging\s*remarks$/i]),
    levelOfUt: firstCol(headers, [/^level\s*of\s*ut$/i]),
    supplyCondition: firstCol(headers, [/^supply\s*condition$/i]),
    promiseDate: firstCol(headers, [/^promise\s*date$/i]),
    slabDesignRemarks: firstCol(headers, [/^slab\s*design\s*remarks$/i]),
    priority: firstCol(headers, [/^priority$/i]),
    rakeNumber: firstCol(headers, [/^rake\s*number$/i]),
    line: firstCol(headers, [/^line$/i]),
    processRoute: firstCol(headers, [/^process\s*route$/i]),
    ppcRemark: firstCol(headers, [/^ppc\s*remark$/i]),
    qcRemark: firstCol(headers, [/^qc\s*remark$/i]),
    mixSlab: firstCol(headers, [/^mix\s*slab$/i]),
    inspectionAgency: firstCol(headers, [/^inspection\s*agency$/i]),
    sampleRequired: firstCol(headers, [/^sample\s*required$/i]),
    castingRelDate: firstCol(headers, [/casting\s*plan\s*rel\s*date/i]),
    transferToPm: firstCol(headers, [/^transfer\s*to\s*pm$/i]),
    transferBalToPm: firstCol(headers, [/^transfer\s*bal\s*to\s*pm$/i]),
    otifDate: firstCol(headers, [/^otif\s*date$/i]),
    otifStatus: firstCol(headers, [/^otif\s*status$/i]),
    // Duplicate headers in SAP tab: col 74 Created On, col 79 Release/Derelease, col 80 Freeze.
    createdOn: lastCol(headers, [/^created\s*on$/i]),
    releaseState: lastCol(headers, [/^release\s*\/\s*derelease$/i]),
    freezeState: lastCol(headers, [/^freeze$/i]),
    // Native PIVOT uses col 89 Grade Casting; fallback to col 88 Casting Grade and col 60 Slab Casting grade.
    gradeCols: [
      firstCol(headers, [/^grade\s*casting$/i]),
      firstCol(headers, [/^casting\s*grade$/i]),
      firstCol(headers, [/slab\s*casting\s*grade/i]),
    ].filter((i) => i !== -1),
  };

  const get = (r, i) => (i >= 0 && r[i] !== undefined ? String(r[i]).trim() : '');
  const groupMap = new Map();
  let openCount = 0;
  let totalBalanceMt = 0;
  let totalPlateMt = 0;
  let totalSlabs = 0;
  const thicknessSet = new Set();

  for (let rIdx = 1; rIdx < table.length; rIdx++) {
    const r = table[rIdx];
    if (!r || !r.length) continue;
    if (get(r, iStatus).toUpperCase() !== 'OPEN') continue;
    openCount++;

    const thkRaw = get(r, col.thickness) || '-';
    const widRaw = get(r, col.width) || '-';
    const thkNum = cleanNum(thkRaw);
    const widNum = cleanNum(widRaw);
    let castingGrade = '';
    for (const gi of col.gradeCols) {
      const gv = get(r, gi);
      if (gv) { castingGrade = gv; break; }
    }
    if (!castingGrade) castingGrade = get(r, col.slabInternalGrade) || '-';

    const balSlabs = Math.max(0, cleanNum(get(r, col.balanceSlabs)));
    const balMt = Math.max(0, cleanNum(get(r, col.balanceMt)));
    const pltMt = Math.max(0, cleanNum(get(r, col.balPlateMt)));
    totalSlabs += balSlabs;
    totalBalanceMt += balMt;
    totalPlateMt += pltMt;
    if (thkNum > 0) thicknessSet.add(String(thkNum));

    const createdTs = parseSheetDate(get(r, col.createdOn));
    const relTs = parseSheetDate(get(r, col.castingRelDate));
    const promiseTs = parseSheetDate(get(r, col.promiseDate));
    const priorityText = get(r, col.priority);
    const priorityKind = classifyPriority(priorityText);

    const rawPairs = [];
    for (let c = 0; c < headers.length; c++) {
      const val = get(r, c);
      if (!val || val === '0') continue;
      const lbl = headers[c] || `Col ${c + 1}`;
      let displayVal = val;
      if (/date|created\s*on|changed\s*on/i.test(lbl) && /^\d+(?:\.\d+)?$/.test(val)) {
        const ts = parseSheetDate(val);
        if (ts) displayVal = formatIsoDate(ts);
      } else if (/^time(\s+of\s+change)?$/i.test(lbl) && /^\d+(?:\.\d+)?$/.test(val)) {
        const n = Number(val);
        const frac = ((n % 1) + 1) % 1;
        displayVal = formatHHMM(frac * 1440);
      }
      rawPairs.push({ label: lbl, value: displayVal });
    }

    const detail = {
      rowId: `bh-${rIdx + 1}`,
      sheetRow: rIdx + 1,
      campaignPlanNo: get(r, col.campaignPlanNo),
      serialNo: get(r, col.serialNo),
      uid: get(r, col.uid),
      soNo: get(r, col.soNo),
      soItem: get(r, col.soItem),
      customer: get(r, col.customer),
      externalGrade: get(r, col.externalGrade),
      slabInternalGrade: get(r, col.slabInternalGrade),
      thickness: thkNum > 0 ? String(thkNum) : thkRaw,
      thicknessNum: thkNum,
      width: widNum > 0 ? String(widNum) : widRaw,
      widthNum: widNum,
      castingGrade,
      slabLength: get(r, col.slabLength),
      slabRequired: cleanNum(get(r, col.slabRequired)),
      slabCasted: cleanNum(get(r, col.slabCasted)),
      balanceSlabs: balSlabs,
      balanceMt: balMt,
      balPlateMt: pltMt,
      soThickness: get(r, col.soThickness),
      soWidth: get(r, col.soWidth),
      plateLength: get(r, col.plateLength),
      yieldPct: get(r, col.yieldPct),
      ratio: get(r, col.ratio),
      chargingRemarks: get(r, col.chargingRemarks),
      levelOfUt: get(r, col.levelOfUt),
      supplyCondition: get(r, col.supplyCondition),
      promiseDate: formatIsoDate(promiseTs) || get(r, col.promiseDate),
      promiseTs,
      slabDesignRemarks: get(r, col.slabDesignRemarks),
      priority: priorityText === '0' ? '' : priorityText,
      priorityKind,
      rakeNumber: get(r, col.rakeNumber),
      line: get(r, col.line),
      processRoute: get(r, col.processRoute),
      ppcRemark: get(r, col.ppcRemark),
      qcRemark: get(r, col.qcRemark),
      mixSlab: get(r, col.mixSlab),
      inspectionAgency: get(r, col.inspectionAgency),
      sampleRequired: get(r, col.sampleRequired),
      createdOn: formatIsoDate(createdTs),
      createdTs,
      castingRelDate: formatIsoDate(relTs),
      relTs,
      transferToPm: get(r, col.transferToPm),
      transferBalToPm: get(r, col.transferBalToPm),
      otifDate: formatIsoDate(parseSheetDate(get(r, col.otifDate))) || get(r, col.otifDate),
      otifStatus: get(r, col.otifStatus),
      releaseState: get(r, col.releaseState),
      freezeState: get(r, col.freezeState),
      rawPairs,
    };

    const key = makeGroupKey(detail.thickness, detail.width, castingGrade);
    let g = groupMap.get(key);
    if (!g) {
      g = {
        key,
        thickness: detail.thickness,
        thicknessNum: thkNum,
        width: detail.width,
        widthNum: widNum,
        castingGrade,
        balanceSlabs: 0,
        balanceMt: 0,
        balPlateMt: 0,
        heats: 0,
        exactHeats: 0,
        oldestCreatedTs: 0,
        oldestCreatedOn: '',
        oldestRelTs: 0,
        priorityKind: 'normal',
        customers: new Set(),
        routes: new Set(),
        priorities: new Set(),
        rows: [],
      };
      groupMap.set(key, g);
    }
    g.balanceSlabs += balSlabs;
    g.balanceMt += balMt;
    g.balPlateMt += pltMt;
    if (createdTs && (!g.oldestCreatedTs || createdTs < g.oldestCreatedTs)) {
      g.oldestCreatedTs = createdTs;
      g.oldestCreatedOn = formatIsoDate(createdTs);
    }
    if (relTs && (!g.oldestRelTs || relTs < g.oldestRelTs)) {
      g.oldestRelTs = relTs;
    }
    if (detail.customer) g.customers.add(detail.customer);
    if (detail.processRoute) g.routes.add(detail.processRoute);
    if (detail.priority) g.priorities.add(detail.priority);
    if (priorityKind === 'priority') g.priorityKind = 'priority';
    else if (priorityKind === 'last' && g.priorityKind === 'normal') g.priorityKind = 'last';
    g.rows.push(detail);
  }

  const groups = [...groupMap.values()].map((g) => {
    const exactHeats = g.balanceMt / BALANCE_HEAT_MT_PER_HEAT;
    const heats = Math.round(exactHeats);
    // Priority rows first (P-1 < P-2 < other priority < normal < LAS/LAST), then oldest Created On.
    g.rows.sort(compareBalanceHeatRows);
    const tentative = assignTentativeHeats(g.rows, heats, BALANCE_HEAT_MT_PER_HEAT);
    return {
      key: g.key,
      thickness: g.thickness,
      thicknessNum: g.thicknessNum,
      width: g.width,
      widthNum: g.widthNum,
      castingGrade: g.castingGrade,
      balanceSlabs: g.balanceSlabs,
      balanceMt: g.balanceMt,
      balPlateMt: g.balPlateMt,
      heats,
      exactHeats,
      rowCount: g.rows.length,
      oldestCreatedTs: g.oldestCreatedTs,
      oldestCreatedOn: g.oldestCreatedOn || formatIsoDate(g.oldestRelTs),
      sortDt: g.oldestCreatedTs || g.oldestRelTs || 9e15,
      priorityKind: g.priorityKind,
      customers: [...g.customers],
      routes: [...g.routes],
      priorities: [...g.priorities],
      rows: tentative.rows,
      heatBuckets: tentative.buckets,
    };
  });

  // Default: oldest open heat groups first by Created On (col 74).
  groups.sort((a, b) => a.sortDt - b.sortDt || a.thicknessNum - b.thicknessNum || a.widthNum - b.widthNum);
  const totalHeats = groups.reduce((acc, g) => acc + g.heats, 0);
  const thicknesses = [...thicknessSet].sort((a, b) => Number(a) - Number(b));

  return { groups, openCount, totalBalanceMt, totalPlateMt, totalSlabs, totalHeats, thicknesses, headers };
}

export function widthColorFor(width) {
  const key = normalizeDimKey(width);
  return WIDTH_COLOR_MAP[key] || '#ffffff';
}

export function pickGradeColor(grade, existingRows = [], insertIndex = existingRows.length) {
  const norm = normalizeGradeKey(grade);
  if (!norm) return '#ffffff';
  // Reuse the color if the exact same grade already exists in the current plan.
  for (const r of existingRows) {
    if (r.kind === 'heat' && normalizeGradeKey(r.grade) === norm && r.colors?.E && r.colors.E !== '#ffffff') {
      return r.colors.E;
    }
  }
  // Otherwise pick the first pastel color different from neighboring heat rows.
  let prevColor = '';
  for (let i = insertIndex - 1; i >= 0; i--) {
    if (existingRows[i]?.kind === 'heat') { prevColor = existingRows[i].colors?.E || ''; break; }
  }
  let nextColor = '';
  for (let i = insertIndex; i < existingRows.length; i++) {
    if (existingRows[i]?.kind === 'heat') { nextColor = existingRows[i].colors?.E || ''; break; }
  }
  const usedCount = new Map(GRADE_PALETTE.map((c) => [c, 0]));
  for (const r of existingRows) {
    if (r.kind === 'heat' && usedCount.has(r.colors?.E)) {
      usedCount.set(r.colors.E, usedCount.get(r.colors.E) + 1);
    }
  }
  const candidates = GRADE_PALETTE.filter((c) => c !== prevColor && c !== nextColor);
  candidates.sort((a, b) => (usedCount.get(a) || 0) - (usedCount.get(b) || 0));
  return candidates[0] || GRADE_PALETTE[0];
}

const WIDTH_ALT_PALETTE = ['#b6d7a8', '#ea9999', '#ffe599', '#cfe2f3', '#d9d2e9', '#f9cb9c', '#a2c4c9'];

// Automatically assigns a distinct color whenever GRADE (col E) or WIDTH (col D)
// changes between consecutive heat rows in a cast block (resetting after BREAK).
// Preserves contiguous same-grade/same-width colors, distinct custom colors, and G/H/I stage fills.
export function autoColorSequenceChanges(rows) {
  if (!Array.isArray(rows) || !rows.length) return rows;
  let prevGrade = '';
  let prevGradeColor = '';
  let prevWidth = '';
  let prevWidthColor = '';
  let gradeIdx = 0;
  let widthIdx = 0;

  return rows.map((row) => {
    if (!row || row.kind === 'break') {
      prevGrade = '';
      prevGradeColor = '';
      prevWidth = '';
      prevWidthColor = '';
      return row;
    }
    const gKey = normalizeGradeKey(row.grade);
    const wKey = normalizeDimKey(row.width);
    const colors = { ...(row.colors || defaultColors('heat')) };
    let nextGCol = String(colors.E || '#ffffff').trim().toLowerCase();
    let nextWCol = String(colors.D || '#ffffff').trim().toLowerCase();

    if (gKey) {
      if (gKey === prevGrade) {
        if (prevGradeColor) nextGCol = prevGradeColor;
      } else {
        const isBlank = !nextGCol || nextGCol === '#ffffff';
        const collides = Boolean(prevGradeColor && nextGCol === prevGradeColor);
        if (isBlank || collides) {
          let chosen = GRADE_PALETTE[gradeIdx % GRADE_PALETTE.length];
          for (let tries = 0; tries < GRADE_PALETTE.length; tries++) {
            const cand = GRADE_PALETTE[(gradeIdx + tries) % GRADE_PALETTE.length].toLowerCase();
            if (cand !== prevGradeColor) {
              chosen = cand;
              gradeIdx = (gradeIdx + tries + 1) % GRADE_PALETTE.length;
              break;
            }
          }
          nextGCol = chosen;
        }
      }
      prevGrade = gKey;
      prevGradeColor = nextGCol;
    }

    if (wKey) {
      if (wKey === prevWidth) {
        if (prevWidthColor) nextWCol = prevWidthColor;
      } else {
        const mapped = String(widthColorFor(row.width) || '#ffffff').toLowerCase();
        const isBlank = !nextWCol || nextWCol === '#ffffff';
        const collides = Boolean(prevWidthColor && nextWCol === prevWidthColor);
        if (isBlank || collides) {
          if (mapped && mapped !== '#ffffff' && mapped !== prevWidthColor) {
            nextWCol = mapped;
          } else if (mapped === '#ffffff' && !prevWidthColor) {
            nextWCol = '#ffffff';
          } else {
            let chosen = WIDTH_ALT_PALETTE[widthIdx % WIDTH_ALT_PALETTE.length];
            for (let tries = 0; tries < WIDTH_ALT_PALETTE.length; tries++) {
              const cand = WIDTH_ALT_PALETTE[(widthIdx + tries) % WIDTH_ALT_PALETTE.length].toLowerCase();
              if (cand !== prevWidthColor) {
                chosen = cand;
                widthIdx = (widthIdx + tries + 1) % WIDTH_ALT_PALETTE.length;
                break;
              }
            }
            nextWCol = chosen;
          }
        }
      }
      prevWidth = wKey;
      prevWidthColor = nextWCol;
    }

    if (nextGCol === String(colors.E || '').toLowerCase() && nextWCol === String(colors.D || '').toLowerCase()) {
      return row;
    }
    colors.E = nextGCol;
    colors.D = nextWCol;
    return { ...row, colors };
  });
}

export function inferRouteFromGrade(grade) {
  const g = String(grade || '').toUpperCase();
  if (g.endsWith('-VD') || g.includes('VD')) return 'VD';
  return '';
}

export function inferOrderType(source) {
  const route = String(source.processRoute || '').trim().toUpperCase();
  if (route === 'HTC') return 'HTC';
  if (route === 'NON HTC') return '';
  return route || '';
}

let uidCounter = 1;
export function newLocalRowId(prefix = 'loc') {
  return `${prefix}-${Date.now().toString(36)}-${(uidCounter++).toString(36)}`;
}

export function rowFromBalanceHeat(group, detailRow = null, existingRows = [], insertIndex = existingRows.length, opts = {}) {
  const grade = detailRow?.castingGrade || group?.castingGrade || '';
  const width = detailRow?.width || group?.width || '';
  const sec = detailRow?.thickness || group?.thickness || '';
  const route = inferRouteFromGrade(grade);

  let orderType = '';
  let bay = '';
  if (detailRow) {
    orderType = mapOrderTypeFromSupply(detailRow.supplyCondition, detailRow.processRoute)
      || inferNonHtcOrderType(detailRow.rakeNumber, detailRow.customer, detailRow.ebtpRegion);
    bay = bayFromPlateThickness(detailRow.soThickness);
  } else {
    const buckets = group?.heatBuckets || [];
    const requestedIdx = Number.isInteger(opts.bucketIndex) ? opts.bucketIndex : 0;
    const clampedIdx = buckets.length ? Math.max(0, Math.min(buckets.length - 1, requestedIdx)) : -1;
    if (clampedIdx >= 0) {
      orderType = buckets[clampedIdx].orderType || '';
      bay = buckets[clampedIdx].bay || '';
    }
  }

  const priorityLabel = detailRow?.customer
    ? (detailRow.priority ? `${detailRow.priority}: ${detailRow.customer}` : detailRow.customer)
    : '';
  const colors = defaultColors('heat');
  colors.D = widthColorFor(width);
  colors.E = pickGradeColor(grade, existingRows, insertIndex);
  // NEVER green on newly added heats — green is reserved for completion of heats.
  colors.G = '#ffffff';
  colors.H = orderTypeColorFor(orderType);
  colors.I = '#ffffff';
  return {
    id: newLocalRowId('ht'),
    kind: 'heat',
    priority: priorityLabel,
    seq: '',
    sec: String(sec),
    width: String(width),
    grade: String(grade),
    tapWeight: String(opts.tapWeight ?? DEFAULT_TAP_WEIGHT),
    route,
    orderType,
    bay,
    hydris: '',
    castStart: '',
    castEnd: '',
    colors,
    sourceKey: makeGroupKey(sec, width, grade),
    sourceRowId: detailRow?.rowId || null,
  };
}

export function createBreakRow(label = 'BREAK', bgHex = '#00ff00') {
  const colors = defaultColors('break');
  for (const k of ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I']) colors[k] = bgHex;
  return {
    id: newLocalRowId('brk'),
    kind: 'break',
    priority: '',
    breakLabel: label,
    seq: '', sec: '', width: '', grade: '', tapWeight: '', route: '', orderType: '', bay: '', hydris: '', castStart: '', castEnd: '',
    colors,
  };
}

export function parseHHMM(str) {
  const m = String(str || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

export function formatHHMM(totalMinutes) {
  const wrapped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`;
}

export function roundToNearest15Min(input = new Date()) {
  let totalMin;
  if (input instanceof Date) {
    totalMin = input.getHours() * 60 + input.getMinutes() + input.getSeconds() / 60;
  } else if (typeof input === 'number' && Number.isFinite(input)) {
    totalMin = input;
  } else {
    totalMin = parseHHMM(input);
    if (totalMin === null) return formatHHMM(0);
  }
  const rounded = (Math.round(totalMin / 15) * 15) % 1440;
  return formatHHMM(((rounded % 1440) + 1440) % 1440);
}

export function formatDurationLabel(minutes) {
  const mins = Math.max(0, Math.round(Number(minutes) || 0));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

// Dynamically locates the 24-hour casting day boundary (default 22:00 -> next 22:00).
// Falls back to DAY_ROLLOVER_ROWS (24) when autoTime is disabled or times are absent.
export function computeDayCutoffIndex(rows, {
  autoTime = true,
  dayHours = 24,
  fallbackRows = DAY_ROLLOVER_ROWS,
  defaultStartTime = DEFAULT_CAST_START,
} = {}) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return { cutoffIdx: fallbackRows, hasOverflow: false, dynamic: false, endTime: defaultStartTime };

  if (!autoTime) {
    return {
      cutoffIdx: fallbackRows,
      hasOverflow: list.length > fallbackRows,
      dynamic: false,
      endTime: defaultStartTime,
    };
  }

  const limitMin = Math.max(60, Math.round(dayHours * 60));
  let hasAnyTime = false;
  let dayStartStr = defaultStartTime;
  let prevEndClockMin = null;
  let elapsedMin = 0;

  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    if (!r || r.kind !== 'heat') continue;
    const sMin = parseHHMM(r.castStart);
    const eMin = parseHHMM(r.castEnd);
    if (sMin === null || eMin === null) continue;

    if (!hasAnyTime) {
      hasAnyTime = true;
      dayStartStr = formatHHMM(sMin);
    }

    const gapFromPrev = prevEndClockMin === null ? 0 : ((sMin - prevEndClockMin + 1440) % 1440);
    elapsedMin += gapFromPrev;
    const durMin = ((eMin - sMin + 1440) % 1440) || DEFAULT_STEP_MINUTES;

    // This heat starts at or after the 24h boundary -> cutoff sits right before it.
    if (elapsedMin >= limitMin) {
      return { cutoffIdx: i, hasOverflow: true, dynamic: true, endTime: dayStartStr };
    }
    const endElapsed = elapsedMin + durMin;
    // This heat runs past the 24h boundary -> spill it to next day cleanly.
    if (endElapsed > limitMin) {
      return { cutoffIdx: i, hasOverflow: true, dynamic: true, endTime: dayStartStr };
    }
    // Finishes right on the 24h mark -> overflow begins after this row.
    if (endElapsed === limitMin) {
      const nextIdx = i + 1;
      return {
        cutoffIdx: nextIdx,
        hasOverflow: list.length > nextIdx,
        dynamic: true,
        endTime: dayStartStr,
      };
    }
    elapsedMin = endElapsed;
    prevEndClockMin = eMin;
  }

  if (!hasAnyTime) {
    return {
      cutoffIdx: fallbackRows,
      hasOverflow: list.length > fallbackRows,
      dynamic: false,
      endTime: defaultStartTime,
    };
  }

  return {
    cutoffIdx: list.length,
    hasOverflow: false,
    dynamic: true,
    endTime: dayStartStr,
  };
}

// Returns row indices where ROUTE (col G) transitioned from NOT green -> green.
export function detectVdGreenTransitions(prevRows, nextRows) {
  if (!Array.isArray(prevRows) || !Array.isArray(nextRows)) return [];
  const prevById = new Map();
  prevRows.forEach((r, idx) => {
    if (r?.id) prevById.set(r.id, r);
    prevById.set(`__idx:${idx}`, r);
  });
  const hits = [];
  nextRows.forEach((r, idx) => {
    if (!r || r.kind !== 'heat') return;
    const prev = (r.id && prevById.has(r.id)) ? prevById.get(r.id) : prevById.get(`__idx:${idx}`);
    if (!prev || prev.kind !== 'heat') return;
    const wasGreen = isGreenCastedColor(prev.colors?.G);
    const nowGreen = isGreenCastedColor(r.colors?.G);
    if (!wasGreen && nowGreen) hits.push(idx);
  });
  return hits;
}

export function recalculateSequence(rows, {
  autoSeq = true,
  autoTime = false,
  startOffset = 0,
  stepMinutes = DEFAULT_STEP_MINUTES,
  defaultStartTime = DEFAULT_CAST_START,
  forceStartTime = false,
  preservePinned = true,
} = {}) {
  let seqIdx = Math.max(0, Number(startOffset) || 0);
  const defaultMin = parseHHMM(defaultStartTime) ?? 22 * 60;
  let cursorMin = null;

  return rows.map((row) => {
    if (row.kind === 'break') {
      seqIdx = 0;
      if (autoTime && cursorMin !== null) {
        const gapMin = isSectionChangeBreak(row) ? SECTION_BREAK_HOURS * 60 : stepMinutes;
        cursorMin = (cursorMin + gapMin) % 1440;
      }
      return { ...row };
    }
    const next = { ...row };
    if (autoSeq) {
      next.seq = `L+${seqIdx}`;
      seqIdx++;
    }
    if (autoTime) {
      const pinnedMin = (preservePinned && next.castStartPinned) ? parseHHMM(next.castStart) : null;
      if (pinnedMin !== null) {
        cursorMin = pinnedMin;
      } else if (cursorMin === null) {
        const explicit = forceStartTime ? null : parseHHMM(next.castStart);
        cursorMin = explicit !== null ? explicit : defaultMin;
      }
      next.castStart = formatHHMM(cursorMin);
      const endMin = (cursorMin + stepMinutes) % 1440;
      next.castEnd = formatHHMM(endMin);
      cursorMin = endMin;
    }
    return next;
  });
}

export function isGreenCastedColor(hex) {
  const s = String(hex ?? '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(s)) return false;
  const r = parseInt(s.slice(0, 2), 16);
  const g = parseInt(s.slice(2, 4), 16);
  const b = parseInt(s.slice(4, 6), 16);
  // Matches Google Sheets green completion colors (#34a853, #00ff00, #6aa84f, #38761d, etc.)
  // while excluding white, cyan (#00ffff), yellow, and soft pastel width green (#b6d7a8).
  return g >= 110 && g > r * 1.25 && g > b * 1.25;
}

export const HEAT_STAGE_LABELS = {
  casted: 'Casted',
  'under-vd': 'Under VD',
  'under-tapping': 'Under Tapping',
  planned: 'Planned',
};

// 3-stage SMS completion lifecycle from Google Sheet green highlights:
// - Green in ROUTE (G) + ORDER TYPE (H) + SHEARLINE/AB BAY (I) => Casted
// - Green in ROUTE (G) (with or without H) => Under VD
// - Green in ORDER TYPE (H) only => Under Tapping
// - Otherwise => Planned
export function getHeatStage(row) {
  if (!row || row.kind !== 'heat') return null;
  const g = isGreenCastedColor(row.colors?.G);
  const h = isGreenCastedColor(row.colors?.H);
  const i = isGreenCastedColor(row.colors?.I);
  if (g && h && i) return 'casted';
  if (g) return 'under-vd';
  if (h) return 'under-tapping';
  return 'planned';
}

// True strictly when all 3 columns (G, H, I) are green (fully casted).
export function isHeatCasted(row) {
  return getHeatStage(row) === 'casted';
}

// True for all active/done SMS stages (Under VD, Under Tapping, Casted).
// These are excluded from red SEC/width alerts and subtracted from open Balance Heat cap.
export function isHeatCommitted(row) {
  const stage = getHeatStage(row);
  return stage === 'casted' || stage === 'under-vd' || stage === 'under-tapping';
}

export function summarizeHeatStages(casterRows) {
  const counts = { casted: 0, underVd: 0, underTapping: 0, planned: 0, total: 0 };
  for (const r of casterRows || []) {
    const st = getHeatStage(r);
    if (!st) continue;
    counts.total++;
    if (st === 'casted') counts.casted++;
    else if (st === 'under-vd') counts.underVd++;
    else if (st === 'under-tapping') counts.underTapping++;
    else counts.planned++;
  }
  return counts;
}

export function computeScheduledCounts(casterRows) {
  const map = new Map();
  for (const r of casterRows || []) {
    if (r.kind !== 'heat') continue;
    const key = makeGroupKey(r.sec, r.width, r.grade);
    map.set(key, (map.get(key) || 0) + 1);
  }
  return map;
}

// Counts only unstarted (Planned) heats — excludes Under VD, Under Tapping, and Casted heats
// because active/completed heats leave open Balance Heat.
export function computeUncastedScheduledCounts(casterRows) {
  const map = new Map();
  for (const r of casterRows || []) {
    if (r.kind !== 'heat' || isHeatCommitted(r)) continue;
    const key = makeGroupKey(r.sec, r.width, r.grade);
    map.set(key, (map.get(key) || 0) + 1);
  }
  return map;
}

// Dragging a whole Balance Heat group inserts its remaining unscheduled heats;
// if all heats are already in sequence (or the group is an underheat with 0 full heats),
// returns the full group count (minimum 1) so the Underheat warning modal triggers.
export function groupDragHeatCount(group, scheduledCounts = new Map()) {
  const maxHeats = Math.max(0, Number(group?.heats) || 0);
  const inSeq = scheduledCounts?.get?.(group?.key) || 0;
  const remaining = maxHeats - inSeq;
  return remaining > 0 ? remaining : Math.max(1, maxHeats);
}

// Classifies a Balance Heat group as HTC if any open row has Process Route = HTC.
export function isGroupHtc(group) {
  return (group?.routes || []).some((rt) => String(rt || '').trim().toUpperCase() === 'HTC');
}

// True when any open row in the group has a valid Promise Date <= now + days (including overdue).
export function isGroupPromiseAtRisk(group, nowMs = Date.now(), days = 7) {
  const cutoff = nowMs + days * 86400 * 1000;
  for (const r of group?.rows || []) {
    if (r.promiseTs && r.promiseTs > 0 && r.promiseTs <= cutoff) return true;
  }
  return false;
}

// Returns explicitly-mentioned priority labels whose row Created On date is strictly more than `months` calendar month(s) old.
export function getAgedGroupPriorities(group, nowMs = Date.now(), months = 1) {
  const cutoffDate = new Date(nowMs);
  cutoffDate.setMonth(cutoffDate.getMonth() - months);
  const cutoffTs = cutoffDate.getTime();
  const labels = new Set();
  let oldestTs = 0;
  let oldestDate = '';
  for (const r of group?.rows || []) {
    if (r.priorityKind !== 'priority' || !r.priority) continue;
    const ts = r.createdTs || 0;
    if (ts > 0 && ts < cutoffTs) {
      labels.add(r.priority);
      if (!oldestTs || ts < oldestTs) {
        oldestTs = ts;
        oldestDate = r.createdOn || formatIsoDate(ts);
      }
    }
  }
  return { show: labels.size > 0, labels: [...labels], oldestTs, oldestDate };
}

// One-click Auto-Sequence plan builder:
// Sorts selected Balance Heat groups by SEC descending, then WIDTH descending (widest -> narrowest),
// and within the same width uses the learned grade compatibility graph (preferring 2026-active pairs)
// to minimize incompatible transitions, breaking ties by priority rank and oldest Created On.
// Emits an ordered list of { type: 'group', group, count } and { type: 'sec-break', sec, label, color } entries.
export function buildAutoSequencePlan(groups, scheduledCounts = new Map(), opts = {}) {
  const compatData = opts?.compatData || null;
  const priOrder = (kind) => (kind === 'priority' ? 0 : kind === 'last' ? 2 : 1);
  const baseCmp = (a, b) =>
    (priOrder(a.priorityKind) - priOrder(b.priorityKind)) ||
    ((a.sortDt || 9e15) - (b.sortDt || 9e15)) ||
    String(a.castingGrade || '').localeCompare(String(b.castingGrade || ''));

  // Group by SEC (desc), then WIDTH (desc). Within each (SEC, WIDTH) bucket, order greedily by compatibility.
  const buckets = new Map();
  for (const g of groups || []) {
    const secKey = cleanNum(g.thickness);
    const widthKey = cleanNum(g.width);
    const bk = `${secKey}|${widthKey}`;
    if (!buckets.has(bk)) buckets.set(bk, { secKey, widthKey, items: [] });
    buckets.get(bk).items.push(g);
  }
  const orderedBuckets = [...buckets.values()].sort(
    (a, b) => (b.secKey - a.secKey) || (b.widthKey - a.widthKey)
  );

  const sorted = [];
  let prevGrade = '';
  let prevBucketSec = null;
  for (const b of orderedBuckets) {
    if (prevBucketSec !== null && b.secKey !== prevBucketSec) prevGrade = '';
    const pool = [...b.items].sort(baseCmp);
    if (!compatData || !pool.length) {
      for (const g of pool) {
        sorted.push(g);
        prevGrade = g.castingGrade || prevGrade;
      }
    } else {
      while (pool.length) {
        let pickIdx = 0;
        if (prevGrade && pool.length > 1) {
          let bestScore = -1;
          for (let i = 0; i < pool.length; i++) {
            const sc = gradeTransitionScore(prevGrade, pool[i].castingGrade, compatData);
            if (sc > bestScore) {
              bestScore = sc;
              pickIdx = i;
            }
          }
        }
        const [picked] = pool.splice(pickIdx, 1);
        sorted.push(picked);
        prevGrade = picked.castingGrade || prevGrade;
      }
    }
    prevBucketSec = b.secKey;
  }

  const plan = [];
  let prevSec = '';
  for (const g of sorted) {
    const sec = normalizeDimKey(g.thickness);
    if (prevSec && sec && sec !== prevSec) {
      plan.push({
        type: 'sec-break',
        sec,
        label: formatSectionBreakLabel(sec),
        color: SECTION_BREAK_COLOR,
      });
    }
    plan.push({
      type: 'group',
      group: g,
      count: groupDragHeatCount(g, scheduledCounts),
    });
    if (sec) prevSec = sec;
  }
  return plan;
}

export function computeScheduledDetails(casterRows) {
  const byGroup = new Map(); // groupKey -> { count, castedCount, committedCount, stageCounts, slots }
  const byRowId = new Map(); // sourceRowId -> slots[]
  (casterRows || []).forEach((r, idx) => {
    if (r.kind !== 'heat') return;
    const key = makeGroupKey(r.sec, r.width, r.grade);
    const stage = getHeatStage(r) || 'planned';
    const casted = stage === 'casted';
    const committed = stage !== 'planned';
    const slot = {
      idx,
      id: r.id,
      rowNum: idx + 1,
      sheetRow: idx + 3,
      seq: r.seq || '',
      castStart: r.castStart || '',
      priority: r.priority || '',
      stage,
      stageLabel: HEAT_STAGE_LABELS[stage],
      casted,
      committed,
      sourceRowId: r.sourceRowId || null,
    };
    let entry = byGroup.get(key);
    if (!entry) {
      entry = {
        count: 0,
        castedCount: 0,
        committedCount: 0,
        stageCounts: { casted: 0, 'under-vd': 0, 'under-tapping': 0, planned: 0 },
        slots: [],
      };
      byGroup.set(key, entry);
    }
    entry.count++;
    if (casted) entry.castedCount++;
    if (committed) entry.committedCount++;
    entry.stageCounts[stage] = (entry.stageCounts[stage] || 0) + 1;
    entry.slots.push(slot);
    if (r.sourceRowId) {
      if (!byRowId.has(r.sourceRowId)) byRowId.set(r.sourceRowId, []);
      byRowId.get(r.sourceRowId).push(slot);
    }
  });
  return { byGroup, byRowId };
}

// Checks whether adding `items` ({ gkey, count }) would exceed each group's max rounded heats (Balance MT / 230).
// Counts ALL heats currently in sequence (including Casted, Under VD, Under Tapping, and Planned)
// so already-processing heats trigger the underheat/in-progress warning until Balance Heat refreshes.
export function checkUnderheatOverflow(groups, casterRows, items) {
  const groupByKey = new Map((groups || []).map((g) => [g.key, g]));
  const details = computeScheduledDetails(casterRows);
  const addingByKey = new Map();
  for (const it of items || []) {
    if (!it?.gkey) continue;
    addingByKey.set(it.gkey, (addingByKey.get(it.gkey) || 0) + Math.max(0, Number(it.count) || 0));
  }
  const overflows = [];
  for (const [gkey, addCount] of addingByKey) {
    const g = groupByKey.get(gkey);
    if (!g || addCount <= 0) continue;
    const maxHeats = Math.max(0, Number(g.heats) || 0);
    const entry = details.byGroup.get(gkey);
    const inSeq = entry?.count || 0;
    const stageCounts = entry?.stageCounts || { casted: 0, 'under-vd': 0, 'under-tapping': 0, planned: 0 };
    const totalAfter = inSeq + addCount;
    if (totalAfter > maxHeats) {
      const targetMt = totalAfter * BALANCE_HEAT_MT_PER_HEAT;
      const shortfallMt = Math.max(0, targetMt - g.balanceMt);
      overflows.push({
        gkey,
        group: g,
        maxHeats,
        inSeq,
        stageCounts,
        addCount,
        totalAfter,
        shortfallMt,
      });
    }
  }
  return overflows;
}

export function suggestNextDateTitle(currentTitle) {
  const m = String(currentTitle || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) {
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    return `${dd}/${mm}/${now.getFullYear()}`;
  }
  const day = Number(m[1]);
  const month = Number(m[2]);
  let year = Number(m[3]);
  const shortYear = year < 100;
  if (shortYear) year += 2000;
  const dt = new Date(Date.UTC(year, month - 1, day + 1));
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = shortYear ? String(dt.getUTCFullYear()).slice(-2) : String(dt.getUTCFullYear());
  return `${dd}/${mm}/${yyyy}`;
}

export function cloneRows(rows) {
  return (rows || []).map((r) => ({ ...r, colors: { ...(r.colors || defaultColors(r.kind)) } }));
}

export function computeWidthBreakdown(casterRows) {
  const counts = new Map();
  for (const r of casterRows || []) {
    if (r.kind !== 'heat') continue;
    const w = normalizeDimKey(r.width) || '—';
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([width, count]) => ({ width, count, widthNum: cleanNum(width) }))
    .sort((a, b) => b.widthNum - a.widthNum || a.width.localeCompare(b.width));
}

export function computeBlockStats(casterRows) {
  // Returns map of heatIndex -> block info, and breakIndex -> preceding block summary.
  const blockTotals = new Map();
  let blockStart = -1;
  let heats = 0;
  let mt = 0;
  let blockIdx = 0;
  const finish = (endIdx) => {
    if (heats > 0) {
      blockIdx++;
      blockTotals.set(blockStart, { blockIdx, heats, mt, endIdx });
    }
    blockStart = -1;
    heats = 0;
    mt = 0;
  };
  (casterRows || []).forEach((r, i) => {
    if (r.kind === 'break') {
      finish(i - 1);
      return;
    }
    if (blockStart === -1) blockStart = i;
    heats++;
    mt += cleanNum(r.tapWeight) || DEFAULT_TAP_WEIGHT;
  });
  finish((casterRows || []).length - 1);
  return blockTotals;
}

// Detects metallurgical sequence anomalies within the same continuous cast (no BREAK between).
// Returns Map<rowIndex, string[]> (kept for backward compatibility).
export function detectSequenceWarnings(casterRows) {
  const alerts = detectSequenceAlerts(casterRows);
  const map = new Map();
  for (const [idx, list] of alerts) {
    map.set(idx, list.map((a) => a.message));
  }
  return map;
}

// Structured alerts with concrete one-click fixes per row.
export function detectSequenceAlerts(casterRows) {
  const alertMap = new Map(); // rowIndex -> [{ kind, message, prevIdx, fixes[] }]
  let prevHeat = null;
  let prevIdx = -1;
  let blockStart = -1;

  const findBlockEnd = (start) => {
    let end = start;
    while (end + 1 < casterRows.length && casterRows[end + 1]?.kind === 'heat') end++;
    return end;
  };

  (casterRows || []).forEach((r, i) => {
    if (r.kind === 'break') {
      prevHeat = null;
      prevIdx = -1;
      blockStart = -1;
      return;
    }
    if (blockStart === -1) blockStart = i;
    const list = [];
    if (prevHeat) {
      const prevSec = cleanNum(prevHeat.sec);
      const curSec = cleanNum(r.sec);
      if (prevSec > 0 && curSec > 0 && prevSec !== curSec) {
        list.push({
          kind: 'sec-change',
          message: `SEC change ${prevSec}→${curSec} without BREAK`,
          short: `SEC ${prevSec}→${curSec}`,
          prevIdx,
          prevSec,
          curSec,
          fixes: [
            { id: 'insert-thk-break', label: `Insert thk break (${curSec}mm)`, rowIdx: i, sec: curSec },
            { id: 'match-sec', label: `Set SEC to ${prevSec}`, rowIdx: i, sec: prevSec },
          ],
        });
      }
      const prevW = cleanNum(prevHeat.width);
      const curW = cleanNum(r.width);
      const wDiff = curW - prevW;
      if (prevW > 0 && curW > 0 && wDiff > 0) {
        const blockEnd = findBlockEnd(blockStart);
        const fixes = [
          { id: 'insert-break', label: 'Insert BREAK above', rowIdx: i },
          { id: 'swap-prev', label: `Swap with Row ${prevIdx + 1}`, rowIdx: i, prevIdx },
        ];
        if (blockEnd > blockStart) {
          fixes.push({
            id: 'sort-block-width',
            label: `Sort block widest→narrowest (R${blockStart + 1}–R${blockEnd + 1})`,
            blockStart,
            blockEnd,
          });
        }
        const overLimit = wDiff > MAX_WIDTH_JUMP_MM;
        list.push({
          kind: 'width-widen',
          message: overLimit
            ? `Width widens ${prevW}→${curW} (+${wDiff}mm, exceeds ${MAX_WIDTH_JUMP_MM}mm limit)`
            : `Width widens ${prevW}→${curW} (+${wDiff}mm)`,
          short: `W +${wDiff}mm${overLimit ? '!' : ''}`,
          prevIdx,
          prevWidth: prevW,
          curWidth: curW,
          overLimit,
          fixes,
        });
      } else if (prevW > 0 && curW > 0 && -wDiff > MAX_WIDTH_JUMP_MM) {
        const drop = prevW - curW;
        const blockEnd = findBlockEnd(blockStart);
        const fixes = [
          { id: 'insert-break', label: 'Insert BREAK above', rowIdx: i },
        ];
        if (blockEnd > blockStart) {
          const sortedWidths = casterRows
            .slice(blockStart, blockEnd + 1)
            .map((x) => cleanNum(x.width))
            .sort((a, b) => b - a);
          let sortedMaxDrop = 0;
          for (let s = 1; s < sortedWidths.length; s++) {
            if (sortedWidths[s - 1] > 0 && sortedWidths[s] > 0) {
              sortedMaxDrop = Math.max(sortedMaxDrop, sortedWidths[s - 1] - sortedWidths[s]);
            }
          }
          if (sortedMaxDrop < drop) {
            fixes.push({
              id: 'sort-block-width',
              label: `Sort block widest→narrowest (R${blockStart + 1}–R${blockEnd + 1})`,
              blockStart,
              blockEnd,
            });
          }
        }
        list.push({
          kind: 'width-jump',
          message: `Width jump ${prevW}→${curW} (-${drop}mm) exceeds ${MAX_WIDTH_JUMP_MM}mm limit`,
          short: `W -${drop}mm`,
          prevIdx,
          prevWidth: prevW,
          curWidth: curW,
          fixes,
        });
      }
    }
    if (list.length && !isHeatCommitted(r)) alertMap.set(i, list);
    prevHeat = r;
    prevIdx = i;
  });
  return alertMap;
}

// Checks a single Planned (non-committed) Slab Caster heat row against open Balance Heat groups.
// Skips Under VD, Under Tapping, and Casted heats and incomplete rows (missing SEC/WIDTH/GRADE).
// Compares cumulative planned heats up to rowIdx against maxHeats so valid earlier heats stay clean
// and only excess/underheat heats are flagged amber.
export function checkBalanceHeatMatch(bhGroups, casterRows, rowIdx) {
  const r = casterRows?.[rowIdx];
  if (!r || r.kind !== 'heat' || isHeatCommitted(r)) return null;
  const sec = String(r.sec ?? '').trim();
  const width = String(r.width ?? '').trim();
  const grade = String(r.grade ?? '').trim();
  if (!sec || !width || !grade) return null;

  const key = makeGroupKey(sec, width, grade);
  const group = (bhGroups || []).find((g) => g.key === key) || null;
  if (!group) {
    return {
      kind: 'bh-missing',
      severity: 'amber',
      message: `Heat missing (${sec}×${width} ${grade}), please add plan.`,
      groupKey: null,
      rowIdx,
    };
  }
  const maxHeats = Math.max(0, Number(group.heats) || 0);
  let uncastedUpToHere = 0;
  let totalUncasted = 0;
  for (let i = 0; i < (casterRows || []).length; i++) {
    const x = casterRows[i];
    if (!x || x.kind !== 'heat' || isHeatCommitted(x)) continue;
    if (makeGroupKey(x.sec, x.width, x.grade) !== key) continue;
    totalUncasted++;
    if (i <= rowIdx) uncastedUpToHere++;
  }
  if (uncastedUpToHere > maxHeats) {
    const label = maxHeats === 0
      ? `Underheat — no full plan (${Math.round(group.balanceMt)} MT < 115 MT), please add plan.`
      : `Underheat / over Balance Heat (${totalUncasted}/${maxHeats} uncasted · ${Math.round(group.balanceMt)} MT), please add plan.`;
    return {
      kind: 'bh-over',
      severity: 'amber',
      message: label,
      groupKey: group.key,
      used: totalUncasted,
      maxHeats,
      rowIdx,
    };
  }
  return null;
}

// Normalizes a casting grade for compatibility matching (strips -VD/-RH/-LF suffix and whitespace).
export function normalizeBaseGrade(grade) {
  return String(grade ?? '').trim().toUpperCase().replace(/\s+/g, '').replace(/-(VD|RH|LF)$/, '');
}

// Canonical BIDIRECTIONAL pair key (sorted alphabetically: "A<>B").
export function compatEdgeKey(fromGrade, toGrade) {
  const a = normalizeBaseGrade(fromGrade);
  const b = normalizeBaseGrade(toGrade);
  if (!a || !b) return '';
  return a < b ? `${a}<>${b}` : `${b}<>${a}`;
}

function lookupPairStats(fromBase, toBase, compatData) {
  const key = fromBase < toBase ? `${fromBase}<>${toBase}` : `${toBase}<>${fromBase}`;
  const fwdLegacy = `${fromBase}>${toBase}`;
  const revLegacy = `${toBase}>${fromBase}`;
  const pairs = compatData?.pairs || {};
  const legacyEdges = compatData?.edges || {};
  const learned = compatData?.learnedEdges || {};
  const accepted = compatData?.accepted || {};

  const isAccepted = Boolean(accepted[key] || accepted[fwdLegacy] || accepted[revLegacy]);
  const histArr = pairs[key] || null;
  let histCount = histArr ? (Number(histArr[0]) || 0) : 0;
  let lastDate = histArr ? String(histArr[1] || '') : '';
  let is2026 = histArr ? Boolean(histArr[2]) : lastDate.startsWith('2026');

  if (!histArr) {
    const lf = legacyEdges[fwdLegacy];
    const lr = legacyEdges[revLegacy];
    if (lf) {
      histCount += Number(lf[0]) || 0;
      if (String(lf[2] || '') > lastDate) lastDate = String(lf[2] || '');
    }
    if (lr) {
      histCount += Number(lr[0]) || 0;
      if (String(lr[2] || '') > lastDate) lastDate = String(lr[2] || '');
    }
    is2026 = lastDate.startsWith('2026');
  }

  let learnedCount = 0;
  for (const lk of [key, fwdLegacy, revLegacy]) {
    if (learned[lk]) {
      learnedCount += Number(learned[lk][0]) || 1;
      const ld = String(learned[lk][1] || '');
      if (ld > lastDate) lastDate = ld;
      if (ld.startsWith('2026') || ld.startsWith('2027')) is2026 = true;
    }
  }
  return { key, isAccepted, histCount, learnedCount, totalCount: histCount + learnedCount, lastDate, is2026 };
}

// Numeric compatibility score used by Auto-Sequence to order grades within the same width.
// Strongly prefers: same grade > accepted > 2026-active proven (n>=2) > 2025 proven (n>=2) > one-off (n=1) > unseen.
export function gradeTransitionScore(fromGrade, toGrade, compatData = null) {
  const fromBase = normalizeBaseGrade(fromGrade);
  const toBase = normalizeBaseGrade(toGrade);
  if (!fromBase || !toBase) return 0;
  if (fromBase === toBase) return 1000;
  if (!compatData) return 0;
  const minCount = Math.max(1, Number(compatData?.rules?.minCount) || 2);
  const st = lookupPairStats(fromBase, toBase, compatData);
  if (st.isAccepted) return 800;
  if (st.totalCount >= minCount) {
    return (st.is2026 ? 500 : 300) + Math.min(100, st.totalCount);
  }
  if (st.totalCount === 1) return 100;
  return 0;
}

// Evaluates whether two grades can be sequenced together inside the same tundish block.
// V2 rules: bidirectional (A<->B), minimum combined count >= 2, MIX holds ignored,
// 2026-active pairs preferred in Auto-Sequence, unseen/new grades soft-warned until accepted.
export function checkGradeCompatibility(fromGrade, toGrade, compatData = null) {
  const fromBase = normalizeBaseGrade(fromGrade);
  const toBase = normalizeBaseGrade(toGrade);
  if (!fromBase || !toBase || fromBase === toBase) {
    return { ok: true, reason: 'same', fromBase, toBase };
  }
  if (!compatData) return { ok: true, reason: 'unloaded', fromBase, toBase };

  const minCount = Math.max(1, Number(compatData?.rules?.minCount) || 2);
  const grades = compatData.grades || {};
  const clusters = compatData.clusters || {};
  const st = lookupPairStats(fromBase, toBase, compatData);

  if (st.isAccepted) {
    return { ok: true, reason: 'accepted', fromBase, toBase, pairKey: st.key };
  }
  if (st.totalCount >= minCount) {
    return {
      ok: true,
      reason: st.learnedCount > 0 && st.histCount < minCount ? 'learned' : 'compatible',
      fromBase,
      toBase,
      pairKey: st.key,
      count: st.totalCount,
      lastDate: st.lastDate,
      is2026: st.is2026,
    };
  }

  const fromHeats = Number(grades[fromBase]) || 0;
  const toHeats = Number(grades[toBase]) || 0;
  const fromCluster = clusters[fromBase] || null;
  const toCluster = clusters[toBase] || null;

  let reason = 'unseen-pair';
  let standaloneGrade = '';
  let standaloneHeats = 0;
  let message = `${fromBase} ↔ ${toBase}: not seen together (≥${minCount}×) in TCM history`;

  if (st.totalCount === 1) {
    reason = 'one-off';
    message = `${fromBase} ↔ ${toBase}: seen only once${st.lastDate ? ` (${st.lastDate})` : ''} — confirm to allow`;
  } else if (!fromHeats || !toHeats) {
    reason = 'new-grade';
    const unseen = !fromHeats && !toHeats ? `${fromBase} & ${toBase}` : (!fromHeats ? fromBase : toBase);
    message = `${fromBase} ↔ ${toBase}: ${unseen} not in TCM history yet — confirm compatibility`;
  } else if (fromHeats >= 3 && !fromCluster) {
    reason = 'standalone';
    standaloneGrade = fromBase;
    standaloneHeats = fromHeats;
    message = `${fromBase} ↔ ${toBase}: ${fromBase} cast ${fromHeats} heats with no proven partner (≥${minCount}×)`;
  } else if (toHeats >= 3 && !toCluster) {
    reason = 'standalone';
    standaloneGrade = toBase;
    standaloneHeats = toHeats;
    message = `${fromBase} ↔ ${toBase}: ${toBase} cast ${toHeats} heats with no proven partner (≥${minCount}×)`;
  }

  return {
    ok: false,
    severity: 'soft',
    reason,
    pairKey: st.key,
    fromBase,
    toBase,
    count: st.totalCount,
    lastDate: st.lastDate,
    fromHeats,
    toHeats,
    fromCluster,
    toCluster,
    standaloneGrade,
    standaloneHeats,
    message,
  };
}

// Detects soft grade-compatibility warnings on consecutive un-broken heat rows.
// Resets at BREAK rows and skips committed (Under VD / Under Tapping / Casted) heats.
export function detectGradeCompatAlerts(rows, compatData = null) {
  const map = new Map();
  if (!compatData) return map;
  let prevHeat = null;
  (rows || []).forEach((r, i) => {
    if (!r) return;
    if (r.kind === 'break') { prevHeat = null; return; }
    if (r.kind !== 'heat') return;
    if (prevHeat && prevHeat.grade && r.grade && !isHeatCommitted(r)) {
      const res = checkGradeCompatibility(prevHeat.grade, r.grade, compatData);
      if (!res.ok) {
        map.set(i, {
          ...res,
          kind: 'grade-compat',
          fromGrade: prevHeat.grade,
          toGrade: r.grade,
          fixes: [{ kind: 'insert-break', atIdx: i, label: `Insert BREAK before Row ${i + 1}` }],
        });
      }
    }
    prevHeat = r;
  });
  return map;
}

// Discovers bidirectional grade transitions from consecutive Casted heat pairs (no BREAK between them).
export function learnGradeTransitionsFromRows(rows, compatData = null) {
  const seen = new Set();
  const out = [];
  const minCount = Math.max(1, Number(compatData?.rules?.minCount) || 2);
  let prevHeat = null;
  for (const r of rows || []) {
    if (!r) continue;
    if (r.kind === 'break') { prevHeat = null; continue; }
    if (r.kind !== 'heat') continue;
    if (prevHeat && isHeatCasted(prevHeat) && isHeatCasted(r)) {
      const from = normalizeBaseGrade(prevHeat.grade);
      const to = normalizeBaseGrade(r.grade);
      if (from && to && from !== to) {
        const key = from < to ? `${from}<>${to}` : `${to}<>${from}`;
        const st = lookupPairStats(from, to, compatData);
        if (!seen.has(key) && st.totalCount < minCount) {
          seen.add(key);
          out.push({ from, to, key });
        }
      }
    }
    prevHeat = r;
  }
  return out;
}

// Parses Excel/Sheets tab-separated (or comma/multi-space) paste rows like:
//   300\t2100\tJA35WYNR01-VD\t455
// 4th column is Balance MT -> ROUND(MT / 230, 0) heats; 3-column rows default to 1 heat.
export function parseExcelHeatPaste(text, bhGroups = [], casterRows = [], heatMt = BALANCE_HEAT_MT_PER_HEAT) {
  const lines = String(text ?? '').split(/\r?\n/);
  const groupByKey = new Map((bhGroups || []).map((g) => [g.key, g]));
  const scheduled = computeUncastedScheduledCounts(casterRows);
  const runningAdded = new Map();
  const parsed = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const cols = rawLine.includes('\t')
      ? rawLine.split('\t').map((c) => c.trim())
      : trimmed.includes(',')
        ? trimmed.split(',').map((c) => c.trim())
        : trimmed.split(/\s+/);

    if (cols.length < 3) {
      parsed.push({
        valid: false,
        raw: trimmed,
        reason: 'Need at least 3 columns (SEC, WIDTH, GRADE)',
        sec: cols[0] || '',
        width: cols[1] || '',
        grade: cols[2] || '',
        mt: null,
        heats: 0,
      });
      continue;
    }

    const secNum = cleanNum(cols[0]);
    const widthNum = cleanNum(cols[1]);
    const grade = String(cols[2] || '').trim();
    // Auto-skip obvious header rows (e.g. "SEC WIDTH GRADE QTY")
    if (secNum <= 0 && /^(sec|thk|thickness)$/i.test(cols[0])) continue;
    if (secNum <= 0 || widthNum <= 0 || !grade) {
      parsed.push({
        valid: false,
        raw: trimmed,
        reason: 'Invalid SEC, WIDTH, or GRADE',
        sec: cols[0] || '',
        width: cols[1] || '',
        grade,
        mt: null,
        heats: 0,
      });
      continue;
    }

    const mt = cols.length >= 4 && cols[3] !== '' ? cleanNum(cols[3]) : null;
    const rawHeats = mt !== null ? Math.round(mt / heatMt) : 1;
    const heats = Math.max(0, rawHeats);
    const secStr = normalizeDimKey(secNum);
    const widthStr = normalizeDimKey(widthNum);
    const key = makeGroupKey(secStr, widthStr, grade);
    const group = groupByKey.get(key) || null;

    const alreadyInSeq = (scheduled.get(key) || 0) + (runningAdded.get(key) || 0);
    runningAdded.set(key, (runningAdded.get(key) || 0) + heats);

    let bhStatus = 'missing';
    let bhMessage = 'Missing in Balance Heat — please add plan';
    let maxHeats = 0;
    let previewOrderType = '';
    let previewBay = '';
    if (group) {
      maxHeats = Math.max(0, Number(group.heats) || 0);
      if (alreadyInSeq + heats > maxHeats) {
        bhStatus = 'over';
        bhMessage = `Over BH (${alreadyInSeq + heats}/${maxHeats} heats · ${Math.round(group.balanceMt)} MT)`;
      } else {
        bhStatus = 'matched';
        bhMessage = `Matched BH (${alreadyInSeq + heats}/${maxHeats})`;
      }
      const bIdx = Math.min(Math.max(0, (group.heatBuckets?.length || 1) - 1), alreadyInSeq);
      const b = group.heatBuckets?.[bIdx];
      if (b) {
        previewOrderType = b.orderType || '';
        previewBay = b.bay || '';
      }
    }

    parsed.push({
      valid: true,
      raw: trimmed,
      sec: secStr,
      width: widthStr,
      grade,
      mt,
      heats,
      isUnderheat: mt !== null && heats === 0,
      key,
      group,
      bhStatus,
      bhMessage,
      maxHeats,
      alreadyInSeq,
      previewOrderType,
      previewBay,
    });
  }
  return parsed;
}

// Returns contiguous visual alert ranges [{ startIdx, endIdx, rootIdx, severity: 'red' }]
// so any trailing heats after an un-broken SEC change or width widening glow inside ONE outer B:I frame.
export function computeAlertRanges(casterRows, alertsMap) {
  const ranges = [];
  if (!alertsMap || !alertsMap.size) return ranges;
  let i = 0;
  while (i < (casterRows || []).length) {
    if (!alertsMap.has(i) || casterRows[i]?.kind !== 'heat') { i++; continue; }
    const startIdx = i;
    let endIdx = i;
    while (endIdx + 1 < casterRows.length && casterRows[endIdx + 1]?.kind === 'heat' && !isHeatCommitted(casterRows[endIdx + 1])) {
      endIdx++;
    }
    ranges.push({ startIdx, endIdx, rootIdx: startIdx, severity: 'red' });
    i = endIdx + 1;
  }
  return ranges;
}

export function applySequenceFix(rows, fix) {
  const next = cloneRows(rows);
  if (!fix) return next;
  if (fix.id === 'insert-thk-break') {
    const label = formatSectionBreakLabel(fix.sec);
    next.splice(fix.rowIdx, 0, createBreakRow(label, SECTION_BREAK_COLOR));
    return next;
  }
  if (fix.id === 'insert-break') {
    next.splice(fix.rowIdx, 0, createBreakRow('BREAK', '#00ff00'));
    return next;
  }
  if (fix.id === 'match-sec' && next[fix.rowIdx]) {
    next[fix.rowIdx].sec = String(fix.sec);
    return next;
  }
  if (fix.id === 'swap-prev' && next[fix.rowIdx] && next[fix.prevIdx]) {
    const tmp = next[fix.prevIdx];
    next[fix.prevIdx] = next[fix.rowIdx];
    next[fix.rowIdx] = tmp;
    return next;
  }
  if (fix.id === 'sort-block-width') {
    const start = Math.max(0, fix.blockStart);
    const end = Math.min(next.length - 1, fix.blockEnd);
    const slice = next.slice(start, end + 1);
    // Stable sort widest -> narrowest (preserving relative order within equal widths).
    slice.sort((a, b) => cleanNum(b.width) - cleanNum(a.width));
    next.splice(start, slice.length, ...slice);
    return next;
  }
  return next;
}

// Moves an arbitrary sorted set of row indices as one contiguous cluster to insertAt.
export function moveRowIndices(rows, indices, insertAt) {
  const selectedSet = new Set((indices || []).filter((i) => i >= 0 && i < rows.length));
  if (!selectedSet.size) return cloneRows(rows);
  const clampedInsert = Math.max(0, Math.min(rows.length, insertAt));
  const moving = [];
  const remaining = [];
  let beforeCount = 0;
  rows.forEach((r, i) => {
    if (selectedSet.has(i)) {
      moving.push({ ...r, colors: { ...(r.colors || defaultColors(r.kind)) } });
      if (i < clampedInsert) beforeCount++;
    } else {
      remaining.push({ ...r, colors: { ...(r.colors || defaultColors(r.kind)) } });
    }
  });
  const target = Math.max(0, Math.min(remaining.length, clampedInsert - beforeCount));
  remaining.splice(target, 0, ...moving);
  return remaining;
}

export function applyBulkPatchToIndices(rows, indices, patch = {}, colorPatch = null) {
  const selectedSet = new Set(indices || []);
  return (rows || []).map((r, i) => {
    if (!selectedSet.has(i)) return { ...r, colors: { ...(r.colors || defaultColors(r.kind)) } };
    const next = { ...r, colors: { ...(r.colors || defaultColors(r.kind)) } };
    if (next.kind === 'heat') {
      for (const [k, v] of Object.entries(patch)) {
        if (v !== undefined && v !== null && String(v) !== '') {
          next[k] = String(v).trim();
        }
      }
    } else if (patch.priority !== undefined && String(patch.priority) !== '') {
      next.priority = String(patch.priority).trim();
    }
    if (colorPatch && typeof colorPatch === 'object') {
      for (const [colKey, hex] of Object.entries(colorPatch)) {
        if (hex) next.colors[colKey] = hex;
      }
    }
    return next;
  });
}

// When coloring WIDTH (col D) or GRADE (col E), automatically propagate forward
// through contiguous heat rows that share the exact same width or grade (stopping at BREAK or mismatch).
export function expandColorTargetIndices(rows, targetIndices, cols = []) {
  const expanded = new Set(targetIndices || []);
  const colSet = new Set(cols || []);
  const matchWidth = colSet.size === 1 && colSet.has('D');
  const matchGrade = colSet.size === 1 && colSet.has('E');
  if (!matchWidth && !matchGrade) return [...expanded].sort((a, b) => a - b);

  for (const idx of targetIndices || []) {
    const base = rows?.[idx];
    if (!base || base.kind !== 'heat') continue;
    const keyVal = matchWidth ? normalizeDimKey(base.width) : normalizeGradeKey(base.grade);
    if (!keyVal) continue;
    for (let k = idx + 1; k < (rows || []).length; k++) {
      const nxt = rows[k];
      if (!nxt || nxt.kind !== 'heat') break;
      const curVal = matchWidth ? normalizeDimKey(nxt.width) : normalizeGradeKey(nxt.grade);
      if (curVal !== keyVal) break;
      expanded.add(k);
    }
  }
  return [...expanded].sort((a, b) => a - b);
}

export function summarizeCasterStats(rows) {
  let heats = 0;
  let breaks = 0;
  let totalMt = 0;
  let blocks = 0;
  let inBlock = false;
  for (const r of rows || []) {
    if (r.kind === 'break') {
      breaks++;
      inBlock = false;
    } else {
      heats++;
      totalMt += cleanNum(r.tapWeight) || DEFAULT_TAP_WEIGHT;
      if (!inBlock) {
        blocks++;
        inBlock = true;
      }
    }
  }
  return { heats, breaks, totalMt, blocks };
}

export function diffRows(localRows, serverRows) {
  const max = Math.max(localRows.length, serverRows.length);
  let added = 0;
  let removed = 0;
  let changed = 0;
  const details = [];
  const labelOf = (r) => {
    if (!r) return '—';
    if (r.kind === 'break') return `[BREAK] ${r.breakLabel || 'BREAK'}`;
    return `${r.seq || ''} ${r.sec}×${r.width} ${r.grade}`.trim();
  };
  const sig = (r) => {
    if (!r) return '';
    if (r.kind === 'break') return `B|${r.breakLabel}|${r.colors?.B || ''}`;
    return `H|${r.priority}|${r.seq}|${r.sec}|${r.width}|${r.grade}|${r.tapWeight}|${r.route}|${r.orderType}|${r.bay}|${r.hydris}|${r.castStart}|${r.castEnd}|${COL_KEYS.map((k) => r.colors?.[k] || '').join(',')}`;
  };
  for (let i = 0; i < max; i++) {
    const l = localRows[i];
    const s = serverRows[i];
    if (l && !s) {
      added++;
      details.push({ row: i + 3, type: 'added', local: labelOf(l), server: '—' });
    } else if (!l && s) {
      removed++;
      details.push({ row: i + 3, type: 'removed', local: '—', server: labelOf(s) });
    } else if (sig(l) !== sig(s)) {
      changed++;
      details.push({ row: i + 3, type: 'changed', local: labelOf(l), server: labelOf(s) });
    }
  }
  return { added, removed, changed, total: added + removed + changed, details };
}

export function isUnderheatGroup(group, threshold = UNDERHEAT_GROUP_MT_THRESHOLD) {
  if (!group) return false;
  return cleanNum(group.balanceMt) < threshold;
}

export function diffNewBalanceHeatGroupKeys(previousKeys, currentGroups) {
  const prev = previousKeys instanceof Set
    ? previousKeys
    : new Set(Array.isArray(previousKeys) ? previousKeys : []);
  if (!prev.size) return new Set();
  const added = new Set();
  for (const g of currentGroups || []) {
    if (g?.key && !prev.has(g.key)) added.add(g.key);
  }
  return added;
}

export function rowsToCsv(rows, headers = DEFAULT_HEADERS) {
  const esc = (v) => {
    const s = String(v ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.map(esc).join(',')];
  for (const r of rows || []) {
    if (r.kind === 'break') {
      lines.push([r.priority || '', r.breakLabel || 'BREAK', '', '', '', '', '', '', '', '', '', ''].map(esc).join(','));
    } else {
      lines.push([
        r.priority, r.seq, r.sec, r.width, r.grade, r.tapWeight,
        r.route, r.orderType, r.bay, r.hydris, r.castStart, r.castEnd,
      ].map(esc).join(','));
    }
  }
  return lines.join('\r\n');
}

export class HistoryStack {
  constructor(limit = 60) {
    this.limit = limit;
    this.past = [];
    this.future = [];
  }
  push(snapshot) {
    this.past.push(cloneRows(snapshot));
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }
  undo(current) {
    if (!this.past.length) return null;
    this.future.push(cloneRows(current));
    return this.past.pop();
  }
  redo(current) {
    if (!this.future.length) return null;
    this.past.push(cloneRows(current));
    return this.future.pop();
  }
  clear() {
    this.past = [];
    this.future = [];
  }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
}
