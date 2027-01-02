export const config = { runtime: 'edge' };

import { verifySession, readCookie } from './_session.js';
import { resolveAccess } from './_acl.js';
import { fetchWithSheetsAuth } from './_sheets-sa.js';
import { recordAudit, readAudit } from './_audit.js';
import { get, put } from './_blob.js';

const TIME_ANCHORS_KEY = 'casting-sequencer/time-anchors.json';
const localTimeAnchors = Object.create(null);

const GRADE_COMPAT_KEY = 'casting-sequencer/grade-compat.json';
const localGradeCompat = { accepted: Object.create(null), learnedEdges: Object.create(null), updatedAt: '' };

const LOCAL_AUDIT_MAX = 40;
const localAuditEvents = [];

function recordLocalCastingAudit(entry) {
  localAuditEvents.unshift({
    ts: Date.now(),
    actor: String(entry.actor || 'local').slice(0, 80),
    action: String(entry.action || 'casting-save').slice(0, 48),
    target: String(entry.target || '').slice(0, 80),
    detail: String(entry.detail || '').slice(0, 160),
  });
  if (localAuditEvents.length > LOCAL_AUDIT_MAX) localAuditEvents.length = LOCAL_AUDIT_MAX;
}

// Live two-way sync endpoint for the Slab Caster section (A:L ONLY) of
// "Copy of SMS GRADE PLAN". Columns M+ contain formulas and other casters,
// so this endpoint NEVER calls insertDimension/deleteDimension on rows and
// NEVER writes or unmerges past column L (index 11).
const SPREADSHEET_ID =
  process.env.SMS_GRADE_PLAN_SHEET_ID || '1NgXpXOfHGH1HNS_6MEs-NkmCWg4v4Fl44cBJinsDTGw';
const READ_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const WRITE_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const BASE_URL = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}`;
const COL_COUNT = 12; // A:L read strictly
const WRITE_COL_COUNT = 10; // A:J written strictly (K:L times are dashboard-only & never synced to Sheet)
const HEADER_ROWS = 2; // Row 1 = SLAB CASTER banner, Row 2 = column headers
const MAX_SCAN_ROWS = 180;
const MAX_SAVE_ROWS = 160;
const DEFAULT_COLORS = {
  A: '#ffffff',
  B: '#ffffff',
  C: '#ffffff',
  D: '#ffffff',
  E: '#ffffff',
  F: '#ffffff',
  G: '#ffffff',
  H: '#ffffff',
  I: '#ffffff',
  J: '#ffffff',
  K: '#ffffff',
  L: '#ffffff',
};
const COL_KEYS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function isLoopbackHost(host) {
  const clean = String(host || '').split(':')[0].trim().toLowerCase();
  return clean === 'localhost' || clean === '127.0.0.1' || clean === '[::1]' || clean === '::1';
}

function hasAclStoreConfigured() {
  return Boolean(
    process.env.BLOB_STORE_URL ||
    process.env.BLOB_STORE_TOKEN ||
    process.env.BLOB_READ_WRITE_TOKEN
  );
}

function isAllowedOrigin(req) {
  const origin = req.headers.get('origin');
  if (!origin) return false;
  try {
    const originUrl = new URL(origin);
    const reqHost = req.headers.get('host') || new URL(req.url).host;
    if (originUrl.host === reqHost) return true;
    // Local testing runs static page on localhost:3000/8080 calling local-auth on 127.0.0.1:3100.
    if (!hasAclStoreConfigured() && isLoopbackHost(originUrl.hostname) && isLoopbackHost(reqHost)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function authorize(req) {
  const session = await verifySession(readCookie(req, 'session'));
  if (!session) return { ok: false, response: json({ error: 'Sign in required' }, 401) };

  const reqHost = req.headers.get('host') || new URL(req.url).host;
  if (!hasAclStoreConfigured() && isLoopbackHost(reqHost)) {
    return { ok: true, session };
  }
  const { admin, user } = await resolveAccess(session.email);
  const allowed = admin || Boolean(
    user?.status === 'approved' &&
    (user.allPages || user.pages?.includes('Casting-Sequencer.html'))
  );
  if (!allowed) {
    return { ok: false, response: json({ error: 'Casting Sequencer access required' }, 403) };
  }
  return { ok: true, session };
}

function parseHexColor(colorObj) {
  if (!colorObj || typeof colorObj !== 'object') return '#ffffff';
  const r = Math.max(0, Math.min(255, Math.round((Number(colorObj.red) || 0) * 255)));
  const g = Math.max(0, Math.min(255, Math.round((Number(colorObj.green) || 0) * 255)));
  const b = Math.max(0, Math.min(255, Math.round((Number(colorObj.blue) || 0) * 255)));
  return '#' + [r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('');
}

function hexToRgbColor(hex) {
  const clean = String(hex || '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return { red: 1, green: 1, blue: 1 };
  return {
    red: parseInt(clean.slice(0, 2), 16) / 255,
    green: parseInt(clean.slice(2, 4), 16) / 255,
    blue: parseInt(clean.slice(4, 6), 16) / 255,
  };
}

function sanitizeHex(hex, fallback = '#ffffff') {
  const s = String(hex || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : fallback;
}

function contrastInkForBg(hex) {
  const { red, green, blue } = hexToRgbColor(hex);
  const lum = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  return lum < 0.42 ? { red: 1, green: 1, blue: 1 } : { red: 0, green: 0, blue: 0 };
}

function parseDateTabScore(title) {
  const m = String(title || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  let year = Number(m[3]);
  if (year < 100) year += 2000;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return year * 10000 + month * 100 + day;
}

function sheetTabSummary(meta) {
  const tabs = (meta.sheets || [])
    .filter((s) => !s.properties?.hidden)
    .map((s) => {
      const p = s.properties;
      const dateScore = parseDateTabScore(p.title);
      return {
        sheetId: p.sheetId,
        title: p.title,
        index: p.index,
        rowCount: p.gridProperties?.rowCount || 120,
        colCount: p.gridProperties?.columnCount || 12,
        isDateTab: dateScore !== null,
        dateScore: dateScore || 0,
      };
    });

  // Sort date tabs newest-first for convenient picking, keeping non-date tabs after.
  const dateTabs = tabs.filter((t) => t.isDateTab).sort((a, b) => b.dateScore - a.dateScore || b.index - a.index);
  const otherTabs = tabs.filter((t) => !t.isDateTab);
  const defaultTab = dateTabs[0] || tabs[tabs.length - 1] || null;
  return { tabs: [...dateTabs, ...otherTabs], defaultTab };
}

function quoteA1Title(title) {
  return `'${String(title).replace(/'/g, "''")}'`;
}

function timeSerialToHHMM(val) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  const frac = ((val % 1) + 1) % 1;
  const totalMin = Math.round(frac * 1440) % 1440;
  const hh = String(Math.floor(totalMin / 60)).padStart(2, '0');
  const mm = String(totalMin % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function hhmmToTimeSerial(str) {
  const m = String(str || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return (h * 60 + min) / 1440;
}

function cellText(cell) {
  if (!cell) return '';
  if (cell.formattedValue !== undefined && cell.formattedValue !== null) {
    return String(cell.formattedValue).trim();
  }
  const uv = cell.userEnteredValue;
  if (!uv) return '';
  if (uv.stringValue !== undefined) return String(uv.stringValue).trim();
  if (uv.numberValue !== undefined) return String(uv.numberValue);
  return '';
}

function normalizeRowForHash(r) {
  if (r.kind === 'break') {
    return ['BREAK', r.breakLabel || 'BREAK', sanitizeHex(r.colors?.B, '#00ff00'), r.priority || ''];
  }
  return [
    'HEAT',
    r.priority || '',
    r.seq || '',
    r.sec || '',
    r.width || '',
    r.grade || '',
    r.tapWeight || '',
    r.route || '',
    r.orderType || '',
    r.bay || '',
    r.hydris || '',
    ...COL_KEYS.slice(0, WRITE_COL_COUNT).map((k) => sanitizeHex(r.colors?.[k], '#ffffff')),
  ];
}

async function computeStateHash(rows) {
  const payload = JSON.stringify((rows || []).map(normalizeRowForHash));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 20);
}

function isBreakRow(vals, mergesOnRow) {
  const bText = (vals[1] || '').toUpperCase();
  if (/^BREAK\b/.test(bText)) return true;
  if (mergesOnRow && mergesOnRow.some((m) => m.startColumnIndex === 1 && m.endColumnIndex >= 8)) {
    if (bText.length > 0) return true;
  }
  return false;
}

// Cache tab metadata for 60s per isolate — Copy of SMS GRADE PLAN has 1,142 tabs,
// so skipping redundant metadata round-trips makes polling and switching snappy.
const META_CACHE_TTL_MS = 60000;
let metaCache = null; // { fetchedAt, meta }

async function fetchSpreadsheetMeta(scope, forceFresh = false) {
  if (!forceFresh && metaCache && Date.now() - metaCache.fetchedAt < META_CACHE_TTL_MS) {
    return metaCache.meta;
  }
  const metaUrl = `${BASE_URL}?fields=properties.title,sheets(properties(sheetId,title,index,hidden,gridProperties))`;
  const metaRes = await fetchWithSheetsAuth(scope, metaUrl, { cache: 'no-store' });
  if (!metaRes.ok) {
    throw new Error(`Sheets metadata failed (${metaRes.status}): ${(await metaRes.text().catch(() => '')).slice(0, 200)}`);
  }
  const meta = await metaRes.json();
  metaCache = { fetchedAt: Date.now(), meta };
  return meta;
}

async function fetchTabs(scope) {
  const meta = await fetchSpreadsheetMeta(scope);
  const { tabs, defaultTab } = sheetTabSummary(meta);
  return {
    spreadsheetTitle: meta.properties?.title || 'Copy of SMS GRADE PLAN',
    spreadsheetId: SPREADSHEET_ID,
    tabs,
    defaultTab,
  };
}

async function fetchTabState(scope, { tabTitle, gid }, forceFreshMeta = false) {
  const meta = await fetchSpreadsheetMeta(scope, forceFreshMeta);
  const allSheets = meta.sheets || [];
  let targetProp = null;
  if (gid !== undefined && gid !== null && gid !== '') {
    targetProp = allSheets.find((s) => String(s.properties.sheetId) === String(gid))?.properties || null;
  }
  if (!targetProp && tabTitle) {
    targetProp = allSheets.find((s) => s.properties.title === tabTitle)?.properties || null;
  }
  const { tabs, defaultTab } = sheetTabSummary(meta);
  if (!targetProp && defaultTab) {
    targetProp = allSheets.find((s) => s.properties.sheetId === defaultTab.sheetId)?.properties || null;
  }
  if (!targetProp) {
    throw new Error('Requested tab not found in Copy of SMS GRADE PLAN');
  }

  const scanRows = Math.min(MAX_SCAN_ROWS, Math.max(HEADER_ROWS + 1, targetProp.gridProperties?.rowCount || 120));
  const range = `${quoteA1Title(targetProp.title)}!A1:L${scanRows}`;
  const dataUrl =
    `${BASE_URL}?ranges=${encodeURIComponent(range)}` +
    `&fields=sheets(properties(sheetId,title,gridProperties),merges,data(rowData(values(formattedValue,userEnteredValue,effectiveFormat(backgroundColor,textFormat(bold))))))`;
  const res = await fetchWithSheetsAuth(scope, dataUrl, { cache: 'no-store' });
  if (!res.ok) {
    const errText = (await res.text().catch(() => '')).slice(0, 200);
    // Auto-bust 60s metadata cache and retry once when a tab was renamed/created externally.
    if (!forceFreshMeta && /unable to parse range/i.test(errText)) {
      metaCache = null;
      return fetchTabState(scope, { tabTitle, gid }, true);
    }
    throw new Error(`Sheets read failed (${res.status}): ${errText}`);
  }
  const payload = await res.json();
  const sheetObj = payload.sheets?.[0];
  const mergesAL = (sheetObj?.merges || []).filter(
    (m) => m.startColumnIndex < COL_COUNT && m.startRowIndex >= HEADER_ROWS
  );
  const rowData = sheetObj?.data?.[0]?.rowData || [];

  const bannerText = cellText(rowData[0]?.values?.[0]) || 'SLAB CASTER';
  const headers = [];
  for (let c = 0; c < COL_COUNT; c++) {
    headers.push(cellText(rowData[1]?.values?.[c]) || COL_KEYS[c]);
  }

  // Carry down merged CASTING PRIORITY values on column A so UI never loses context.
  const priorityByRow = new Map();
  for (const m of mergesAL) {
    if (m.startColumnIndex === 0 && m.endColumnIndex === 1 && m.endRowIndex - m.startRowIndex > 1) {
      const topCell = rowData[m.startRowIndex]?.values?.[0];
      const topText = cellText(topCell);
      if (topText) {
        for (let r = m.startRowIndex; r < m.endRowIndex; r++) {
          priorityByRow.set(r, topText);
        }
      }
    }
  }

  const parsedRows = [];
  let lastPopulatedIndex = HEADER_ROWS - 1;
  let lastMergeEndRow = HEADER_ROWS;
  for (const m of mergesAL) {
    if (m.endRowIndex > lastMergeEndRow) lastMergeEndRow = m.endRowIndex;
  }

  for (let r = HEADER_ROWS; r < rowData.length; r++) {
    const cells = rowData[r]?.values || [];
    const vals = COL_KEYS.map((_, c) => cellText(cells[c]));
    const colors = { ...DEFAULT_COLORS };
    for (let c = 0; c < COL_COUNT; c++) {
      colors[COL_KEYS[c]] = parseHexColor(cells[c]?.effectiveFormat?.backgroundColor);
    }
    const mergesOnRow = mergesAL.filter((m) => m.startRowIndex <= r && r < m.endRowIndex);
    const hasText = vals.some((v) => v !== '');
    const isBreak = isBreakRow(vals, mergesOnRow);
    if (!hasText && !isBreak) continue;

    lastPopulatedIndex = r;
    const rawStartNum = cells[10]?.userEnteredValue?.numberValue;
    const rawEndNum = cells[11]?.userEnteredValue?.numberValue;
    const castStart = typeof rawStartNum === 'number' ? (timeSerialToHHMM(rawStartNum) || vals[10]) : vals[10];
    const castEnd = typeof rawEndNum === 'number' ? (timeSerialToHHMM(rawEndNum) || vals[11]) : vals[11];

    if (isBreak) {
      parsedRows.push({
        id: `sh-${r + 1}`,
        sheetRow: r + 1,
        kind: 'break',
        priority: vals[0] || '',
        breakLabel: vals[1] || 'BREAK',
        seq: '',
        sec: '',
        width: '',
        grade: '',
        tapWeight: '',
        route: '',
        orderType: '',
        bay: '',
        hydris: '',
        castStart: '',
        castEnd: '',
        colors: { ...DEFAULT_COLORS, B: colors.B !== '#ffffff' ? colors.B : '#00ff00' },
      });
    } else {
      parsedRows.push({
        id: `sh-${r + 1}`,
        sheetRow: r + 1,
        kind: 'heat',
        priority: vals[0] || priorityByRow.get(r) || '',
        seq: vals[1] || '',
        sec: vals[2] || '',
        width: vals[3] || '',
        grade: vals[4] || '',
        tapWeight: vals[5] || '',
        route: vals[6] || '',
        orderType: vals[7] || '',
        bay: vals[8] || '',
        hydris: vals[9] || '',
        castStart,
        castEnd,
        colors,
      });
    }
  }

  const hash = await computeStateHash(parsedRows);
  return {
    spreadsheetTitle: meta.properties?.title || 'Copy of SMS GRADE PLAN',
    spreadsheetId: SPREADSHEET_ID,
    tab: {
      sheetId: targetProp.sheetId,
      title: targetProp.title,
      rowCount: targetProp.gridProperties?.rowCount || scanRows,
      colCount: targetProp.gridProperties?.columnCount || 12,
    },
    tabs,
    bannerText,
    headers,
    rows: parsedRows,
    lastPopulatedRow: lastPopulatedIndex + 1,
    lastMergedRow: lastMergeEndRow,
    hash,
    fetchedAt: new Date().toISOString(),
  };
}

function cleanRowInput(raw, idx) {
  const kind = raw?.kind === 'break' ? 'break' : 'heat';
  const colors = { ...DEFAULT_COLORS };
  if (raw?.colors && typeof raw.colors === 'object') {
    for (const k of COL_KEYS) {
      colors[k] = sanitizeHex(raw.colors[k], kind === 'break' && k === 'B' ? '#00ff00' : '#ffffff');
    }
  } else if (kind === 'break') {
    colors.B = '#00ff00';
  }
  const str = (v, max = 160) => String(v ?? '').trim().slice(0, max);
  if (kind === 'break') {
    return {
      id: str(raw?.id || `row-${idx}`, 80),
      kind: 'break',
      priority: str(raw?.priority, 120),
      breakLabel: str(raw?.breakLabel || 'BREAK', 140),
      seq: '', sec: '', width: '', grade: '', tapWeight: '', route: '', orderType: '', bay: '', hydris: '', castStart: '', castEnd: '',
      colors,
    };
  }
  return {
    id: str(raw?.id || `row-${idx}`, 80),
    kind: 'heat',
    priority: str(raw?.priority, 120),
    seq: str(raw?.seq, 32),
    sec: str(raw?.sec, 32),
    width: str(raw?.width, 32),
    grade: str(raw?.grade, 64),
    tapWeight: str(raw?.tapWeight, 32),
    route: str(raw?.route, 32),
    orderType: str(raw?.orderType, 64),
    bay: str(raw?.bay, 48),
    hydris: str(raw?.hydris, 240),
    castStart: str(raw?.castStart, 32),
    castEnd: str(raw?.castEnd, 32),
    colors,
  };
}

const THIN_BORDER = { style: 'SOLID', color: { red: 0, green: 0, blue: 0 } };
const ALL_THIN_BORDERS = { top: THIN_BORDER, bottom: THIN_BORDER, left: THIN_BORDER, right: THIN_BORDER };
const NO_BORDER = { style: 'NONE' };
const NO_BORDERS = { top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER };

function makeTextCell(val, bgHex, opts = {}) {
  const s = String(val ?? '');
  const numeric = opts.asNumber ? Number(s.replace(/,/g, '')) : NaN;
  const userEnteredValue =
    opts.timeSerial !== null && opts.timeSerial !== undefined
      ? { numberValue: opts.timeSerial }
      : opts.asNumber && s !== '' && Number.isFinite(numeric)
        ? { numberValue: numeric }
        : { stringValue: s };

  const format = {
    backgroundColor: hexToRgbColor(bgHex),
    horizontalAlignment: opts.align || 'CENTER',
    verticalAlignment: 'MIDDLE',
    wrapStrategy: opts.wrap ? 'WRAP' : 'OVERFLOW_CELL',
    textFormat: {
      bold: Boolean(opts.bold),
      fontFamily: 'Calibri',
      fontSize: 10,
      foregroundColor: contrastInkForBg(bgHex),
    },
    borders: opts.borders || ALL_THIN_BORDERS,
  };
  if (opts.timeSerial !== null && opts.timeSerial !== undefined) {
    format.numberFormat = { type: 'TIME', pattern: 'HH:mm' };
  }
  return { userEnteredValue, userEnteredFormat: format };
}

function makeEmptyClearedCell() {
  return {
    userEnteredValue: { stringValue: '' },
    userEnteredFormat: {
      backgroundColor: { red: 1, green: 1, blue: 1 },
      borders: NO_BORDERS,
      textFormat: { bold: false, foregroundColor: { red: 0, green: 0, blue: 0 } },
    },
  };
}

function buildSaveBatchRequests(sheetId, rows, clearEndRow) {
  const totalGridRows = Math.max(clearEndRow, HEADER_ROWS + rows.length) - HEADER_ROWS;
  const requests = [];

  // 1. Unmerge ONLY inside A3:J<clearEndRow> — columns K:L (dashboard-only times) and M+ stay untouched.
  requests.push({
    unmergeCells: {
      range: {
        sheetId,
        startRowIndex: HEADER_ROWS,
        endRowIndex: HEADER_ROWS + totalGridRows,
        startColumnIndex: 0,
        endColumnIndex: WRITE_COL_COUNT,
      },
    },
  });

  // 2. Write cell values & formatting strictly inside A3:J<endRow> (K:L times stay untouched in Sheet).
  const gridRows = [];
  for (let i = 0; i < totalGridRows; i++) {
    const r = rows[i];
    if (!r) {
      gridRows.push({ values: Array.from({ length: WRITE_COL_COUNT }, () => makeEmptyClearedCell()) });
      continue;
    }
    if (r.kind === 'break') {
      const brkBg = sanitizeHex(r.colors?.B, '#00ff00');
      const cells = [
        makeTextCell(r.priority || '', '#ffffff', { bold: true, wrap: true }),
        makeTextCell(r.breakLabel || 'BREAK', brkBg, { bold: true, align: 'CENTER' }),
      ];
      for (let c = 2; c < 9; c++) {
        cells.push(makeTextCell('', brkBg, { bold: true }));
      }
      for (let c = 9; c < WRITE_COL_COUNT; c++) {
        cells.push(makeTextCell('', '#ffffff'));
      }
      gridRows.push({ values: cells });
    } else {
      gridRows.push({
        values: [
          makeTextCell(r.priority, r.colors.A, { bold: true, wrap: true }),
          makeTextCell(r.seq, r.colors.B, { bold: r.colors.B !== '#ffffff' }),
          makeTextCell(r.sec, r.colors.C, { bold: true, asNumber: true }),
          makeTextCell(r.width, r.colors.D, { bold: true, asNumber: true }),
          makeTextCell(r.grade, r.colors.E, { bold: false }),
          makeTextCell(r.tapWeight, r.colors.F, { bold: false, asNumber: true }),
          makeTextCell(r.route, r.colors.G, { bold: false }),
          makeTextCell(r.orderType, r.colors.H, { bold: false }),
          makeTextCell(r.bay, r.colors.I, { bold: false }),
          makeTextCell(r.hydris, r.colors.J, { align: 'LEFT', wrap: true }),
        ],
      });
    }
  }

  if (totalGridRows > 0) {
    requests.push({
      updateCells: {
        range: {
          sheetId,
          startRowIndex: HEADER_ROWS,
          endRowIndex: HEADER_ROWS + totalGridRows,
          startColumnIndex: 0,
          endColumnIndex: WRITE_COL_COUNT,
        },
        rows: gridRows,
        fields: 'userEnteredValue,userEnteredFormat(backgroundColor,horizontalAlignment,verticalAlignment,wrapStrategy,textFormat,borders,numberFormat)',
      },
    });
  }

  // 3. Re-merge B:I on BREAK rows.
  rows.forEach((r, i) => {
    if (r.kind === 'break') {
      requests.push({
        mergeCells: {
          range: {
            sheetId,
            startRowIndex: HEADER_ROWS + i,
            endRowIndex: HEADER_ROWS + i + 1,
            startColumnIndex: 1,
            endColumnIndex: 9,
          },
          mergeType: 'MERGE_ALL',
        },
      });
    }
  });

  // 4. Merge contiguous identical non-empty CASTING PRIORITY cells within heat blocks (never across BREAK).
  let runStart = -1;
  let runVal = '';
  const flushRun = (endExclusive) => {
    if (runStart !== -1 && runVal && endExclusive - runStart > 1) {
      requests.push({
        mergeCells: {
          range: {
            sheetId,
            startRowIndex: HEADER_ROWS + runStart,
            endRowIndex: HEADER_ROWS + endExclusive,
            startColumnIndex: 0,
            endColumnIndex: 1,
          },
          mergeType: 'MERGE_ALL',
        },
      });
    }
    runStart = -1;
    runVal = '';
  };
  rows.forEach((r, i) => {
    if (r.kind !== 'heat' || !r.priority) {
      flushRun(i);
      return;
    }
    if (r.priority === runVal) return;
    flushRun(i);
    runStart = i;
    runVal = r.priority;
  });
  flushRun(rows.length);

  return requests;
}

async function handleSave(body, actor = 'local') {
  const tabTitle = String(body.tab || '').trim();
  const gid = body.gid;
  const baseHash = String(body.baseHash || '').trim();
  const force = Boolean(body.force);
  if (!Array.isArray(body.rows) || body.rows.length > MAX_SAVE_ROWS) {
    return json({ error: `rows must be an array of 0-${MAX_SAVE_ROWS} items` }, 400);
  }
  const cleanRows = body.rows.map(cleanRowInput);

  // Read fresh to check external edits and find clearing boundary.
  const current = await fetchTabState(WRITE_SCOPE, { tabTitle, gid });
  if (!force && baseHash && current.hash !== baseHash) {
    return json({
      error: 'conflict',
      message: 'Google Sheet changed externally since your last sync.',
      serverState: current,
    }, 409);
  }

  const clearEndRow = Math.min(
    current.tab.rowCount,
    Math.max(HEADER_ROWS + cleanRows.length, current.lastPopulatedRow, current.lastMergedRow, HEADER_ROWS + 1)
  );
  // Ensure sheet has enough rows if planner added more heats than current rowCount.
  const neededRows = HEADER_ROWS + cleanRows.length + 5;
  const requests = [];
  if (neededRows > current.tab.rowCount) {
    requests.push({
      appendDimension: {
        sheetId: current.tab.sheetId,
        dimension: 'ROWS',
        length: neededRows - current.tab.rowCount,
      },
    });
  }
  requests.push(...buildSaveBatchRequests(current.tab.sheetId, cleanRows, clearEndRow));

  const res = await fetchWithSheetsAuth(WRITE_SCOPE, `${BASE_URL}:batchUpdate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests }),
  });
  if (!res.ok) {
    const errText = (await res.text().catch(() => '')).slice(0, 300);
    return json({ error: `Sheets write failed (${res.status}): ${errText}` }, 502);
  }

  const newHash = await computeStateHash(cleanRows);
  const heatCnt = cleanRows.filter((r) => r.kind === 'heat').length;
  const brkCnt = cleanRows.filter((r) => r.kind === 'break').length;
  const auditEntry = {
    actor,
    action: 'casting-save',
    target: current.tab.title,
    detail: `${cleanRows.length} rows (${heatCnt}h, ${brkCnt}b)${body?.force ? ' [overwrite]' : ''}`,
  };
  recordLocalCastingAudit(auditEntry);
  await recordAudit(auditEntry);
  return json({
    ok: true,
    tab: current.tab,
    hash: newHash,
    rowCount: cleanRows.length,
    savedAt: new Date().toISOString(),
  });
}

async function handleCreateTab(body, actor = 'local') {
  const title = String(body.title || '').trim();
  const sourceTab = String(body.sourceTab || '').trim();
  const copyRows = Boolean(body.copyRows);
  // Google Sheets allows "/" in tab names (e.g., "01/01/2027"), unlike Excel.
  if (!title || title.length > 40 || /[:\\?*[\]]/.test(title)) {
    return json({ error: 'Invalid tab title (avoid : \\ ? * [ ])' }, 400);
  }

  const metaRes = await fetchWithSheetsAuth(
    WRITE_SCOPE,
    `${BASE_URL}?fields=sheets(properties(sheetId,title,index,hidden,gridProperties))`,
    { cache: 'no-store' }
  );
  if (!metaRes.ok) return json({ error: `Sheets metadata failed (${metaRes.status})` }, 502);
  const meta = await metaRes.json();
  const allSheets = meta.sheets || [];
  if (allSheets.some((s) => s.properties.title.trim().toLowerCase() === title.toLowerCase())) {
    return json({ error: `Tab "${title}" already exists.` }, 409);
  }
  const { defaultTab } = sheetTabSummary(meta);
  const source =
    (sourceTab && allSheets.find((s) => s.properties.title === sourceTab)?.properties) ||
    (defaultTab && allSheets.find((s) => s.properties.sheetId === defaultTab.sheetId)?.properties);
  if (!source) return json({ error: 'Source template tab not found' }, 400);

  const dupRes = await fetchWithSheetsAuth(WRITE_SCOPE, `${BASE_URL}:batchUpdate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      requests: [{
        duplicateSheet: {
          sourceSheetId: source.sheetId,
          insertSheetIndex: allSheets.length,
          newSheetName: title,
        },
      }],
    }),
  });
  if (!dupRes.ok) {
    return json({ error: `Tab creation failed (${dupRes.status}): ${(await dupRes.text().catch(() => '')).slice(0, 250)}` }, 502);
  }
  const dupJson = await dupRes.json();
  const newProps = dupJson.replies?.[0]?.duplicateSheet?.properties;
  if (!newProps) return json({ error: 'Unexpected duplicateSheet response' }, 502);
  metaCache = null;

  if (!copyRows) {
    const clearEnd = Math.min(MAX_SCAN_ROWS, newProps.gridProperties?.rowCount || 120);
    const clearReqs = buildSaveBatchRequests(newProps.sheetId, [], clearEnd);
    const clrRes = await fetchWithSheetsAuth(WRITE_SCOPE, `${BASE_URL}:batchUpdate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: clearReqs }),
    });
    if (!clrRes.ok) {
      return json({ error: `Created "${title}", but clearing Slab Caster A:L failed (${clrRes.status})` }, 502);
    }
  }

  const state = await fetchTabState(READ_SCOPE, { gid: newProps.sheetId });
  const auditEntry = {
    actor,
    action: 'casting-create-tab',
    target: title,
    detail: copyRows ? `Copied all rows from ${source.title}` : `Blank template from ${source.title}`,
  };
  recordLocalCastingAudit(auditEntry);
  await recordAudit(auditEntry);
  return json({ ok: true, ...state });
}

function sanitizeAnchorsMap(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    const idx = Number(k);
    if (!Number.isInteger(idx) || idx < 0 || idx > 500) continue;
    const time = String(v?.time || '').trim();
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) continue;
    out[idx] = {
      time,
      source: v?.source === 'vd' ? 'vd' : 'manual',
      sig: String(v?.sig || '').slice(0, 120),
    };
  }
  return out;
}

async function readAllServerAnchors() {
  let store = {};
  if (hasAclStoreConfigured()) {
    try {
      const res = await get(TIME_ANCHORS_KEY, { fresh: true });
      if (res) {
        const j = JSON.parse(await new Response(res.body).text());
        if (j?.tabs && typeof j.tabs === 'object') store = j.tabs;
      }
    } catch { /* fresh store */ }
  }
  return { ...store, ...localTimeAnchors };
}

async function handleGetAnchors(tabTitle) {
  const tab = String(tabTitle || '').trim();
  const all = await readAllServerAnchors();
  const anchors = tab ? (all[tab] || {}) : {};
  return json({
    ok: true,
    tab,
    anchors,
    serverBacked: hasAclStoreConfigured(),
  });
}

async function handleSaveAnchors(body, actor = 'local') {
  const tab = String(body?.tab || '').trim().slice(0, 120);
  if (!tab) return json({ error: 'Tab title required' }, 400);
  const clean = sanitizeAnchorsMap(body?.anchors);
  localTimeAnchors[tab] = clean;

  let serverBacked = false;
  if (hasAclStoreConfigured()) {
    let tabs = {};
    try {
      const res = await get(TIME_ANCHORS_KEY, { fresh: true });
      if (res) {
        const j = JSON.parse(await new Response(res.body).text());
        if (j?.tabs && typeof j.tabs === 'object') tabs = j.tabs;
      }
    } catch { /* fresh store */ }
    if (Object.keys(clean).length) tabs[tab] = clean;
    else delete tabs[tab];
    await put(
      TIME_ANCHORS_KEY,
      JSON.stringify({ v: 1, updatedAt: new Date().toISOString(), updatedBy: actor, tabs }),
      { contentType: 'application/json' }
    );
    serverBacked = true;
  }

  return json({
    ok: true,
    tab,
    count: Object.keys(clean).length,
    anchors: clean,
    savedAt: new Date().toISOString(),
    serverBacked,
  });
}

function normCompatGrade(g) {
  return String(g || '').trim().toUpperCase().replace(/\s+/g, '').replace(/-(VD|RH|LF)$/, '');
}

function normCompatPair(p) {
  const from = normCompatGrade(p?.from);
  const to = normCompatGrade(p?.to);
  if (!from || !to || from === to || from.length > 32 || to.length > 32) return null;
  if (!/^[A-Z0-9._-]+$/.test(from) || !/^[A-Z0-9._-]+$/.test(to)) return null;
  const [x, y] = from < to ? [from, to] : [to, from];
  return { from: x, to: y, key: `${x}<>${y}` };
}

async function readServerGradeCompat() {
  let remote = { accepted: {}, learnedEdges: {}, updatedAt: '' };
  if (hasAclStoreConfigured()) {
    try {
      const res = await get(GRADE_COMPAT_KEY, { fresh: true });
      if (res) {
        const j = JSON.parse(await new Response(res.body).text());
        if (j && typeof j === 'object') {
          remote = {
            accepted: j.accepted && typeof j.accepted === 'object' ? j.accepted : {},
            learnedEdges: j.learnedEdges && typeof j.learnedEdges === 'object' ? j.learnedEdges : {},
            updatedAt: String(j.updatedAt || ''),
          };
        }
      }
    } catch { /* fresh store */ }
  }
  return {
    accepted: { ...remote.accepted, ...localGradeCompat.accepted },
    learnedEdges: { ...remote.learnedEdges, ...localGradeCompat.learnedEdges },
    updatedAt: localGradeCompat.updatedAt || remote.updatedAt || '',
  };
}

async function writeServerGradeCompat(store, actor = 'local') {
  const updatedAt = new Date().toISOString();
  localGradeCompat.accepted = { ...store.accepted };
  localGradeCompat.learnedEdges = { ...store.learnedEdges };
  localGradeCompat.updatedAt = updatedAt;

  let serverBacked = false;
  if (hasAclStoreConfigured()) {
    await put(
      GRADE_COMPAT_KEY,
      JSON.stringify({ v: 1, updatedAt, updatedBy: actor, accepted: store.accepted, learnedEdges: store.learnedEdges }),
      { contentType: 'application/json' }
    );
    serverBacked = true;
  }
  return { updatedAt, serverBacked };
}

async function handleGetCompat() {
  const data = await readServerGradeCompat();
  return json({
    ok: true,
    accepted: data.accepted,
    learnedEdges: data.learnedEdges,
    updatedAt: data.updatedAt,
    serverBacked: hasAclStoreConfigured(),
  });
}

async function handleSaveCompat(body, actor = 'local') {
  const cur = await readServerGradeCompat();
  const today = new Date().toISOString().slice(0, 10);
  let acceptedAdded = 0;
  let learnedAdded = 0;
  const acceptedList = Array.isArray(body?.accept) ? body.accept.slice(0, 40) : [];
  for (const item of acceptedList) {
    const pair = normCompatPair(item);
    if (!pair) continue;
    cur.accepted[pair.key] = { at: new Date().toISOString(), by: String(actor).slice(0, 80) };
    acceptedAdded++;
  }
  const learnList = Array.isArray(body?.learn) ? body.learn.slice(0, 120) : [];
  for (const item of learnList) {
    const pair = normCompatPair(item);
    if (!pair) continue;
    const prev = cur.learnedEdges[pair.key];
    if (Array.isArray(prev)) {
      cur.learnedEdges[pair.key] = [Math.max(1, Number(prev[0]) || 1), today];
    } else {
      cur.learnedEdges[pair.key] = [1, today];
      learnedAdded++;
    }
  }
  const { updatedAt, serverBacked } = await writeServerGradeCompat(cur, actor);
  if (acceptedAdded > 0) {
    const label = acceptedList.map((x) => `${normCompatGrade(x?.from)}->${normCompatGrade(x?.to)}`).filter(Boolean).slice(0, 3).join(', ');
    recordLocalCastingAudit({ actor, action: 'casting-compat-accept', target: label, detail: `Accepted ${acceptedAdded} pair(s)` });
    try { await recordAudit({ actor, action: 'casting-compat-accept', target: label, detail: `Accepted ${acceptedAdded} pair(s)` }); } catch { /* ignore */ }
  }
  return json({
    ok: true,
    acceptedAdded,
    learnedAdded,
    accepted: cur.accepted,
    learnedEdges: cur.learnedEdges,
    updatedAt,
    serverBacked,
  });
}

async function handleRemoveCompat(body, actor = 'local') {
  const pair = normCompatPair(body);
  if (!pair) return json({ error: 'Valid from/to grades required' }, 400);
  const cur = await readServerGradeCompat();
  delete cur.accepted[pair.key];
  const { updatedAt, serverBacked } = await writeServerGradeCompat(cur, actor);
  return json({
    ok: true,
    removed: pair.key,
    accepted: cur.accepted,
    learnedEdges: cur.learnedEdges,
    updatedAt,
    serverBacked,
  });
}

async function handleReadAudit() {
  const remote = (await readAudit(80)).filter((e) => String(e?.action || '').startsWith('casting-'));
  const seen = new Set();
  const merged = [];
  for (const e of [...localAuditEvents, ...remote]) {
    const k = `${e.ts}|${e.actor}|${e.action}|${e.target}|${e.detail}`;
    if (seen.has(k)) continue;
    seen.add(k);
    merged.push(e);
  }
  merged.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  return json({ ok: true, events: merged.slice(0, 40) });
}

export default async function handler(req) {
  try {
    const auth = await authorize(req);
    if (!auth.ok) return auth.response;
    const actor = auth.session?.email || 'local';

    const url = new URL(req.url);
    if (req.method === 'GET') {
      const action = url.searchParams.get('action') || 'read';
      if (action === 'tabs') {
        return json(await fetchTabs(READ_SCOPE));
      }
      if (action === 'audit') {
        return await handleReadAudit();
      }
      if (action === 'anchors') {
        return await handleGetAnchors(url.searchParams.get('tab') || '');
      }
      if (action === 'compat') {
        return await handleGetCompat();
      }
      const tabTitle = url.searchParams.get('tab') || '';
      const gid = url.searchParams.get('gid') || '';
      return json(await fetchTabState(READ_SCOPE, { tabTitle, gid }));
    }

    if (req.method === 'POST') {
      if (!isAllowedOrigin(req)) {
        return json({ error: 'Same-origin request required' }, 403);
      }
      const body = await req.json();
      if (body?.action === 'saveAnchors') {
        return await handleSaveAnchors(body, actor);
      }
      if (body?.action === 'saveCompat') {
        return await handleSaveCompat(body, actor);
      }
      if (body?.action === 'removeCompat') {
        return await handleRemoveCompat(body, actor);
      }
      if (body?.action === 'createTab') {
        return await handleCreateTab(body, actor);
      }
      if (body?.action === 'save' || Array.isArray(body?.rows)) {
        return await handleSave(body, actor);
      }
      return json({ error: 'Unknown action' }, 400);
    }

    return json({ error: 'GET or POST required' }, 405);
  } catch (err) {
    console.error('sms-grade-plan error:', err);
    return json({ error: String(err?.message || err) }, 500);
  }
}
