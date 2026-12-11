// ZSTK_LIVE_TEMP has ~72 columns but the dashboards read only a handful.
// Fetch just those columns (matched by header name, so column moves are safe)
// and return a { values } grid with the same row layout as the sheet.
import { fetchWithSheetsAuth } from './_sheets-sa.js';

const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
export const ZSTK_SPREADSHEET_ID = '1KP7GV1jcbKFrXUH5_ZjraQM5231nhs7yrkJyuJ2Dq5I';
const SHEET = 'ZSTK_LIVE_TEMP';

// Union of headers read by PM-Yard, Plate Tagging Tool and Plate Tracker.
const NEEDED = [
  'Batch', 'Batch Storage Bin', 'Batch Layer', 'Storage Bin', 'Crane Area', 'SLAB ID',
  'SLocation', 'Total Qty', 'Unrestr.', 'Aging Days', 'Last GR Dt', 'Created On',
  'SO No', 'SO Item', 'CUSTOMER',
  'BATCH-P_EXT_GRADE', 'BATCH-V_INT_GRADE', 'SO-V_EXT_GRADE', 'Casting Grade',
  'BATCH-V_THICKNESS', 'BATCH-V_WIDTH', 'BATCH-V_LENGTH',
  'SO-V_THICKNESS', 'SO-V_WIDTH', 'SO-V_LENGTH',
  'SO-V_INSPECTION_BY', 'SO-X_UT_LEVEL', 'SO-V_EDGE',
  'SO-V_SUPPLYCONDITION', 'BATCH-V_SUPPLYCONDITION',
].map((h) => h.toLowerCase());

const norm = (h) => String(h ?? '').trim().toLowerCase();

function colLetter(i) {
  let s = '';
  for (i += 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
}

async function getJson(url) {
  const r = await fetchWithSheetsAuth(SCOPE, url, { cache: 'no-store' });
  if (!r.ok) throw Object.assign(new Error(`Upstream ${r.status}: ${await r.text().catch(() => '')}`), { hard: r.status < 500 && r.status !== 429 });
  return r.json();
}

async function withRetries(fn) {
  let err;
  for (let a = 0; a < 3; a++) {
    try { return await fn(); } catch (e) {
      err = e;
      if (e.hard) break;
      if (a < 2) await new Promise((r) => setTimeout(r, 500 * (a + 1)));
    }
  }
  throw err;
}

export async function fetchZstkValues() {
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${ZSTK_SPREADSHEET_ID}/values`;
  // 1) Header rows only (the real header may sit below a blank/title row).
  const head = await withRetries(() => getJson(
    `${base}/${encodeURIComponent(`${SHEET}!1:5`)}?valueRenderOption=UNFORMATTED_VALUE&fields=values`));
  const hdrRows = head.values || [];
  const hdr = hdrRows.find((r) => (r || []).some((h) => norm(h) === 'batch storage bin' || norm(h) === 'batch')) || [];
  const idx = [];
  hdr.forEach((h, i) => { if (NEEDED.includes(norm(h))) idx.push(i); });
  if (!idx.length) throw new Error('ZSTK header not found');

  // 2) Only those columns, as columns, then transpose back to rows.
  // Google serves one batchGet's ranges serially and caps reads at 60/min, so split the
  // columns across a few parallel batchGets: ~5 reads per sync, a fraction of the time.
  const GROUPS = 4;
  const groups = Array.from({ length: GROUPS }, (_, g) => idx.filter((_, k) => k % GROUPS === g)).filter((x) => x.length);
  const parts = await Promise.all(groups.map((g) => withRetries(async () => {
    const q = g.map((i) => `ranges=${encodeURIComponent(`${SHEET}!${colLetter(i)}:${colLetter(i)}`)}`).join('&');
    const d = await getJson(`${base}:batchGet?${q}&majorDimension=COLUMNS&valueRenderOption=UNFORMATTED_VALUE&fields=valueRanges.values`);
    return (d.valueRanges || []).map((v) => (v.values && v.values[0]) || []);
  })));
  // Restore original column order.
  const cols = [];
  groups.forEach((g, gi) => g.forEach((i, k) => { cols[idx.indexOf(i)] = parts[gi][k]; }));
  const n = Math.max(0, ...cols.map((c) => c.length));
  const values = [];
  for (let r = 0; r < n; r++) values.push(cols.map((c) => (c[r] === undefined ? '' : c[r])));
  // The sheet is briefly header-only while its source refreshes; treat that as a failure so the blob snapshot serves.
  if (values.length < 3) throw new Error('ZSTK sheet has no data rows (mid-refresh?)');
  return values;
}
