// Pure, side-effect-free PPC metrics & formatting helpers shared by api/ai/chat.js
// and scripts/test-ai-metrics.mjs so business rules stay locked and regression-tested.

export const SLAB_SLOC_TAG = {
  PRI1: 'Plate Mill',
  SRLA: 'SMS',
  HLDS: 'Holding',
  RWIS: 'Reworking',
  NPLN: 'No Plan',
};

export const ZSTK_FG_SET = new Set(['FG', 'ZFST', 'NCOS']);

export const SOURCE_BLOB_MAP = {
  'EBTP / Orderbook': 'sheets/ebtp.csv',
  'ZSTK Plate Stock': 'sheets/zstk.json',
  'Slab Stock': 'sheets/slab-stock.json',
  'Balance Heat (SMS)': 'sheets/balance-heat.csv',
  'AutoBTR Workbook': 'sheets/autobtr.xlsx',
};

export const STALE_AFTER_HOURS = 12;

export const SIDING_NAMES = {
  ALGV: 'GCT Adani Virochannagar, Gujarat (West)',
  KAV: 'Kalamna, Nagpur, Maharashtra (West)',
  CCJS: 'Visakhapatnam (South)',
  RXL: 'Raxaul, Bihar (East)',
  RAXAUL: 'Raxaul, Bihar (East)',
  PICP: 'Paradip Export (Export)',
  KLMG: 'Kalamboli, Mumbai (West)',
  GIMB: 'Khari Road, Ahmedabad (West)',
  KKF: 'Kankaria, Ahmedabad (West)',
  KOKG: 'Korukkupet, Chennai (South)',
  SGWF: 'Whitefield, Bengaluru (South)',
  ICDW: 'Whitefield, Bengaluru (South)',
  ICDB: 'ICD Ballabgarh (North)',
  ICDD: 'Dadri, Delhi NCR (North)',
  ICDG: 'Juhi, Kanpur (North)',
  ICDK: 'Kanapura, Jaipur (North)',
  ICDP: 'Dapper, Chandigarh (North)',
  IAGR: 'Gateway ICD Piyala (North)',
  SNF: 'Sanathnagar, Hyderabad (South)',
  SUW: 'Sukhisewaniyan, Bhopal (North)',
  PNKD: 'Panki Dham, Kanpur (North)',
  KSV: 'Koshi Kalan, UP (North)',
  NK: 'Nashik, Maharashtra (West)',
  BH: 'Bharuch, Gujarat (West)',
  BNHT: 'Bannihati, Bellary (South)',
  CGPT: 'Mhow, Indore (West)',
  PIDN: 'Namli, Ratlam, MP (West)',
  SMGP: 'GCT Ponneri, TN (South)',
  TPGY: 'Tiruchirapalli, TN (South)',
  MLAR: 'Malanpur, MP (North)',
  MSTB: 'Bawal, Rewari (North)',
  PRI: 'Pathri, Uttarakhand (North)',
  STD: 'Satroad, Haryana (North)',
  JAB: 'Yamuna Bridge, Agra (North)',
  JKE: 'Jhukehi, MP (North)',
  KKU: 'Kanakpura, Jaipur (North)',
  KOTA: 'Kota, Rajasthan (North)',
  KRIR: 'Gandhidham, Gujarat (West)',
  NGTN: 'Nagothane, Maharashtra (West)',
  KBSN: 'Kasbe Sukene, Maharashtra (West)',
  DPE: 'Duvvada, AP (South)',
  DPMT: 'Hyderabad (South)',
  CJ: 'Kanchipuram, TN (South)',
  GGVT: 'Gangavathi, Karnataka (South)',
  IGCS: 'Irugur, Coimbatore (South)',
  KLMR: 'Kalamasseri, Kerala (South)',
  PLMD: 'Pilamedu, Coimbatore (South)',
  PLIN: 'Pocharam, Telangana (South)',
  RCG: 'Rachagunneri, AP (South)',
  NDM: 'Nidamanuru, AP (South)',
  MAD: 'Madanapalle, Karnataka (South)',
  MBL: 'Machilipatnam, AP (South)',
  MVN: 'Melvisharam, TN (South)',
  JBGD: 'Jabbalgudda, Karnataka (South)',
};

const RELEASED_SET = new Set(['captive', 'sbu released', 'fi released', 'fi released(2)']);

export function sidingLabel(mode) {
  const s = String(mode || '').trim().toUpperCase();
  if (!s) return '';
  const code = s.replace(/^RAKE[-_\s]+/, '').replace(/[^A-Z0-9]/g, '');
  return SIDING_NAMES[code] || '';
}

export function buildEbtpModeReport(headers, dataRows, fullQuery = '') {
  const iMode = findCol(headers, [/^mode$/i]);
  const iMode2 = findCol(headers, [/^mode_2$/i]);
  if (iMode === -1 && iMode2 === -1) return { text: '', tables: [] };
  const iSo = findCol(headers, [/^so\s*no\.?$/i]);
  const iItm = findCol(headers, [/^soitm$/i, /^so\s*item$/i]);
  const iUid = findCol(headers, [/^uid$/i]);
  const iCust = findCol(headers, [/sold\s*to\s*party\s*name/i, /customer/i]);
  const iCity = findCol(headers, [/ship\s*to\s*party\s*city/i]);
  const iGr = findCol(headers, [/^int\s*grade$/i, /^ext\s*grade$/i]);
  const iT = findCol(headers, [/^thick$/i]);
  const iW = findCol(headers, [/^width$/i]);
  const iL = findCol(headers, [/^length\s*plan$/i, /^length$/i]);
  const iOrd = findCol(headers, [/^order\s*qty_live$/i, /^order\s*qty$/i]);
  const iBal = findCol(headers, [/^bal\s*to\s*deliver$/i]);
  const iFg = findCol(headers, [/^fg\s*ur\s*stock$/i]);
  const iBtr = findCol(headers, [/^btr$/i]);
  const iBtc = findCol(headers, [/^btc$/i]);
  const iBtp = findCol(headers, [/^btp$/i]);
  const iRem = findCol(headers, [/^remarks$/i]);

  const byMode = new Map();
  const modeRows = new Map();
  for (let r = 0; r < dataRows.length; r++) {
    const row = dataRows[r];
    const mode = String((iMode !== -1 ? row[iMode] : '') ?? '').trim() || String((iMode2 !== -1 ? row[iMode2] : '') ?? '').trim();
    if (!mode) continue;
    const g = byMode.get(mode) || { mode, n: 0, rel: 0, ord: 0, bal: 0, fg: 0, btr: 0, btc: 0, btp: 0, custs: new Map(), cities: new Map() };
    const ord = iOrd !== -1 ? posNum(row[iOrd]) : 0;
    const bal = iBal !== -1 ? posNum(row[iBal]) : 0;
    const fg = iFg !== -1 ? posNum(row[iFg]) : 0;
    const btr = iBtr !== -1 ? posNum(row[iBtr]) : 0;
    const btc = iBtc !== -1 ? posNum(row[iBtc]) : 0;
    const btp = iBtp !== -1 ? posNum(row[iBtp]) : 0;
    const rem = iRem !== -1 ? String(row[iRem] ?? '').trim() : '';
    const isRel = RELEASED_SET.has(rem.toLowerCase());
    g.n++;
    if (isRel) g.rel++;
    g.ord += ord; g.bal += bal; g.fg += fg; g.btr += btr; g.btc += btc; g.btp += btp;
    const cust = iCust !== -1 ? String(row[iCust] ?? '').replace(/,+$/, '').trim() : '';
    const city = iCity !== -1 ? String(row[iCity] ?? '').trim() : '';
    if (cust) g.custs.set(cust, (g.custs.get(cust) || 0) + 1);
    if (city) g.cities.set(city, (g.cities.get(city) || 0) + 1);
    byMode.set(mode, g);
    let arr = modeRows.get(mode);
    if (!arr) { arr = []; modeRows.set(mode, arr); }
    arr.push({ row, ord, bal, fg, btr, btc, btp, rem, isRel, cust, city });
  }

  const allModes = [...byMode.values()].sort((a, b) => (b.bal - a.bal) || (b.n - a.n));
  const lines = [
    `#### EBTP \`MODE\` / \`MODE_2\` Assignments (ALL ${allModes.length} modes — ALWAYS check this even if absent from Plan UID Bot!)`,
    ...allModes.slice(0, 15).map((g) => {
      const sName = sidingLabel(g.mode);
      const topC = [...g.custs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => `${k}(${n})`).join(', ');
      return `- **${g.mode}**${sName ? ` — ${sName}` : ''}: ${g.n} rows (${g.rel} Released) | BalToDeliver=${g.bal.toFixed(1)} MT | FG_UR=${g.fg.toFixed(1)} MT | BTR=${g.btr.toFixed(1)} MT | Ord=${g.ord.toFixed(1)} MT${topC ? ` | Cust: ${topC}` : ''}`;
    }),
  ];

  // Detect specific mode/rake code mentioned in the user's question (e.g. "ALGV", "RAKE-ALGV", "KAV", "CCJS", "Raxaul")
  const qUp = String(fullQuery || '').toUpperCase();
  const matchedModes = allModes.filter((g) => {
    const mu = g.mode.toUpperCase();
    if (mu === 'ROAD' || mu === 'HOLD') return false;
    const bare = mu.replace(/^RAKE[-_\s]+/, '').replace(/^CT[-_\s]+/, '').replace(/\([^)]*\)/g, '').trim();
    if (qUp.includes(mu)) return true;
    if (bare.length >= 3 && new RegExp(`\\b${bare.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(qUp)) return true;
    return false;
  });

  const tables = [];
  const wantsFullList = /(full\s*list|all\s*orders?|all\s*lines?|so\s*(?:no|and|list|\&)|line\s*items?|status|customers?|which\s*orders?|show\s*(?:all|every)|list\b|export|details?|breakdown)/i.test(fullQuery);

  if (matchedModes.length) {
    for (const g of matchedModes.slice(0, 2)) {
      const sName = sidingLabel(g.mode);
      const list = modeRows.get(g.mode) || [];
      const custRoll = new Map();
      for (const x of list) {
        const ck = x.cust || '(blank)';
        const c = custRoll.get(ck) || { k: ck, n: 0, rel: 0, ord: 0, bal: 0, fg: 0, btr: 0 };
        c.n++; if (x.isRel) c.rel++;
        c.ord += x.ord; c.bal += x.bal; c.fg += x.fg; c.btr += x.btr;
        custRoll.set(ck, c);
      }
      const allCusts = [...custRoll.values()].sort((a, b) => (b.bal - a.bal) || (b.n - a.n));
      const allSorted = list.slice().sort((a, b) => (b.bal - a.bal) || (b.fg - a.fg) || (b.ord - a.ord));
      const topLines = allSorted.slice(0, 15);
      lines.push(
        `\n#### EXACT MATCHED ORDERS IN **${g.mode}**${sName ? ` (${sName})` : ''} — ${g.n} rows (${g.rel} Released / ${g.n - g.rel} Unreleased)`,
        `- Totals (MT): OrderQty=${g.ord.toFixed(2)} | BalToDeliver=${g.bal.toFixed(2)} | FG_UR=${g.fg.toFixed(2)} | BTR=${g.btr.toFixed(2)} | BTC=${g.btc.toFixed(2)} | BTP=${g.btp.toFixed(2)}`,
        `- Customer Breakdown (${custRoll.size} unique):\n` + allCusts.slice(0, 10).map((c) => `  • ${c.k}: ${c.n} rows (${c.rel} Rel) | BalToDeliver=${c.bal.toFixed(2)} MT | FG_UR=${c.fg.toFixed(2)} MT | BTR=${c.btr.toFixed(2)} MT | Ord=${c.ord.toFixed(2)} MT`).join('\n'),
        `- Top ${topLines.length} Order Lines (sorted by Bal To deliver desc):\n` + topLines.map((x) => {
          const r = x.row;
          const so = iSo !== -1 ? r[iSo] : '-';
          const itm = iItm !== -1 ? r[iItm] : '';
          const gr = iGr !== -1 ? r[iGr] : '-';
          const dim = [iT !== -1 ? r[iT] : '', iW !== -1 ? r[iW] : '', iL !== -1 ? r[iL] : ''].filter(Boolean).join('×');
          const uid = iUid !== -1 ? r[iUid] : '';
          return `  • SO ${so}${itm ? '/' + itm : ''}${uid ? ` (UID ${uid})` : ''}: ${x.cust || '-'} | ${x.city || '-'} | ${dim || '-'} ${gr} | BalDel=${x.bal.toFixed(2)} FG=${x.fg.toFixed(2)} BTR=${x.btr.toFixed(2)} | ${x.rem || '-'}`;
        }).join('\n'),
      );

      if (wantsFullList) {
        lines.push(`[FULL VERIFIED TABLES ATTACHED: The UI automatically renders ALL ${Math.min(400, allSorted.length)} real order rows AND the full ${allCusts.length}-customer table directly below your reply. Do NOT invent, fabricate, or manually type truncated SO/Item tables — just give a crisp 2–3 line executive summary + optional \`\`\`kpi card block!]`);
        tables.push({
          title: `${g.mode} — Customer Breakdown${sName ? ` (${sName})` : ''}`,
          subtitle: `${allCusts.length} customers · ${g.n} rows · ${g.rel} Released / ${g.n - g.rel} Unreleased`,
          columns: ['Customer', 'Lines', 'Released', 'Bal Del (MT)', 'FG UR (MT)', 'BTR (MT)', 'Order Qty (MT)'],
          rows: allCusts.map((c) => [
            c.k, c.n, c.rel,
            Number(c.bal.toFixed(2)), Number(c.fg.toFixed(2)), Number(c.btr.toFixed(2)), Number(c.ord.toFixed(2)),
          ]),
          exportName: `${g.mode}-customers`,
          pageSize: 15,
        });
        tables.push({
          title: `${g.mode} — Full Order & Line Item List`,
          subtitle: `${g.n} live EBTP rows · Bal To Deliver: ${g.bal.toFixed(2)} MT · FG UR: ${g.fg.toFixed(2)} MT · BTR: ${g.btr.toFixed(2)} MT`,
          columns: ['SO No', 'Item', 'Customer', 'City', 'Grade', 'Dims', 'Bal Del (MT)', 'FG UR (MT)', 'BTR (MT)', 'Status', 'OSR'],
          rows: allSorted.slice(0, 400).map((x) => {
            const r = x.row;
            const dim = [iT !== -1 ? r[iT] : '', iW !== -1 ? r[iW] : '', iL !== -1 ? r[iL] : ''].filter(Boolean).join('×');
            return [
              String(iSo !== -1 ? r[iSo] ?? '' : '').trim() || '-',
              String(iItm !== -1 ? r[iItm] ?? '' : '').trim() || '-',
              x.cust || '-',
              x.city || '-',
              String(iGr !== -1 ? r[iGr] ?? '' : '').trim() || '-',
              dim || '-',
              Number(x.bal.toFixed(2)),
              Number(x.fg.toFixed(2)),
              Number(x.btr.toFixed(2)),
              x.rem || '-',
              x.isRel ? 'Released' : 'Unreleased',
            ];
          }),
          exportName: `${g.mode}-full-orders`,
          statusCol: 10,
          pageSize: 25,
        });
      }
    }
  }

  return { text: lines.join('\n'), tables };
}

export function buildEbtpModeSummary(headers, dataRows, fullQuery = '') {
  return buildEbtpModeReport(headers, dataRows, fullQuery).text;
}

export function findCol(headers, patterns) {
  for (const p of patterns) {
    const idx = headers.findIndex((h) => p.test(h));
    if (idx !== -1) return idx;
  }
  return -1;
}

export function parseSheetDate(val) {
  const s = String(val ?? '').trim();
  if (!s) return 0;
  const serial = Number(s);
  if (Number.isFinite(serial) && serial > 40000 && serial < 60000) {
    return Math.round((serial - 25569) * 86400000);
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : 0;
}

export function isoDateOf(ms) {
  return ms > 0 ? new Date(ms).toISOString().slice(0, 10) : '-';
}

export function posNum(val) {
  const n = Number(String(val ?? '').replace(/,/g, '').trim());
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function wantsSlabRowPassThrough(q) {
  const s = String(q || '');
  if (!s || /\bshift\s*brief\b/i.test(s)) return false;
  return /\b(executable|mandatory|non[\s-]?mandatory|mulpic|repeater|runner|stranger|watchlist|oldest|newest|heaviest|thickest|widest|longest|customer|party|sold[\s-]?to|heat\s*id|grade|list\s+slabs?|show\s+slabs?|which\s+slabs?|find\s+slabs?|matching\s+slabs?)\b/i.test(s);
}

export function buildSlabStockSummary(headers, rawData, q = '') {
  const siWt = findCol(headers, [/slab\s*wt|total\s*qty/i]);
  const siLoc = findCol(headers, [/^slocation$/i]);
  const siRoll = findCol(headers, [/rollable\s*status/i]);
  const siRem = findCol(headers, [/^final\s*remarks$/i]);
  const siAge = findCol(headers, [/aging\s*days?/i]);
  const siBat = findCol(headers, [/^batch$/i]);
  const siGr = findCol(headers, [/so-x_int_grade|internal\s*grade|batch-p_ext_grade/i]);
  const siSo = findCol(headers, [/^so\s*no$/i]);
  const siHeat = findCol(headers, [/heat\s*id/i]);

  let totMt = 0;
  const byLoc = new Map(), byRoll = new Map(), byRem = new Map();
  const execRows = [];

  for (let r = 0; r < rawData.length; r++) {
    const row = rawData[r];
    const w = siWt !== -1 ? posNum(row[siWt]) : 0;
    totMt += w;
    const lk = siLoc !== -1 ? (String(row[siLoc] ?? '').trim().toUpperCase() || '(blank)') : '';
    if (lk) { const g = byLoc.get(lk) || { n: 0, w: 0 }; g.n++; g.w += w; byLoc.set(lk, g); }
    const rk = siRoll !== -1 ? (String(row[siRoll] ?? '').trim().toUpperCase() || '(blank)') : '';
    if (rk) { const g = byRoll.get(rk) || { n: 0, w: 0 }; g.n++; g.w += w; byRoll.set(rk, g); }
    const mk = siRem !== -1 ? (String(row[siRem] ?? '').trim() || '(blank)') : '';
    if (mk) { const g = byRem.get(mk) || { n: 0, w: 0 }; g.n++; g.w += w; byRem.set(mk, g); }
    if (rk === 'EXECUTABLE') {
      execRows.push({
        batch: siBat !== -1 ? String(row[siBat] ?? '').trim() : '-',
        so: siSo !== -1 ? String(row[siSo] ?? '').trim() : '-',
        heat: siHeat !== -1 ? String(row[siHeat] ?? '').trim() : '-',
        grade: siGr !== -1 ? String(row[siGr] ?? '').trim() : '-',
        sloc: lk || '-',
        mt: w,
        age: siAge !== -1 ? (Number(String(row[siAge] ?? '').replace(/,/g, '').trim()) || 0) : 0,
      });
    }
  }

  const fmtLoc = (m, lim = 8) => [...m.entries()].sort((a, b) => b[1].w - a[1].w).slice(0, lim)
    .map(([k, g]) => `${k}${SLAB_SLOC_TAG[k] ? ` (${SLAB_SLOC_TAG[k]})` : ''}: ${g.w.toFixed(1)} MT (${g.n})`).join(' | ');
  const fmt = (m, lim = 6) => [...m.entries()].sort((a, b) => b[1].w - a[1].w).slice(0, lim)
    .map(([k, g]) => `${k}: ${g.w.toFixed(1)} MT (${g.n})`).join(' | ');
  const pmMt = byLoc.get('PRI1')?.w || 0;
  const smsMt = byLoc.get('SRLA')?.w || 0;

  const lines = [
    `### Slab Stock (\`sheets/slab-stock.json\` — AUTHORITATIVE SLAB STOCK, ${rawData.length} rows; PRI1=Plate Mill, SRLA=SMS)`,
    `- **Total Slab Stock**: **${totMt.toFixed(2)} MT** (${rawData.length} rows) | **PRI1 (Plate Mill)**: ${pmMt.toFixed(1)} MT | **SRLA (SMS)**: ${smsMt.toFixed(1)} MT`,
    `- **By SLocation**: ${fmtLoc(byLoc, 8)}`,
    `- **By Rollable Status**: ${fmt(byRoll, 5)}`,
    `- **Top Final Remarks**: ${fmt(byRem, 6)}`,
  ];

  // Add oldest EXECUTABLE slabs on aging watchlist queries
  if (/(watchlist|oldest.*exec|exec.*wait|aging)/i.test(q) && execRows.length) {
    execRows.sort((a, b) => (b.age - a.age) || (b.mt - a.mt));
    lines.push(
      `- **Oldest EXECUTABLE Slabs Waiting to Roll** (${execRows.length} total):\n` +
      execRows.slice(0, 6).map((x, i) => `  ${i + 1}. \`${x.batch}\` (SO ${x.so}, Heat ${x.heat}): ${x.grade} | ${x.mt.toFixed(1)} MT | ${x.sloc}${SLAB_SLOC_TAG[x.sloc] ? ` (${SLAB_SLOC_TAG[x.sloc]})` : ''} | Age=${x.age}d`).join('\n'),
    );
  }

  return {
    text: lines.join('\n'),
    totals: { totalMt: totMt, rows: rawData.length, pri1Mt: pmMt, srlaMt: smsMt, executableCount: execRows.length },
  };
}

export function buildBalanceHeatDigest(label, headers, rawData) {
  const biSta = findCol(headers, [/casting\s*status/i]);
  if (biSta === -1) return null;
  const biCast = findCol(headers, [/balance\s*for\s*cast/i]);
  const biQty = findCol(headers, [/balance\s*qty/i]);
  const biPlt = findCol(headers, [/bal\s*plate\s*qty/i]);
  const biT = findCol(headers, [/^thickness$/i]);
  const biW = findCol(headers, [/^width$/i]);
  // Native PIVOT tab uses col 89 (`Grade Casting`); col 88 (`Casting Grade`) is often BLANK on OPEN rows!
  const biGrCols = [
    findCol(headers, [/^grade\s*casting$/i]),
    findCol(headers, [/^casting\s*grade$/i]),
    findCol(headers, [/slab\s*casting\s*grade/i]),
  ].filter((i) => i !== -1);
  const biRelDt = findCol(headers, [/casting\s*plan\s*rel\s*date/i]);
  // Balance Heat has duplicate Created On cols: col 8 is empty, col 74 has the real date!
  const biCrCols = headers.map((h, i) => (/^created\s*on$/i.test(h) ? i : -1)).filter((i) => i !== -1);

  let openN = 0, slabs = 0, slabMt = 0, pltMt = 0;
  const groups = new Map();
  for (let r = 0; r < rawData.length; r++) {
    const row = rawData[r];
    if (String(row[biSta] || '').trim().toUpperCase() !== 'OPEN') continue;
    openN++;
    const sc = biCast !== -1 ? posNum(row[biCast]) : 0;
    const sq = biQty !== -1 ? posNum(row[biQty]) : 0;
    const pq = biPlt !== -1 ? posNum(row[biPlt]) : 0;
    slabs += sc; slabMt += sq; pltMt += pq;
    const th = biT !== -1 ? String(row[biT] || '').trim() : '-';
    const wd = biW !== -1 ? String(row[biW] || '').trim() : '-';
    let gr = '';
    for (let k = 0; k < biGrCols.length; k++) {
      const gv = String(row[biGrCols[k]] || '').trim();
      if (gv) { gr = gv; break; }
    }
    if (!gr) gr = '-';
    const key = `${th}|${wd}|${gr}`;
    const g = groups.get(key) || { th, wd, gr, qty: 0, n: 0, minRel: 0, minCr: 0 };
    g.qty += sq; g.n++;
    const rd = biRelDt !== -1 ? parseSheetDate(row[biRelDt]) : 0;
    let cd = 0;
    for (let k = biCrCols.length - 1; k >= 0; k--) {
      const t = parseSheetDate(row[biCrCols[k]]);
      if (t) { cd = t; break; }
    }
    if (rd && (!g.minRel || rd < g.minRel)) g.minRel = rd;
    if (cd && (!g.minCr || cd < g.minCr)) g.minCr = cd;
    groups.set(key, g);
  }
  const list = [...groups.values()].map((g) => ({
    ...g,
    thNum: Number(String(g.th).replace(/,/g, '')) || 0,
    wdNum: Number(String(g.wd).replace(/,/g, '')) || 0,
    heats: Math.round(g.qty / 230),
    sortDt: g.minCr || g.minRel || 9e15,
  }));
  const totalHeats = list.reduce((a, x) => a + x.heats, 0);
  const oldest = list.slice().sort((a, b) => a.sortDt - b.sortDt).slice(0, 8);

  // Build exact PIVOT tab layout: Slab Thk (asc) × Slab Width (asc) × Casting Grade (asc)
  // with per-Slab-Thk subtotal rows + Grand Total row (SAP tab ONLY — ignore MES!)
  const pivotSorted = list.slice().sort((a, b) =>
    (a.thNum - b.thNum) || (a.wdNum - b.wdNum) || String(a.gr).localeCompare(String(b.gr)),
  );
  const byThk = new Map();
  for (const item of pivotSorted) {
    const tk = item.th || '-';
    if (!byThk.has(tk)) byThk.set(tk, []);
    byThk.get(tk).push(item);
  }
  const pivotRows = [];
  const rowKinds = [];
  const pivotMdLines = ['| Slab Thk | Slab Width | Casting Grade | Balance Qty (MT) | No of Heats | Created On |', '| --- | --- | --- | --- | --- | --- |'];
  for (const [tk, arr] of byThk.entries()) {
    let subQty = 0, subHeats = 0, subMinCr = 0;
    for (const x of arr) {
      const qRound = Math.round(x.qty);
      const wdFmt = x.wdNum > 0 ? x.wdNum.toLocaleString('en-US') : x.wd;
      const crIso = isoDateOf(x.minCr);
      subQty += x.qty;
      subHeats += x.heats;
      if (x.minCr && (!subMinCr || x.minCr < subMinCr)) subMinCr = x.minCr;
      pivotRows.push([x.th, wdFmt, x.gr, qRound, x.heats, crIso]);
      rowKinds.push('');
      pivotMdLines.push(`| ${x.th} | ${wdFmt} | ${x.gr} | ${qRound.toLocaleString('en-US')} | ${x.heats} | ${crIso} |`);
    }
    const subRound = Math.round(subQty);
    // Match Google Sheets PIVOT calculated field: ROUND(subtotal_balance_qty / 230, 0)
    const subHeatsPivot = Math.round(subQty / 230);
    pivotRows.push([`${tk} Total`, '', '', subRound, subHeatsPivot, isoDateOf(subMinCr)]);
    rowKinds.push('subtotal');
    pivotMdLines.push(`| **${tk} Total** | | | **${subRound.toLocaleString('en-US')}** | **${subHeatsPivot}** | ${isoDateOf(subMinCr)} |`);
  }
  const grandRound = Math.round(slabMt);
  const grandHeatsPivot = Math.round(slabMt / 230);
  pivotRows.push(['Grand Total', '', '', grandRound, grandHeatsPivot, '']);
  rowKinds.push('grand');
  pivotMdLines.push(`| **Grand Total** | | | **${grandRound.toLocaleString('en-US')}** | **${grandHeatsPivot}** | |`);

  const pivotTable = {
    title: 'Balance Heat — PIVOT View (SAP · OPEN Only)',
    subtitle: `${openN} OPEN rows · ${list.length} groups · ${grandRound.toLocaleString('en-US')} MT · ${grandHeatsPivot} heats (@ 230 MT/heat, MES ignored)`,
    columns: ['Slab Thk', 'Slab Width', 'Casting Grade', 'Balance Qty (MT)', 'No of Heats', 'Created On'],
    rows: pivotRows,
    rowKinds,
    noAutoTotal: true,
    exportName: 'balance-heat-pivot',
    pageSize: 100,
  };

  const text = [
    `### ${label} (SAP tab ONLY — ignore MES; EXACT ${rawData.length} rows — OPEN ONLY, exact PIVOT format: Slab Thk × Slab Width × Casting Grade vs Balance Qty, No of Heats = ROUND(Balance qty/230, 0))`,
    `- **OPEN rows**: ${openN} across ${list.length} heat groups | **Balance for cast**: ${slabs.toFixed(0)} slabs | **Balance qty**: ${slabMt.toFixed(2)} MT (**${totalHeats} heats** rounded per group / ${Math.round(slabMt / 230)} overall) | **Bal Plate QTY**: ${pltMt.toFixed(2)} MT`,
    `- **PIVOT Table (Slab Thk × Slab Width × Casting Grade)**:\n${pivotMdLines.join('\n')}`,
    `- **Oldest Open Heat Groups (sorted by Created On col 74)**:\n` + oldest.slice(0, 5).map((x, i) => `  ${i + 1}. ${x.th}×${x.wd} ${x.gr}: ${Math.round(x.qty)} MT (**${x.heats} heat${x.heats === 1 ? '' : 's'}**) | Created=${isoDateOf(x.minCr)}`).join('\n'),
    `[VERIFIED PIVOT TABLE ATTACHED: In section "4. Oldest Open Balance Heats" / Balance Heat summary, DO NOT invent or drop rows — keep the exact Slab Thk × Slab Width × Casting Grade vs Balance Qty (MT) & No of Heats format matching the attached PIVOT table!]`,
  ].join('\n');

  return { text, tables: [pivotTable], openN, totalGroups: list.length, slabMt, totalHeats, oldest, pivotRows };
}

export function computeZstkCards(headers, rawData) {
  const iLoc = findCol(headers, [/^slocation$/i, /^sloc$/i]);
  const iQty = findCol(headers, [/total\s*qty/i]);
  let fgN = 0, fgMt = 0, wipN = 0, wipMt = 0, dectN = 0, dectMt = 0, pri1N = 0, pri1Mt = 0;
  for (let r = 0; r < rawData.length; r++) {
    const row = rawData[r];
    const sl = iLoc !== -1 ? (String(row[iLoc] ?? '').trim().toUpperCase() || '(BLANK)') : '(BLANK)';
    const mt = iQty !== -1 ? posNum(row[iQty]) : 0;
    if (sl === 'PRI1') { pri1N++; pri1Mt += mt; }
    if (ZSTK_FG_SET.has(sl)) { fgN++; fgMt += mt; }
    else if (sl === 'DECT') { dectN++; dectMt += mt; }
    else { wipN++; wipMt += mt; }
  }
  return {
    fg: { count: fgN, mt: fgMt },
    wip: { count: wipN, mt: wipMt },
    dect: { count: dectN, mt: dectMt },
    motherPlate: { count: pri1N, mt: pri1Mt },
    total: { count: rawData.length, mt: fgMt + wipMt + dectMt },
  };
}

export function buildOrder360Flow(entityIds, s = {}) {
  const bh = s.bhOpenMt || 0;
  const bhRows = s.bhOpenRows || 0;
  const slabSrla = s.slabSrlaMt || 0;
  const slabPri1 = s.slabPri1Mt || 0;
  const slabOther = s.slabOtherMt || 0;
  const zMp = s.zstkMotherMt || 0;
  const zFg = s.zstkFgMt || 0;
  const zWip = s.zstkWipMt || 0;
  const zDect = s.zstkDectMt || 0;
  const eOrd = s.ebtpOrderMt || 0;
  const eDel = s.ebtpDelMt || 0;
  const eBtr = s.ebtpBtrMt || 0;
  const eBtc = s.ebtpBtcMt || 0;
  const eBtp = s.ebtpBtpMt || 0;
  const hasAny = bhRows > 0 || (slabSrla + slabPri1 + slabOther) > 0 || (zFg + zWip + zDect) > 0 || eOrd > 0;
  if (!hasAny) return '';
  return [
    `#### Order 360° Stage Flow (${entityIds.join(', ')})`,
    `- **SMS Balance Heat (OPEN)**: ${bhRows} row(s), ${bh.toFixed(2)} MT (~${Math.round(bh / 230)} heat${Math.round(bh / 230) === 1 ? '' : 's'})`,
    `  → **Slab Stock**: SRLA (SMS) ${slabSrla.toFixed(2)} MT | PRI1 (Plate Mill) ${slabPri1.toFixed(2)} MT${slabOther > 0 ? ` | Other ${slabOther.toFixed(2)} MT` : ''}`,
    `  → **ZSTK Plate Stock**: FG ${zFg.toFixed(2)} MT | WIP & Other ${zWip.toFixed(2)} MT (incl. MotherPlate PRI1: ${zMp.toFixed(2)} MT) | DECT ${zDect.toFixed(2)} MT`,
    `  → **EBTP Book**: Order ${eOrd.toFixed(2)} MT | Delivered ${eDel.toFixed(2)} MT | BTR ${eBtr.toFixed(2)} | BTC ${eBtc.toFixed(2)} | BTP ${eBtp.toFixed(2)}`,
  ].join('\n');
}

export function buildFreshnessMeta(sources, blobTimes = {}, nowMs = Date.now()) {
  if (!Array.isArray(sources) || !sources.length) return [];
  const fmt = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return sources.map((name) => {
    const key = SOURCE_BLOB_MAP[name];
    if (!key) return { name, updatedAt: null, istTime: '', ageHours: null, stale: false };
    const rawTs = blobTimes[key];
    const ms = typeof rawTs === 'number' ? rawTs : (rawTs ? Date.parse(rawTs) : 0);
    if (!ms || !Number.isFinite(ms)) return { name, updatedAt: null, istTime: '', ageHours: null, stale: false };
    const ageHours = Math.max(0, (nowMs - ms) / 3600000);
    return {
      name,
      updatedAt: new Date(ms).toISOString(),
      istTime: `${fmt.format(new Date(ms))} IST`,
      ageHours: Math.round(ageHours * 10) / 10,
      stale: ageHours >= STALE_AFTER_HOURS,
    };
  });
}
