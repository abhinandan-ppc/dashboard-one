import {
  DEFAULT_HEADERS,
  GRADE_PALETTE,
  BREAK_SWATCHES,
  SEQ_SWATCHES,
  WIDTH_SWATCHES,
  GI_SWATCHES,
  BALANCE_HEAT_MT_PER_HEAT,
  UNDERHEAT_GROUP_MT_THRESHOLD,
  isUnderheatGroup,
  diffNewBalanceHeatGroupKeys,
  parseBalanceHeatCsv,
  recalculateSequence,
  DEFAULT_CAST_START,
  SECTION_BREAK_COLOR,
  DAY_ROLLOVER_ROWS,
  formatSectionBreakLabel,
  isSectionChangeBreak,
  parseHHMM,
  formatHHMM,
  roundToNearest15Min,
  formatDurationLabel,
  computeDayCutoffIndex,
  detectVdGreenTransitions,
  computeScheduledCounts,
  computeUncastedScheduledCounts,
  computeScheduledDetails,
  HEAT_STAGE_LABELS,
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
  computeWidthBreakdown,
  computeBlockStats,
  detectSequenceAlerts,
  computeAlertRanges,
  applySequenceFix,
  checkBalanceHeatMatch,
  normalizeBaseGrade,
  checkGradeCompatibility,
  detectGradeCompatAlerts,
  learnGradeTransitionsFromRows,
  parseExcelHeatPaste,
  inferRouteFromGrade,
  pickGradeColor,
  autoColorSequenceChanges,
  isHtcBlueOrderType,
  isYellowGoodsOrderType,
  orderTypeColorFor,
  STATIC_ORDER_TYPE_GROUPS,
  extractLiveRakes,
  assignTentativeHeats,
  parseCsv,
  moveRowIndices,
  applyBulkPatchToIndices,
  expandColorTargetIndices,
  widthColorFor,
  rowFromBalanceHeat,
  createBreakRow,
  suggestNextDateTitle,
  summarizeCasterStats,
  diffRows,
  cloneRows,
  defaultColors,
  HistoryStack,
  cleanNum,
} from './casting-sequencer-core.mjs';

const POLL_INTERVAL_MS = 12000;
const SAVE_DEBOUNCE_MS = 1400;
const DRAFT_PREFIX = 'cs-draft-v1:';
const TIME_ANCHORS_PREFIX = 'cs-time-anchors-v1:';
const CASTER_COL_WIDTHS_KEY = 'cs-caster-col-widths-v1';
const BH_CACHE_KEY = 'cs-bh-csv-cache-v1';

const DEFAULT_CASTER_COL_WIDTHS = {
  act: 136, A: 108, B: 44, C: 42, D: 50, E: 112,
  F: 50, G: 46, H: 94, I: 78, J: 156, K: 54, L: 52,
};
const MIN_CASTER_COL_WIDTHS = {
  act: 132, A: 64, B: 38, C: 36, D: 40, E: 72,
  F: 40, G: 38, H: 60, I: 60, J: 80, K: 46, L: 44,
};
const BH_NEW_KEYS_STORAGE = 'cs-bh-new-keys-v1';
const BH_BASELINE_KEYS_STORAGE = 'cs-bh-baseline-keys-v1';
const AUTOSAVE_KEY = 'cs-autosave-v1';
const SPLIT_RATIO_KEY = 'cs-split-ratio-v1';

const COLS = [
  { key: 'A', field: 'priority', label: 'CASTING PRIORITY', align: 'center', bold: true },
  { key: 'B', field: 'seq', label: 'SEQ', align: 'center' },
  { key: 'C', field: 'sec', label: 'SEC', align: 'center', bold: true },
  { key: 'D', field: 'width', label: 'WIDTH', align: 'center', bold: true },
  { key: 'E', field: 'grade', label: 'GRADE', align: 'center' },
  { key: 'F', field: 'tapWeight', label: 'TAP WEIGHT', align: 'center' },
  { key: 'G', field: 'route', label: 'ROUTE', align: 'center', list: 'dlRoute' },
  { key: 'H', field: 'orderType', label: 'ORDER TYPE', align: 'center', list: 'dlOrderType' },
  { key: 'I', field: 'bay', label: 'SHEARLINE /AB BAY', align: 'center', list: 'dlBay' },
  { key: 'J', field: 'hydris', label: 'Hydris Value', align: 'left' },
  { key: 'K', field: 'castStart', label: 'CAST START', align: 'center' },
  { key: 'L', field: 'castEnd', label: 'CAST END', align: 'center' },
];

const state = {
  bh: null,
  bhCachedAt: 0,
  bhRefreshing: false,
  bhSearch: '',
  bhSort: 'pivot',
  bhThickness: 'ALL',
  bhPriority: 'ALL',
  bhStatus: 'ALL', // ALL | inseq | remaining | full
  bhRoute: 'ALL', // ALL | HTC | NON_HTC
  bhDueRisk: false,
  bhNewOnly: false,
  bhUnderheatOnly: false,
  bhNewKeys: (() => {
    try {
      const raw = JSON.parse(localStorage.getItem(BH_NEW_KEYS_STORAGE) || '[]');
      return new Set(Array.isArray(raw) ? raw : []);
    } catch { return new Set(); }
  })(),
  bhRefreshJob: null, // { active, phase, label, pct, runId, pcId, pcName, error, logText, ws, pending, machines, run }
  timesDirty: false,
  savingTimes: false,
  casterColWidths: (() => {
    try {
      const raw = JSON.parse(localStorage.getItem(CASTER_COL_WIDTHS_KEY) || '{}');
      return raw && typeof raw === 'object' ? raw : {};
    } catch { return {}; }
  })(),
  bhExpanded: new Set(),
  bhSelectedGroups: new Set(),
  bhSelectedRows: new Set(), // `${gkey}::${rid}`
  bhCounts: new Map(), // gkey -> stepper value
  bhLastGroupKey: null,
  casterSelected: new Set(), // row.id
  casterLastId: null,
  priSelected: new Set(), // row indices (0-based) selected inside CASTING PRIORITY column A
  priAnchorIdx: null,
  priDragging: false,
  priDragMoved: false,
  priSpanMap: new Map(), // startIdx -> endIdx (inclusive) for merged priority cells
  alertCycleIdx: 0,
  manualCheckIds: new Set(), // row.id of manually added or edited heats to validate against Balance Heat
  bhAlertDismissed: new Set(), // row.id dismissed by user
  gradeCompat: null, // { grades, edges, clusters, learnedEdges, accepted }
  tabs: [],
  currentTab: null,
  bannerText: 'SLAB CASTER',
  headers: [...DEFAULT_HEADERS],
  rows: [],
  serverHash: '',
  lastSyncedAt: null,
  dirty: false,
  autoSave: (() => { try { return localStorage.getItem(AUTOSAVE_KEY) !== '0'; } catch { return true; } })(),
  saving: false,
  ebtpRegions: new Map(), // soNo -> Region Name (background enrichment for Export vs Domestic)
  polling: false,
  pendingSave: false,
  saveError: '',
  conflictState: null,
  editing: null,
  dragPayload: null,
  activePopover: null,
  optAutoSeq: true,
  optAutoTime: true,
  optStartOffset: 0,
  optTapWeight: 235,
  history: new HistoryStack(60),
};

let saveTimer = null;
let pollTimer = null;
let lastPopoverTrigger = null;

const $ = (id) => document.getElementById(id);

function apiUrl(path) {
  return typeof window.dashboardApiUrl === 'function' ? window.dashboardApiUrl(path) : path;
}

function apiFetch(path, init = {}) {
  return fetch(apiUrl(path), { credentials: 'include', cache: 'no-store', ...init });
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function inkForHex(hex) {
  const s = String(hex || '#ffffff').replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(s)) return '#000000';
  const r = parseInt(s.slice(0, 2), 16) / 255;
  const g = parseInt(s.slice(2, 4), 16) / 255;
  const b = parseInt(s.slice(4, 6), 16) / 255;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) < 0.42 ? '#ffffff' : '#000000';
}

function showToast(msg, kind = 'info') {
  const wrap = $('toastWrap');
  if (!wrap) return;
  const el = document.createElement('div');
  el.className = `cs-toast ${kind}`;
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function setSyncPill(mode, text) {
  const pill = $('syncPill');
  const label = $('syncText');
  if (pill) pill.dataset.state = mode;
  if (label) label.textContent = text;
}

function fmtClock(isoOrTs) {
  if (!isoOrTs) return '';
  const d = new Date(isoOrTs);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

function draftKey(tabTitle) {
  return `${DRAFT_PREFIX}${tabTitle || ''}`;
}

function saveDraft() {
  if (!state.currentTab?.title) return;
  try {
    if (!state.dirty) {
      localStorage.removeItem(draftKey(state.currentTab.title));
      return;
    }
    localStorage.setItem(draftKey(state.currentTab.title), JSON.stringify({
      baseHash: state.serverHash,
      rows: state.rows,
      savedAt: Date.now(),
    }));
  } catch { /* ignore quota */ }
}

function readDraft(tabTitle) {
  try {
    const raw = localStorage.getItem(draftKey(tabTitle));
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function clearDraft(tabTitle) {
  try { localStorage.removeItem(draftKey(tabTitle)); } catch { /* ignore */ }
}

function readBhCache() {
  try {
    const raw = localStorage.getItem(BH_CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function saveBhNewKeys(set) {
  try {
    localStorage.setItem(BH_NEW_KEYS_STORAGE, JSON.stringify([...(set || [])]));
  } catch { /* ignore */ }
}

function saveBhBaselineKeys(groups) {
  try {
    const keys = (groups || []).map((g) => g.key).filter(Boolean);
    localStorage.setItem(BH_BASELINE_KEYS_STORAGE, JSON.stringify(keys));
  } catch { /* ignore */ }
}

function readBhBaselineKeys() {
  try {
    const raw = JSON.parse(localStorage.getItem(BH_BASELINE_KEYS_STORAGE) || '[]');
    return new Set(Array.isArray(raw) ? raw : []);
  } catch { return new Set(); }
}

function writeBhCache(csvText) {
  try {
    localStorage.setItem(BH_CACHE_KEY, JSON.stringify({ csv: csvText, savedAt: Date.now() }));
  } catch { /* ignore quota on large CSV */ }
}

function updateUndoButtons() {
  $('undoBtn').disabled = !state.history.canUndo;
  $('redoBtn').disabled = !state.history.canRedo;
}

function detectInitialOffset(rows) {
  const firstHeat = rows.find((r) => r.kind === 'heat');
  if (!firstHeat) return 0;
  const m = String(firstHeat.seq || '').match(/^L\+(\d+)$/i);
  return m ? Number(m[1]) : 0;
}

function anchorRowSig(row) {
  if (!row || row.kind !== 'heat') return '';
  return `${String(row.sec || '').trim()}|${String(row.width || '').trim()}|${String(row.grade || '').trim().toUpperCase()}`;
}

function readTimeAnchors(tabTitle) {
  if (!tabTitle) return {};
  try {
    const raw = localStorage.getItem(`${TIME_ANCHORS_PREFIX}${tabTitle}`);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch { return {}; }
}

function collectTimeAnchors(rows) {
  const out = {};
  (rows || []).forEach((r, idx) => {
    if (r?.kind === 'heat' && r.castStartPinned && parseHHMM(r.castStart) !== null) {
      out[idx] = {
        time: formatHHMM(parseHHMM(r.castStart)),
        source: r.castStartPinSource === 'vd' ? 'vd' : 'manual',
        sig: anchorRowSig(r),
      };
    }
  });
  return out;
}

function updateSaveTimesUi() {
  const btn = $('saveTimesBtn');
  if (!btn) return;
  btn.classList.toggle('is-dirty', Boolean(state.timesDirty));
  btn.disabled = Boolean(state.savingTimes);
  btn.textContent = state.savingTimes
    ? 'Saving…'
    : state.timesDirty
      ? 'Save timings *'
      : 'Save timings';
}

function saveTimeAnchors(rows, tabTitle = state.currentTab?.title, { markServerDirty = false } = {}) {
  if (!tabTitle) return;
  const out = collectTimeAnchors(rows);
  try {
    if (Object.keys(out).length) {
      localStorage.setItem(`${TIME_ANCHORS_PREFIX}${tabTitle}`, JSON.stringify(out));
    } else {
      localStorage.removeItem(`${TIME_ANCHORS_PREFIX}${tabTitle}`);
    }
  } catch { /* ignore quota */ }
  if (markServerDirty) {
    state.timesDirty = true;
    updateSaveTimesUi();
  }
}

const GRADE_COMPAT_LOCAL_KEY = 'cs-grade-compat-v1';

function readLocalGradeCompat() {
  try {
    const raw = JSON.parse(localStorage.getItem(GRADE_COMPAT_LOCAL_KEY) || '{}');
    return {
      accepted: raw?.accepted && typeof raw.accepted === 'object' ? raw.accepted : {},
      learnedEdges: raw?.learnedEdges && typeof raw.learnedEdges === 'object' ? raw.learnedEdges : {},
    };
  } catch {
    return { accepted: {}, learnedEdges: {} };
  }
}

function writeLocalGradeCompat(compat) {
  try {
    localStorage.setItem(GRADE_COMPAT_LOCAL_KEY, JSON.stringify({
      accepted: compat?.accepted || {},
      learnedEdges: compat?.learnedEdges || {},
    }));
  } catch { /* ignore quota */ }
}

async function loadGradeCompatibility() {
  const local = readLocalGradeCompat();
  let base = { grades: {}, edges: {}, clusters: {}, learnedEdges: { ...local.learnedEdges }, accepted: { ...local.accepted } };
  try {
    const res = await fetch('public/data/grade-compatibility.json', { cache: 'force-cache' });
    if (res.ok) {
      const j = await res.json();
      if (j && typeof j === 'object') {
        base = {
          ...j,
          grades: j.grades || {},
          edges: j.edges || {},
          clusters: j.clusters || {},
          learnedEdges: { ...local.learnedEdges },
          accepted: { ...local.accepted },
        };
      }
    }
  } catch { /* offline fallback */ }

  try {
    const res = await fetch('/api/sms-grade-plan?action=compat', { cache: 'no-store' });
    if (res.ok) {
      const srv = await res.json();
      if (srv?.ok) {
        base.accepted = { ...local.accepted, ...(srv.accepted || {}) };
        base.learnedEdges = { ...local.learnedEdges, ...(srv.learnedEdges || {}) };
        writeLocalGradeCompat(base);
      }
    }
  } catch { /* local fallback */ }

  state.gradeCompat = base;
  autoLearnGradeTransitions(state.rows);
  updateKpis();
  renderCaster();
}

function getCompatAlertsMap() {
  if (!state.gradeCompat) return new Map();
  return detectGradeCompatAlerts(state.rows, state.gradeCompat);
}

async function acceptGradeCompatPair(fromGrade, toGrade, { bothWays = false } = {}) {
  const from = normalizeBaseGrade(fromGrade);
  const to = normalizeBaseGrade(toGrade);
  if (!from || !to || from === to) return;
  if (!state.gradeCompat) {
    state.gradeCompat = { grades: {}, edges: {}, clusters: {}, learnedEdges: {}, accepted: {} };
  }
  const acceptList = [{ from, to }];
  if (bothWays) acceptList.push({ from: to, to: from });
  const nowIso = new Date().toISOString();
  for (const p of acceptList) {
    state.gradeCompat.accepted[`${p.from}>${p.to}`] = { at: nowIso, by: 'planner' };
  }
  writeLocalGradeCompat(state.gradeCompat);
  updateKpis();
  renderCaster();
  showToast(
    bothWays
      ? `Remembered: ${from} ↔ ${to} compatible both ways`
      : `Remembered: ${from} → ${to} compatible`,
    'success'
  );
  try {
    const res = await fetch('/api/sms-grade-plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'saveCompat', accept: acceptList }),
    });
    if (res.ok) {
      const srv = await res.json();
      if (srv?.ok) {
        state.gradeCompat.accepted = { ...state.gradeCompat.accepted, ...(srv.accepted || {}) };
        state.gradeCompat.learnedEdges = { ...state.gradeCompat.learnedEdges, ...(srv.learnedEdges || {}) };
        writeLocalGradeCompat(state.gradeCompat);
      }
    }
  } catch { /* kept in localStorage */ }
}

async function autoLearnGradeTransitions(rows) {
  if (!state.gradeCompat || !rows?.length) return;
  const fresh = learnGradeTransitionsFromRows(rows, state.gradeCompat);
  if (!fresh.length) return;
  const today = new Date().toISOString().slice(0, 10);
  if (!state.gradeCompat.learnedEdges) state.gradeCompat.learnedEdges = {};
  for (const p of fresh) {
    state.gradeCompat.learnedEdges[p.key] = [1, today];
  }
  writeLocalGradeCompat(state.gradeCompat);
  try {
    await fetch('/api/sms-grade-plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'saveCompat', learn: fresh.map((p) => ({ from: p.from, to: p.to })) }),
    });
  } catch { /* local fallback */ }
}

async function saveTimeAnchorsToServer({ silent = false } = {}) {
  const tabTitle = state.currentTab?.title;
  if (!tabTitle || state.savingTimes) return;
  const anchors = collectTimeAnchors(state.rows);
  state.savingTimes = true;
  updateSaveTimesUi();
  try {
    const res = await apiFetch('/api/sms-grade-plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'saveAnchors', tab: tabTitle, anchors }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    saveTimeAnchors(state.rows, tabTitle, { markServerDirty: false });
    state.timesDirty = false;
    if (!silent) {
      const cnt = Number(data.count || 0);
      showToast(
        cnt
          ? `Saved ${cnt} pinned timing${cnt === 1 ? '' : 's'} to server`
          : 'Cleared saved timings on server',
        'success'
      );
    }
  } catch (err) {
    if (!silent) showToast(`Failed saving timings: ${err.message}`, 'error');
  } finally {
    state.savingTimes = false;
    updateSaveTimesUi();
  }
}

async function loadServerTimeAnchors(tabTitle) {
  if (!tabTitle) return;
  try {
    const res = await apiFetch(`/api/sms-grade-plan?action=anchors&tab=${encodeURIComponent(tabTitle)}`);
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    if (!data.ok || state.currentTab?.title !== tabTitle) return;
    const serverAnchors = data.anchors && typeof data.anchors === 'object' ? data.anchors : {};
    if (!Object.keys(serverAnchors).length) return;
    const localAnchors = readTimeAnchors(tabTitle);
    const merged = { ...localAnchors, ...serverAnchors };
    try {
      localStorage.setItem(`${TIME_ANCHORS_PREFIX}${tabTitle}`, JSON.stringify(merged));
    } catch { /* ignore */ }
    state.rows = applyDashboardTimes(state.rows, { hydrate: true, tabTitle });
    state.timesDirty = false;
    updateSaveTimesUi();
    updateKpis();
    renderCaster();
  } catch { /* offline / local fallback stays active */ }
}

function getCasterColWidth(colKey) {
  const saved = Number(state.casterColWidths?.[colKey]);
  const def = DEFAULT_CASTER_COL_WIDTHS[colKey] || 60;
  const min = MIN_CASTER_COL_WIDTHS[colKey] || 36;
  return Number.isFinite(saved) && saved >= min ? Math.round(saved) : def;
}

function applyCasterColWidths() {
  const table = $('casterTable');
  if (!table) return;
  let total = 0;
  for (const key of ['act', ...COLS.map((c) => c.key)]) {
    const w = getCasterColWidth(key);
    total += w;
    const col = table.querySelector(`col.c-${key}`);
    if (col) col.style.width = `${w}px`;
  }
  table.style.width = `${total}px`;
}

function saveCasterColWidths() {
  try {
    localStorage.setItem(CASTER_COL_WIDTHS_KEY, JSON.stringify(state.casterColWidths));
  } catch { /* ignore */ }
}

function initCasterColResizers() {
  const hdr = $('casterHeaderRow');
  if (!hdr || hdr.dataset.resizeBound === '1') return;
  hdr.dataset.resizeBound = '1';

  hdr.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('[data-resize-col]');
    if (!handle) return;
    e.preventDefault();
    e.stopPropagation();
    const key = handle.dataset.resizeCol;
    const startX = e.clientX;
    const startW = getCasterColWidth(key);
    const minW = MIN_CASTER_COL_WIDTHS[key] || 36;
    handle.classList.add('is-dragging');
    document.body.classList.add('cs-resizing');

    const onMove = (mv) => {
      const nextW = Math.max(minW, Math.min(480, Math.round(startW + (mv.clientX - startX))));
      state.casterColWidths[key] = nextW;
      applyCasterColWidths();
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      handle.classList.remove('is-dragging');
      document.body.classList.remove('cs-resizing');
      saveCasterColWidths();
      renderCaster();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  });

  hdr.addEventListener('dblclick', (e) => {
    const handle = e.target.closest('[data-resize-col]');
    if (!handle) return;
    e.preventDefault();
    const key = handle.dataset.resizeCol;
    delete state.casterColWidths[key];
    saveCasterColWidths();
    applyCasterColWidths();
    renderCaster();
    showToast(`Reset ${key === 'act' ? 'Row' : `col ${key}`} width to default`, 'info');
  });
}

function hydrateTimeAnchors(rows, tabTitle = state.currentTab?.title) {
  if (!Array.isArray(rows) || !rows.length || !tabTitle) return rows;
  const saved = readTimeAnchors(tabTitle);
  const keys = Object.keys(saved);
  if (!keys.length) return rows;
  return rows.map((r, idx) => {
    if (!r || r.kind !== 'heat') return r;
    const entry = saved[idx];
    if (!entry || parseHHMM(entry.time) === null) return r;
    if (entry.sig && entry.sig !== anchorRowSig(r)) return r;
    return {
      ...r,
      castStart: formatHHMM(parseHHMM(entry.time)),
      castStartPinned: true,
      castStartPinSource: entry.source === 'vd' ? 'vd' : 'manual',
    };
  });
}

function autoPinVdGreenRows(prevRows, nextRows) {
  const hits = detectVdGreenTransitions(prevRows, nextRows);
  if (!hits.length) return { rows: nextRows, pinned: [] };
  const hitSet = new Set(hits);
  const stamp = roundToNearest15Min(new Date());
  const out = nextRows.map((r) => ({ ...r }));
  const pinned = [];
  for (const idx of hits) {
    // Only pin the first heat of a contiguous run turning green together so the
    // following heats cascade +1h instead of overlapping on the same start time.
    if (hitSet.has(idx - 1)) continue;
    const r = out[idx];
    if (!r || r.kind !== 'heat' || r.castStartPinned) continue;
    r.castStart = stamp;
    r.castStartPinned = true;
    r.castStartPinSource = 'vd';
    pinned.push({ rowNum: idx + 1, time: stamp, grade: r.grade || '' });
  }
  return { rows: out, pinned };
}

function applySequenceRules(rows, { forceStartTime = false } = {}) {
  return recalculateSequence(rows, {
    autoSeq: state.optAutoSeq,
    autoTime: state.optAutoTime,
    startOffset: state.optStartOffset,
    stepMinutes: 60,
    defaultStartTime: DEFAULT_CAST_START,
    forceStartTime,
    preservePinned: true,
  });
}

function applyDashboardTimes(rows, { hydrate = true, tabTitle = state.currentTab?.title } = {}) {
  const withAnchors = hydrate ? hydrateTimeAnchors(rows, tabTitle) : rows;
  if (!state.optAutoTime) return withAnchors;
  return recalculateSequence(withAnchors, {
    autoSeq: false,
    autoTime: true,
    startOffset: state.optStartOffset,
    stepMinutes: 60,
    defaultStartTime: DEFAULT_CAST_START,
    forceStartTime: true,
    preservePinned: true,
  });
}

function getSelectedCasterIndices() {
  const indices = [];
  state.rows.forEach((r, i) => {
    if (state.casterSelected.has(r.id)) indices.push(i);
  });
  return indices;
}

function pruneCasterSelection() {
  const alive = new Set(state.rows.map((r) => r.id));
  for (const id of [...state.casterSelected]) {
    if (!alive.has(id)) state.casterSelected.delete(id);
  }
}

function updateKpis() {
  const stats = summarizeCasterStats(state.rows);
  const alerts = detectSequenceAlerts(state.rows);
  const alertCount = alerts.size;

  const stageStats = summarizeHeatStages(state.rows);
  const stageParts = [];
  if (stageStats.casted) stageParts.push(`${stageStats.casted} Cast`);
  if (stageStats.underVd) stageParts.push(`${stageStats.underVd} VD`);
  if (stageStats.underTapping) stageParts.push(`${stageStats.underTapping} Tap`);
  if (stageStats.planned && stageParts.length) stageParts.push(`${stageStats.planned} Plan`);
  $('kpiHeats').textContent = stats.heats.toLocaleString('en-US');
  $('kpiHeatsSub').textContent = state.currentTab
    ? `Tab ${state.currentTab.title}${stageParts.length ? ` · ${stageParts.join(' · ')}` : ''}`
    : 'Ready';
  updateBhMetaLabel();
  $('kpiMt').textContent = Math.round(stats.totalMt).toLocaleString('en-US');
  $('kpiMtSub').textContent = stats.heats ? `Avg ${Math.round(stats.totalMt / stats.heats)} MT/heat` : 'Avg 235 MT/heat';
  $('kpiBlocks').textContent = String(stats.blocks);
  $('kpiBreaksSub').textContent = `${stats.breaks} break${stats.breaks === 1 ? '' : 's'} · ${alertCount} alert${alertCount === 1 ? '' : 's'}`;

  const bhTotalHeats = state.bh?.totalHeats || 0;
  const bhGroups = state.bh?.groups?.length || 0;
  const bhMt = Math.round(state.bh?.totalBalanceMt || 0);
  $('kpiBhHeats').textContent = bhTotalHeats.toLocaleString('en-US');
  $('kpiBhSub').textContent = `${bhGroups} groups · ${bhMt.toLocaleString('en-US')} MT`;

  const sched = computeScheduledCounts(state.rows);
  let remaining = 0;
  let covered = 0;
  for (const g of state.bh?.groups || []) {
    const used = Math.min(g.heats, sched.get(g.key) || 0);
    covered += used;
    remaining += Math.max(0, g.heats - used);
  }
  $('kpiRemaining').textContent = remaining.toLocaleString('en-US');
  const pct = bhTotalHeats > 0 ? Math.min(100, Math.round((covered / bhTotalHeats) * 100)) : 0;
  $('kpiSchedBar').style.width = `${pct}%`;

  renderCasterWidthStrip(alerts);
}

function getBhAlertsMap() {
  const map = new Map();
  if (!state.bh?.groups?.length) return map;
  state.rows.forEach((r, idx) => {
    if (r.kind !== 'heat' || isHeatCommitted(r)) return;
    if (state.bhAlertDismissed.has(r.id)) return;
    const hit = checkBalanceHeatMatch(state.bh.groups, state.rows, idx);
    if (hit) map.set(idx, hit);
  });
  return map;
}

function addManualHeat() {
  const next = cloneRows(state.rows);
  let prevSec = '300';
  let prevWidth = '2300';
  for (let i = next.length - 1; i >= 0; i--) {
    if (next[i].kind === 'heat') {
      if (next[i].sec) prevSec = next[i].sec;
      if (next[i].width) prevWidth = next[i].width;
      break;
    }
  }
  const newId = `ht-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const colors = defaultColors('heat');
  colors.D = widthColorFor(prevWidth);
  colors.G = '#ffffff';
  colors.H = '#ffffff';
  colors.I = '#ffffff';
  next.push({
    id: newId,
    kind: 'heat',
    priority: '',
    seq: '',
    sec: prevSec,
    width: prevWidth,
    grade: '',
    tapWeight: String(state.optTapWeight),
    route: '',
    orderType: '',
    bay: '',
    hydris: '',
    castStart: '',
    castEnd: '',
    colors,
  });
  state.manualCheckIds.add(newId);
  state.bhAlertDismissed.delete(newId);
  const targetIdx = next.length - 1;
  state.editing = { rowIdx: targetIdx, field: 'grade' };
  commitMutation(next);
  requestAnimationFrame(() => {
    const tr = $('casterTbody').querySelector(`[data-cidx="${targetIdx}"]`);
    if (tr) tr.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const inp = $('casterTbody').querySelector('[data-edit-input="1"]');
    if (inp) { inp.focus(); inp.select(); }
  });
}

function getDayCutoff() {
  return computeDayCutoffIndex(state.rows, {
    autoTime: state.optAutoTime,
    dayHours: 24,
    fallbackRows: DAY_ROLLOVER_ROWS,
    defaultStartTime: DEFAULT_CAST_START,
  });
}

function renderCasterWidthStrip(alerts) {
  const strip = $('casterWidthStrip');
  if (!strip) return;
  const bhAlerts = getBhAlertsMap();
  const compatAlerts = getCompatAlertsMap();
  const chips = [];

  if (alerts.size > 0) {
    chips.push(
      `<button type="button" class="cs-chip warn" id="jumpSeqAlertBtn" title="Click to jump to alerted row and view fixes">${SVG_ICONS.warn} ${alerts.size} seq alert${alerts.size === 1 ? '' : 's'}</button>`
    );
  }
  if (compatAlerts.size > 0) {
    chips.push(
      `<button type="button" class="cs-chip" style="border-color:var(--warning);color:var(--warning);background:color-mix(in srgb, var(--warning) 10%, transparent);" id="jumpCompatAlertBtn" title="Soft grade-compatibility warning — click to review, accept, or break">${SVG_ICONS.warn} ${compatAlerts.size} grade compat</button>`
    );
  }
  if (bhAlerts.size > 0) {
    let missCount = 0;
    let overCount = 0;
    for (const [, a] of bhAlerts) {
      if (a.kind === 'bh-missing') missCount++;
      else overCount++;
    }
    const label = missCount && overCount
      ? `${bhAlerts.size} BH alerts`
      : missCount
        ? `${missCount} BH missing`
        : `${overCount} underheat/over`;
    const tipParts = [];
    if (missCount) tipParts.push(`${missCount} missing in Balance Heat`);
    if (overCount) tipParts.push(`${overCount} underheat / over open BH`);
    chips.push(
      `<button type="button" class="cs-chip" style="border-color:var(--warning);color:var(--warning);background:color-mix(in srgb, var(--warning) 12%, transparent);" id="jumpBhAlertBtn" title="${esc(`${tipParts.join(' · ')} (active/casted heats excluded) — click to jump`)}">${SVG_ICONS.warn} ${esc(label)}</button>`
    );
  }
  const cutoff = getDayCutoff();
  const overflowCount = cutoff.hasOverflow ? Math.max(0, state.rows.length - cutoff.cutoffIdx) : 0;
  if (overflowCount > 0) {
    chips.push(
      `<button type="button" class="cs-chip" id="jumpDayCutoffBtn" style="border-color:#f97316;color:#fb923c;background:color-mix(in srgb, #f97316 12%, transparent);" title="24h casting day boundary (${cutoff.dynamic ? `${cutoff.endTime}→${cutoff.endTime} · ` : ''}row ${cutoff.cutoffIdx}) — click to scroll">${overflowCount} row${overflowCount === 1 ? '' : 's'} past R${cutoff.cutoffIdx}</button>`
    );
  }

  const heatRows = state.rows.filter((r) => r.kind === 'heat' && r.castStart);
  const firstStart = heatRows[0]?.castStart || '';
  const lastEnd = heatRows[heatRows.length - 1]?.castEnd || '';
  const schedHtml = firstStart
    ? `<span class="cs-strip-sched mono" title="Dashboard-only schedule (not synced to Google Sheet)">Times: ${esc(firstStart)} → ${esc(lastEnd || '—')}</span>`
    : '';

  if (!state.rows.length) {
    strip.innerHTML = `<span style="color:var(--mute);">No heats scheduled yet</span>`;
    return;
  }
  strip.innerHTML = chips.length
    ? `<span style="font-weight:700;color:var(--dim);font-size:10.5px;text-transform:uppercase;letter-spacing:0.04em;">Alerts:</span>${chips.join('')}${schedHtml}`
    : `<span class="cs-strip-ok">&#10003; No sequence alerts or Balance Heat warnings</span>${schedHtml}`;
}

function updateSelectionBars() {
  // Balance Heat selection bar
  const bhBar = $('bhSelectBar');
  const grpKeys = [...state.bhSelectedGroups].filter((k) => state.bh?.groups?.some((g) => g.key === k));
  const rowKeys = [...state.bhSelectedRows];
  const totalSel = grpKeys.length + rowKeys.length;
  if (totalSel > 0) {
    let heatsSum = 0;
    let mtSum = 0;
    for (const k of grpKeys) {
      const g = state.bh?.groups?.find((x) => x.key === k);
      if (g) { heatsSum += g.heats; mtSum += g.balanceMt; }
    }
    for (const rk of rowKeys) {
      const [gk, rid] = rk.split('::');
      const { row } = findGroupAndRow(gk, rid);
      if (row) { heatsSum += 1; mtSum += row.balanceMt; }
    }
    const labelParts = [];
    if (grpKeys.length) labelParts.push(`${grpKeys.length} group${grpKeys.length === 1 ? '' : 's'}`);
    if (rowKeys.length) labelParts.push(`${rowKeys.length} line${rowKeys.length === 1 ? '' : 's'}`);
    $('bhSelCount').textContent = `${labelParts.join(' + ')} selected`;
    $('bhSelMeta').textContent = `${heatsSum} heats · ${Math.round(mtSum).toLocaleString('en-US')} MT`;
    bhBar.classList.add('show');
  } else {
    bhBar.classList.remove('show');
  }

  // Slab Caster selection bar
  pruneCasterSelection();
  const cBar = $('casterSelectBar');
  const cIdx = getSelectedCasterIndices();
  if (cIdx.length > 0) {
    let heats = 0;
    let mt = 0;
    for (const i of cIdx) {
      const r = state.rows[i];
      if (r.kind === 'heat') {
        heats++;
        mt += cleanNum(r.tapWeight) || state.optTapWeight;
      }
    }
    $('casterSelCount').textContent = `${cIdx.length} row${cIdx.length === 1 ? '' : 's'} selected`;
    $('casterSelMeta').textContent = `${heats} heat${heats === 1 ? '' : 's'} · ${Math.round(mt).toLocaleString('en-US')} MT`;
    $('cSelDelBtn').textContent = `Delete (${cIdx.length})`;
    cBar.classList.add('show');
  } else {
    cBar.classList.remove('show');
  }
}

function commitMutation(nextRows, { pushHistory = true, recalc = true, autoColor = recalc } = {}) {
  const prevRows = state.rows;
  if (pushHistory) state.history.push(prevRows);
  const vdRes = autoPinVdGreenRows(prevRows, nextRows);
  const colored = autoColor ? autoColorSequenceChanges(vdRes.rows) : vdRes.rows;
  // Always cascade dashboard times when a VD green auto-pin fires, even on color-only edits (recalc: false).
  const processed = recalc
    ? applySequenceRules(colored)
    : vdRes.pinned.length
      ? applyDashboardTimes(colored, { hydrate: false })
      : colored;
  state.rows = processed;
  if (vdRes.pinned.length) {
    saveTimeAnchors(state.rows, state.currentTab?.title, { markServerDirty: true });
    const p = vdRes.pinned[0];
    showToast(
      vdRes.pinned.length === 1
        ? `VD green on R${p.rowNum} · CAST START auto-pinned to ${p.time}`
        : `VD green on ${vdRes.pinned.length} blocks · CAST START auto-pinned to ${p.time}`,
      'info'
    );
  } else {
    saveTimeAnchors(state.rows);
  }
  pruneCasterSelection();
  state.dirty = true;
  state.saveError = '';
  saveDraft();
  updateUndoButtons();
  updateKpis();
  renderCaster();
  renderBhFilterChips();
  renderBalanceHeat();
  updateSelectionBars();
  scheduleSave();
}

function updateManualSaveUi() {
  const toggle = $('autoSaveToggle');
  const btn = $('manualSaveBtn');
  if (toggle) toggle.checked = state.autoSave;
  if (!btn) return;
  if (state.autoSave) {
    btn.style.display = 'none';
  } else {
    btn.style.display = 'inline-flex';
    btn.disabled = !state.dirty || state.saving;
    btn.textContent = state.saving ? 'Saving…' : state.dirty ? 'Save *' : 'Saved';
  }
}

function scheduleSave() {
  if (state.conflictState) {
    setSyncPill('conflict', 'Conflict — resolve');
    updateManualSaveUi();
    return;
  }
  if (!state.autoSave) {
    state.pendingSave = false;
    setSyncPill('pending', state.dirty ? 'Unsaved (manual save)' : 'Saved');
    updateManualSaveUi();
    return;
  }
  state.pendingSave = true;
  setSyncPill('pending', 'Unsaved changes…');
  updateManualSaveUi();
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flushSave(false);
  }, SAVE_DEBOUNCE_MS);
}

async function flushSave(force = false) {
  if (!state.currentTab || state.saving) return;
  if (!force && !state.dirty) {
    setSyncPill('synced', state.lastSyncedAt ? `Synced ${fmtClock(state.lastSyncedAt)}` : 'Synced');
    return;
  }
  if (!force && state.conflictState) return;

  state.saving = true;
  state.pendingSave = false;
  const tabTitle = state.currentTab.title;
  const gid = state.currentTab.sheetId;
  const baseHash = state.serverHash;
  const payloadRows = cloneRows(state.rows);
  // Belt-and-suspenders: dashboard-only CAST START / CAST END are never synced to Google Sheet.
  const sheetRows = payloadRows.map((r) => ({ ...r, castStart: '', castEnd: '' }));
  setSyncPill('saving', 'Saving to Sheet…');

  try {
    const res = await apiFetch('/api/sms-grade-plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'save', tab: tabTitle, gid, baseHash, force, rows: sheetRows }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 409 && data.error === 'conflict') {
      state.conflictState = data.serverState;
      showConflictBanner(data.serverState);
      setSyncPill('conflict', 'Conflict detected');
      return;
    }
    if (!res.ok) throw new Error(data.error || `Save failed (${res.status})`);
    state.serverHash = data.hash;
    state.lastSyncedAt = data.savedAt || new Date().toISOString();
    state.conflictState = null;
    hideConflictBanner();
    if (!state.pendingSave && JSON.stringify(payloadRows) === JSON.stringify(state.rows)) {
      state.dirty = false;
      clearDraft(tabTitle);
      setSyncPill('synced', `Synced ${fmtClock(state.lastSyncedAt)}`);
      autoLearnGradeTransitions(state.rows);
    } else {
      state.dirty = true;
      saveDraft();
      scheduleSave();
    }
  } catch (err) {
    state.saveError = err.message || 'Save failed';
    setSyncPill('error', 'Save failed — retrying');
    showToast(`Background save failed: ${state.saveError}`, 'error');
    if (!saveTimer) {
      saveTimer = setTimeout(() => {
        saveTimer = null;
        if (state.dirty && !state.conflictState) flushSave(false);
      }, 6000);
    }
  } finally {
    state.saving = false;
    updateManualSaveUi();
  }
}

function showConflictBanner(serverState) {
  const diff = diffRows(state.rows, serverState?.rows || []);
  $('conflictText').textContent =
    `Google Sheet changed externally (${diff.total} row difference${diff.total === 1 ? '' : 's'}). Choose which version to keep.`;
  $('conflictBanner').classList.add('show');
}

function hideConflictBanner() {
  $('conflictBanner').classList.remove('show');
}

function closeTabsPopup() {
  const pop = document.getElementById('csTabsPopup');
  if (pop) pop.remove();
  const btn = $('allTabsMenuBtn');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

function getBottomTabSlices() {
  const dateTabs = state.tabs.filter((t) => t.isDateTab);
  // state.tabs is newest-first; show latest 5 in chronological left-to-right order like Google Sheets.
  const latest5 = (dateTabs.length >= 5 ? dateTabs.slice(0, 5) : state.tabs.slice(0, 5)).slice().reverse();
  const inLatest5 = new Set(latest5.map((t) => String(t.sheetId)));
  const activeOlder = state.currentTab && !inLatest5.has(String(state.currentTab.sheetId))
    ? state.currentTab
    : null;
  return { latest5, activeOlder };
}

async function switchToTab(sheetId) {
  if (String(sheetId) === String(state.currentTab?.sheetId)) {
    closeTabsPopup();
    return;
  }
  if (state.dirty && !confirm('You have unsaved changes on this tab. Switch anyway?')) {
    return;
  }
  closeTabsPopup();
  if (state.dirty) await flushSave(false);
  await loadCasterTab({ gid: sheetId });
}

function renderTabPicker() {
  const listEl = $('sheetTabList');
  if (!listEl) return;
  const { latest5, activeOlder } = getBottomTabSlices();
  const parts = latest5.map((t) => {
    const isAct = String(state.currentTab?.sheetId) === String(t.sheetId);
    return `<button type="button" class="cs-sheet-tab${isAct ? ' active' : ''}" role="tab" aria-selected="${isAct}" data-tab-gid="${esc(t.sheetId)}" title="Switch to ${esc(t.title)}">${esc(t.title)}</button>`;
  });
  if (activeOlder) {
    parts.push(`<span class="cs-sheet-tab-sep" aria-hidden="true"></span>`);
    parts.push(`<button type="button" class="cs-sheet-tab active older" role="tab" aria-selected="true" data-tab-gid="${esc(activeOlder.sheetId)}" title="Active older sheet: ${esc(activeOlder.title)}">${esc(activeOlder.title)}</button>`);
  }
  listEl.innerHTML = parts.join('');
  const countEl = $('sheetTabCount');
  if (countEl) {
    const hiddenCount = Math.max(0, state.tabs.length - latest5.length);
    countEl.textContent = hiddenCount > 0 ? `+${hiddenCount} in menu` : '';
    countEl.title = hiddenCount > 0 ? `${state.tabs.length} total visible sheets — click ☰ to browse all` : '';
  }
}

function openAllTabsPopup(triggerEl) {
  const existing = document.getElementById('csTabsPopup');
  if (existing) { closeTabsPopup(); return; }
  closePopover();
  closeColorPicker();

  const pop = document.createElement('div');
  pop.id = 'csTabsPopup';
  pop.className = 'cs-tabs-popup';
  pop.setAttribute('role', 'menu');
  pop.setAttribute('aria-label', 'All sheets');

  pop.innerHTML =
    `<div class="cs-tabs-popup-hd">` +
      `<div class="cs-tabs-popup-title"><span>All sheets (${state.tabs.length})</span>` +
      `<button type="button" class="cs-alert-close" data-close-tabs="1" aria-label="Close sheets menu">&times;</button></div>` +
      `<input type="search" class="cs-input" id="csTabsSearch" placeholder="Search sheet name…" style="height:26px;font-size:11.5px;" aria-label="Search sheets">` +
    `</div>` +
    `<div class="cs-tabs-popup-list" id="csTabsPopupList"></div>`;

  const renderList = (query = '') => {
    const q = String(query || '').trim().toLowerCase();
    const listWrap = pop.querySelector('#csTabsPopupList');
    const dateTabs = state.tabs.filter((t) => t.isDateTab && (!q || t.title.toLowerCase().includes(q)));
    const otherTabs = state.tabs.filter((t) => !t.isDateTab && (!q || t.title.toLowerCase().includes(q)));
    const html = [];
    if (dateTabs.length) {
      html.push(`<div class="cs-tabs-popup-grp">Date sheets (${dateTabs.length})</div>`);
      for (const t of dateTabs) {
        const isAct = String(state.currentTab?.sheetId) === String(t.sheetId);
        html.push(
          `<button type="button" class="cs-tabs-popup-item${isAct ? ' active' : ''}" role="menuitem" data-pick-gid="${esc(t.sheetId)}">` +
          `<span>${esc(t.title)}</span>${isAct ? `<span class="tag" style="color:var(--primary);">Active</span>` : ''}</button>`
        );
      }
    }
    if (otherTabs.length) {
      html.push(`<div class="cs-tabs-popup-grp">Other tabs (${otherTabs.length})</div>`);
      for (const t of otherTabs) {
        const isAct = String(state.currentTab?.sheetId) === String(t.sheetId);
        html.push(
          `<button type="button" class="cs-tabs-popup-item${isAct ? ' active' : ''}" role="menuitem" data-pick-gid="${esc(t.sheetId)}">` +
          `<span>${esc(t.title)}</span>${isAct ? `<span class="tag" style="color:var(--primary);">Active</span>` : ''}</button>`
        );
      }
    }
    listWrap.innerHTML = html.join('') || `<div class="caster-empty" style="padding:14px;font-size:11.5px;">No matching sheets</div>`;
  };

  document.body.appendChild(pop);
  renderList('');

  const rect = triggerEl.getBoundingClientRect();
  const pw = pop.offsetWidth || 248;
  const ph = pop.offsetHeight || 280;
  const left = Math.max(8, Math.min(window.innerWidth - pw - 8, rect.left));
  const bottom = Math.max(8, window.innerHeight - rect.top + 6);
  pop.style.left = `${left}px`;
  pop.style.bottom = `${bottom}px`;
  pop.style.maxHeight = `${Math.max(180, Math.min(360, rect.top - 16))}px`;
  void ph;
  triggerEl.setAttribute('aria-expanded', 'true');

  const searchInp = pop.querySelector('#csTabsSearch');
  searchInp.addEventListener('input', () => renderList(searchInp.value));
  pop.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-close-tabs]')) { closeTabsPopup(); return; }
    const item = ev.target.closest('[data-pick-gid]');
    if (item) switchToTab(item.dataset.pickGid);
  });
  searchInp.focus();
}

async function loadCasterTab({ gid = '', tab = '', background = false } = {}) {
  if (background && state.polling) return;
  if (background) state.polling = true;
  if (!background) setSyncPill('saving', 'Loading sheet…');
  try {
    const qs = new URLSearchParams();
    if (gid !== '' && gid !== null && gid !== undefined) qs.set('gid', String(gid));
    else if (tab) qs.set('tab', tab);
    const res = await apiFetch(`/api/sms-grade-plan${qs.toString() ? `?${qs}` : ''}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Failed to load (${res.status})`);

    if (background) {
      if (state.saving || state.pendingSave) return;
      if (data.tab?.sheetId !== state.currentTab?.sheetId) return;
      if (data.hash === state.serverHash) {
        if (!state.dirty) setSyncPill('synced', `Synced ${fmtClock(data.fetchedAt)}`);
        return;
      }
      if (state.dirty) {
        state.conflictState = data;
        showConflictBanner(data);
        setSyncPill('conflict', 'Conflict detected');
        return;
      }
      const prevRows = state.rows;
      const incoming = hydrateTimeAnchors(data.rows || [], data.tab?.title || state.currentTab?.title);
      const vdRes = autoPinVdGreenRows(prevRows, incoming);
      state.rows = applyDashboardTimes(vdRes.rows, { hydrate: false });
      if (vdRes.pinned.length) {
        saveTimeAnchors(state.rows, data.tab?.title || state.currentTab?.title);
        const p = vdRes.pinned[0];
        showToast(
          vdRes.pinned.length === 1
            ? `VD turned green on R${p.rowNum} · CAST START set to ${p.time}`
            : `VD turned green on ${vdRes.pinned.length} heats · CAST START set to ${p.time}`,
          'info'
        );
      }
      state.serverHash = data.hash;
      state.lastSyncedAt = data.fetchedAt;
      state.bannerText = data.bannerText || 'SLAB CASTER';
      state.headers = data.headers?.length === 12 ? data.headers : [...DEFAULT_HEADERS];
      pruneCasterSelection();
      updateKpis();
      renderCaster();
      renderBhFilterChips();
      renderBalanceHeat();
      updateSelectionBars();
      updateManualSaveUi();
      setSyncPill('synced', `Updated ${fmtClock(data.fetchedAt)}`);
      showToast('Updated from Google Sheet', 'info');
      return;
    }

    const isSameTabReload = Boolean(
      state.currentTab?.sheetId &&
      data.tab?.sheetId === state.currentTab.sheetId &&
      state.rows.length > 0
    );
    const prevRowsBeforeReload = isSameTabReload ? state.rows : null;

    state.tabs = data.tabs || [];
    state.currentTab = data.tab;
    state.bannerText = data.bannerText || 'SLAB CASTER';
    state.headers = data.headers?.length === 12 ? data.headers : [...DEFAULT_HEADERS];
    state.serverHash = data.hash;
    state.lastSyncedAt = data.fetchedAt;
    state.conflictState = null;
    state.editing = null;
    state.casterSelected.clear();
    state.manualCheckIds.clear();
    state.bhAlertDismissed.clear();
    state.history.clear();
    hideConflictBanner();

    const draft = readDraft(data.tab?.title);
    if (draft && Array.isArray(draft.rows) && draft.baseHash === data.hash) {
      state.rows = applyDashboardTimes(draft.rows);
      state.dirty = true;
      showToast('Restored unsaved local draft for this tab', 'info');
      scheduleSave();
    } else if (draft && Array.isArray(draft.rows) && draft.baseHash !== data.hash) {
      state.rows = applyDashboardTimes(draft.rows);
      state.dirty = true;
      state.conflictState = data;
      showConflictBanner(data);
      setSyncPill('conflict', 'Draft conflict');
    } else {
      const incoming = hydrateTimeAnchors(data.rows || [], data.tab?.title);
      const vdRes = prevRowsBeforeReload ? autoPinVdGreenRows(prevRowsBeforeReload, incoming) : { rows: incoming, pinned: [] };
      state.rows = applyDashboardTimes(vdRes.rows, { hydrate: false });
      if (vdRes.pinned.length) {
        saveTimeAnchors(state.rows, data.tab?.title);
        const p = vdRes.pinned[0];
        showToast(
          vdRes.pinned.length === 1
            ? `VD turned green on R${p.rowNum} · CAST START set to ${p.time}`
            : `VD turned green on ${vdRes.pinned.length} blocks · CAST START set to ${p.time}`,
          'info'
        );
      }
      state.dirty = false;
      setSyncPill('synced', `Synced ${fmtClock(data.fetchedAt)}`);
    }

    state.optStartOffset = detectInitialOffset(state.rows);

    renderTabPicker();
    updateUndoButtons();
    updateSaveTimesUi();
    updateKpis();
    renderCaster();
    renderBhFilterChips();
    renderBalanceHeat();
    updateSelectionBars();
    updateManualSaveUi();
    loadServerTimeAnchors(data.tab?.title);
  } catch (err) {
    setSyncPill('error', 'Sheet load error');
    if (!background) {
      showToast(`SMS Grade Plan error: ${err.message}`, 'error');
      $('casterTbody').innerHTML = `<tr><td colspan="13" class="caster-empty">${esc(err.message)}</td></tr>`;
    }
  } finally {
    if (background) state.polling = false;
  }
}

function updateBhMetaLabel() {
  if (!state.bh) return;
  const st = summarizeHeatStages(state.rows);
  const stParts = [];
  if (st.casted) stParts.push(`${st.casted} Casted`);
  if (st.underVd) stParts.push(`${st.underVd} VD`);
  if (st.underTapping) stParts.push(`${st.underTapping} Tap`);
  const stageMeta = stParts.length ? ` · ${stParts.join(' · ')}` : '';
  const suffix = state.bhRefreshing ? ' · Refreshing…' : state.bhCachedAt ? ` · ${fmtClock(state.bhCachedAt)}` : '';
  $('bhMeta').textContent =
    `SAP · ${state.bh.openCount} OPEN · ${state.bh.groups.length} groups · ${Math.round(state.bh.totalBalanceMt).toLocaleString('en-US')} MT${stageMeta}${suffix}`;
}

function applyEbtpRegionsToBh(bh, map = state.ebtpRegions) {
  if (!bh?.groups?.length || !map?.size) return false;
  let anyChanged = false;
  for (const g of bh.groups) {
    let groupChanged = false;
    for (const r of g.rows) {
      const reg = map.get(r.soNo) || '';
      if (reg && r.ebtpRegion !== reg) {
        r.ebtpRegion = reg;
        groupChanged = true;
      }
    }
    if (groupChanged) {
      const tentative = assignTentativeHeats(g.rows, g.heats);
      g.rows = tentative.rows;
      g.heatBuckets = tentative.buckets;
      anyChanged = true;
    }
  }
  return anyChanged;
}

async function loadEbtpRegions() {
  try {
    const res = await apiFetch('/api/ebtp-proxy');
    if (!res.ok) return;
    const csv = await res.text();
    const table = parseCsv(csv);
    if (table.length < 2) return;
    const hdr = table[0].map((h) => String(h || '').trim());
    const iSo = hdr.findIndex((h) => /^so\s*no\.?$/i.test(h));
    const iReg = hdr.findIndex((h) => /^region\s*name$/i.test(h));
    if (iSo === -1 || iReg === -1) return;
    const map = new Map();
    for (let i = 1; i < table.length; i++) {
      const so = String(table[i][iSo] || '').trim();
      const reg = String(table[i][iReg] || '').trim();
      if (so && reg && !map.has(so)) map.set(so, reg);
    }
    state.ebtpRegions = map;
    // Annotate already-loaded BH rows and refresh tentative heat buckets for Export vs Domestic.
    if (applyEbtpRegionsToBh(state.bh, map)) renderBalanceHeat();
  } catch { /* non-blocking background enrichment */ }
}

async function loadBalanceHeat(opts = {}) {
  const { useCacheFirst = true } = opts;
  if (useCacheFirst && !state.bh) {
    const cached = readBhCache();
    if (cached?.csv) {
      try {
        state.bh = parseBalanceHeatCsv(cached.csv);
        applyEbtpRegionsToBh(state.bh);
        state.bhCachedAt = cached.savedAt || 0;
        renderBhFilterChips();
        updateKpis();
        renderBalanceHeat();
      } catch { /* ignore corrupt cache */ }
    }
  }
  state.bhRefreshing = true;
  if (state.bh) updateBhMetaLabel();
  else $('bhMeta').textContent = 'SAP · OPEN only · Loading…';

  try {
    const res = await apiFetch('/api/balance-heat-proxy');
    if (!res.ok) throw new Error(`Balance Heat HTTP ${res.status}`);
    const csvText = await res.text();
    const prevBaseline = readBhBaselineKeys();
    const nextBh = parseBalanceHeatCsv(csvText);
    applyEbtpRegionsToBh(nextBh);
    if (opts.diffAsNew && prevBaseline.size > 0) {
      state.bhNewKeys = diffNewBalanceHeatGroupKeys(prevBaseline, nextBh.groups);
      saveBhNewKeys(state.bhNewKeys);
    }
    if (!prevBaseline.size || opts.updateBaseline) {
      saveBhBaselineKeys(nextBh.groups);
    }
    state.bh = nextBh;
    state.bhCachedAt = Date.now();
    writeBhCache(csvText);
    state.bhRefreshing = false;
    updateBhMetaLabel();
    renderBhFilterChips();
    updateKpis();
    renderBalanceHeat();
    updateSelectionBars();
    return nextBh;
  } catch (err) {
    state.bhRefreshing = false;
    if (state.bh) {
      updateBhMetaLabel();
      showToast(`Using cached Balance Heat (${err.message})`, 'error');
    } else {
      $('bhMeta').textContent = 'Load failed';
      $('bhBody').innerHTML = `<div class="caster-empty">Could not load Balance Heat: ${esc(err.message)}</div>`;
    }
  }
}

const SVG_ICONS = {
  grip: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="9" cy="6" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="6" r="1.3" fill="currentColor" stroke="none"/><circle cx="9" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="9" cy="18" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="18" r="1.3" fill="currentColor" stroke="none"/></svg>',
  up: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m18 15-6-6-6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6 9 6 6 6-6"/></svg>',
  palette: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="9" r="1.1" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.1" fill="currentColor" stroke="none"/><circle cx="9" cy="12" r="1.1" fill="currentColor" stroke="none"/></svg>',
  trash: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>',
  plus: '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true" focusable="false" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round"><path d="M8 3v10M3 8h10"/></svg>',
  minus: '<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true" focusable="false" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round"><path d="M3 8h10"/></svg>',
  arrowRight: '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true" focusable="false" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8h10M9 4l4 4-4 4"/></svg>',
  warn: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
};

function getGroupCount(gkey) {
  if (!state.bhCounts.has(gkey)) return 1;
  return Math.max(1, Number(state.bhCounts.get(gkey)) || 1);
}

function stagePillClass(stage, fallback = '') {
  if (stage === 'casted') return 'done';
  if (stage === 'under-vd') return 'stage-vd';
  if (stage === 'under-tapping') return 'stage-tap';
  return fallback;
}

function formatStageSummary(sc, { short = false } = {}) {
  if (!sc) return '';
  const parts = [];
  if (sc.casted) parts.push(short ? `${sc.casted}C` : `${sc.casted} Casted`);
  if (sc['under-vd']) parts.push(short ? `${sc['under-vd']}VD` : `${sc['under-vd']} Under VD`);
  if (sc['under-tapping']) parts.push(short ? `${sc['under-tapping']}T` : `${sc['under-tapping']} Under Tapping`);
  if (sc.planned) parts.push(short ? `${sc.planned}P` : `${sc.planned} Planned`);
  return parts.join(' · ');
}

function getGroupCapInfo(g, schedDetails) {
  const maxHeats = Math.max(0, Number(g.heats) || 0);
  const entry = schedDetails.byGroup.get(g.key);
  const inSeq = entry?.count || 0;
  const castedCount = entry?.castedCount || 0;
  const committedCount = entry?.committedCount || 0;
  const uncastedInSeq = Math.max(0, inSeq - committedCount);
  const remaining = Math.max(0, maxHeats - inSeq);
  const stageCounts = entry?.stageCounts || { casted: 0, 'under-vd': 0, 'under-tapping': 0, planned: 0 };
  return { maxHeats, inSeq, castedCount, committedCount, uncastedInSeq, remaining, stageCounts, slots: entry?.slots || [] };
}

function jumpToCasterRows(rowIds) {
  if (!rowIds?.length) return;
  const ws = $('workspace');
  if (ws.dataset.layout === 'focus-bh') {
    ws.dataset.layout = 'split';
    document.querySelectorAll('[data-layout-btn]').forEach((b) => b.classList.toggle('on', b.dataset.layoutBtn === 'split'));
  }
  if (window.innerWidth <= 1160) {
    ws.dataset.pane = 'caster';
    document.querySelectorAll('[data-pane-btn]').forEach((b) => {
      const on = b.dataset.paneBtn === 'caster';
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
  }
  let firstEl = null;
  rowIds.forEach((id) => {
    const idx = state.rows.findIndex((r) => r.id === id);
    if (idx === -1) return;
    const tr = $('casterTbody').querySelector(`[data-cidx="${idx}"]`);
    if (!tr) return;
    if (!firstEl) firstEl = tr;
    tr.classList.remove('jump-flash');
    void tr.offsetWidth;
    tr.classList.add('jump-flash');
    setTimeout(() => tr.classList.remove('jump-flash'), 1600);
  });
  if (firstEl) firstEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

function confirmUnderheatModal(overflows, onAccept, onCancel = null) {
  const hasProcessing = overflows.some((o) => {
    const sc = o.stageCounts || {};
    return (sc.casted || 0) > 0 || (sc['under-vd'] || 0) > 0 || (sc['under-tapping'] || 0) > 0;
  });
  const rowsHtml = overflows.map((o) => {
    const sc = o.stageCounts || {};
    const stageStr = formatStageSummary(sc, { short: true });
    const inSeqCell = stageStr
      ? `${o.inSeq} <span class="cs-panel-meta">(${esc(stageStr)})</span>`
      : String(o.inSeq);
    return `<tr>` +
      `<td class="mono"><strong>${esc(o.group.thickness)}×${esc(o.group.width)}</strong> ${esc(o.group.castingGrade)}</td>` +
      `<td class="mono" style="text-align:right;">${Math.round(o.group.balanceMt).toLocaleString('en-US')} MT</td>` +
      `<td class="mono" style="text-align:right;">${o.maxHeats}</td>` +
      `<td class="mono" style="text-align:right;">${inSeqCell}</td>` +
      `<td class="mono" style="text-align:right;">+${o.addCount} → <strong>${o.totalAfter}</strong></td>` +
      `<td class="mono neg" style="text-align:right;">-${Math.round(o.shortfallMt).toLocaleString('en-US')} MT</td>` +
      `</tr>`;
  }).join('');

  const { backdrop } = openModal(
    hasProcessing ? 'Underheat / Already in processing' : 'Underheat warning',
    `<div class="cs-warn-callout">${SVG_ICONS.warn}<div>${hasProcessing ? 'Heat(s) are already under VD, Tapping, or Casted — adding more triggers underheat quantity (no plan will be generated).' : 'Underheat quantities — no plan will be generated.'}</div></div>` +
    `<div class="cs-panel-meta" style="margin-bottom:8px;">The requested heat count exceeds available Balance Heat capacity (@ 230 MT/heat). Proceed only if you intentionally want to schedule an extra/underheat.</div>` +
    `<table class="bh-subtable" style="width:100%;"><thead><tr>` +
    `<th>Group</th><th style="text-align:right;">Bal MT</th><th style="text-align:right;">Max</th><th style="text-align:right;">In Seq</th><th style="text-align:right;">Total</th><th style="text-align:right;">Shortfall</th>` +
    `</tr></thead><tbody>${rowsHtml}</tbody></table>`,
    [
      {
        label: 'Cancel',
        onClick: (close) => {
          close();
          if (onCancel) onCancel();
        },
      },
      {
        label: 'Accept',
        warn: true,
        onClick: (close) => {
          close();
          onAccept();
        },
      },
    ]
  );
  backdrop.querySelector('.cs-btn.warn-solid')?.focus();
}

function renderBhFilterChips() {
  const row = $('bhFilterChips');
  if (!state.bh) { row.innerHTML = ''; return; }
  const sched = computeScheduledCounts(state.rows);
  let cntInSeq = 0;
  let cntRem = 0;
  let cntFull = 0;
  let cntHtc = 0;
  let cntNonHtc = 0;
  let cntRisk = 0;
  let cntNew = 0;
  let cntUnderheat = 0;
  const nowMs = Date.now();
  for (const g of state.bh.groups) {
    const used = sched.get(g.key) || 0;
    const maxH = Math.max(0, Number(g.heats) || 0);
    if (used > 0) cntInSeq++;
    if (used < maxH) cntRem++;
    if (maxH > 0 && used >= maxH) cntFull++;
    if (isGroupHtc(g)) cntHtc++;
    else cntNonHtc++;
    if (isGroupPromiseAtRisk(g, nowMs, 7)) cntRisk++;
    if (state.bhNewKeys.has(g.key)) cntNew++;
    if (isUnderheatGroup(g)) cntUnderheat++;
  }
  const thks = ['ALL', ...state.bh.thicknesses];
  const priOpts = [
    ['ALL', 'All'],
    ['priority', 'Priority'],
    ['last', 'Last'],
  ];
  const statusOpts = [
    ['ALL', 'All', state.bh.groups.length, 'All Balance Heat groups'],
    ['inseq', 'In seq', cntInSeq, 'Groups with heats currently in sequence'],
    ['remaining', 'Left', cntRem, 'Groups with unscheduled heats remaining'],
    ['full', 'Done', cntFull, 'Groups fully planned'],
  ];
  const routeOpts = [
    ['ALL', `All (${state.bh.groups.length})`],
    ['HTC', `HTC (${cntHtc})`],
    ['NON_HTC', `Non-HTC (${cntNonHtc})`],
  ];
  row.innerHTML =
    `<div class="bh-filter-dd${state.bhThickness !== 'ALL' ? ' is-active' : ''}">` +
      `<label for="bhThkSel">Thk</label>` +
      `<select id="bhThkSel" data-bh-sel="thk">` +
        thks.map((t) => `<option value="${esc(t)}"${state.bhThickness === t ? ' selected' : ''}>${t === 'ALL' ? 'All' : `${esc(t)} mm`}</option>`).join('') +
      `</select>` +
    `</div>` +
    `<div class="bh-filter-dd${state.bhPriority !== 'ALL' ? ' is-active' : ''}">` +
      `<label for="bhPriSel">Pri</label>` +
      `<select id="bhPriSel" data-bh-sel="pri">` +
        priOpts.map(([k, lbl]) => `<option value="${k}"${state.bhPriority === k ? ' selected' : ''}>${lbl}</option>`).join('') +
      `</select>` +
    `</div>` +
    `<div class="bh-filter-dd${state.bhRoute !== 'ALL' ? ' is-active' : ''}">` +
      `<label for="bhRtSel">Route</label>` +
      `<select id="bhRtSel" data-bh-sel="route">` +
        routeOpts.map(([k, lbl]) => `<option value="${k}"${state.bhRoute === k ? ' selected' : ''}>${esc(lbl)}</option>`).join('') +
      `</select>` +
    `</div>` +
    `<div class="bh-state-seg" role="group" aria-label="Filter by sequence state">` +
      statusOpts.map(([k, lbl, n, tip]) =>
        `<button type="button" class="cs-chip${state.bhStatus === k ? ' on' : ''}" data-bstat="${k}" title="${esc(tip)}">${lbl} <span class="bh-chip-cnt">${n}</span></button>`
      ).join('') +
    `</div>` +
    `<div class="bh-filter-flags">` +
      `<button type="button" class="bh-flag-chip warn${state.bhDueRisk ? ' on' : ''}" data-duerisk="1" title="Groups with Promise Date overdue or due within 7 days">Due &le;7d <span class="bh-chip-cnt">${cntRisk}</span></button>` +
      `<button type="button" class="bh-flag-chip warn${state.bhUnderheatOnly ? ' on' : ''}" data-bhunderheat="1" title="Groups below ${UNDERHEAT_GROUP_MT_THRESHOLD} MT (marked red)">Underheat <span class="bh-chip-cnt">${cntUnderheat}</span></button>` +
      (cntNew > 0 || state.bhNewOnly
        ? `<button type="button" class="bh-flag-chip new-flag${state.bhNewOnly ? ' on' : ''}" data-bhnew="1" title="Groups newly added since previous Balance Heat refresh">New <span class="bh-chip-cnt">${cntNew}</span></button>` +
          (cntNew > 0 ? `<button type="button" class="bh-flag-chip" data-bhnew-clear="1" title="Dismiss New badges until next refresh">&times; Clear</button>` : '')
        : '') +
    `</div>`;
}

function filteredBhGroups() {
  if (!state.bh) return [];
  const q = state.bhSearch.trim().toLowerCase();
  const sched = computeScheduledCounts(state.rows);
  const nowMs = Date.now();
  const list = state.bh.groups.filter((g) => {
    if (state.bhThickness !== 'ALL' && g.thickness !== state.bhThickness) return false;
    if (state.bhPriority === 'priority' && g.priorityKind === 'last') return false;
    if (state.bhPriority === 'last' && g.priorityKind !== 'last') return false;
    if (state.bhRoute === 'HTC' && !isGroupHtc(g)) return false;
    if (state.bhRoute === 'NON_HTC' && isGroupHtc(g)) return false;
    if (state.bhDueRisk && !isGroupPromiseAtRisk(g, nowMs, 7)) return false;
    if (state.bhUnderheatOnly && !isUnderheatGroup(g)) return false;
    if (state.bhNewOnly && !state.bhNewKeys.has(g.key)) return false;
    const used = sched.get(g.key) || 0;
    const maxH = Math.max(0, Number(g.heats) || 0);
    if (state.bhStatus === 'inseq' && used === 0) return false;
    if (state.bhStatus === 'remaining' && used >= maxH) return false;
    if (state.bhStatus === 'full' && !(maxH > 0 && used >= maxH)) return false;
    if (!q) return true;
    const hay = [
      g.thickness, g.width, g.castingGrade,
      ...g.customers,
      ...g.rows.map((r) => `${r.campaignPlanNo} ${r.soNo} ${r.externalGrade} ${r.soThickness} ${r.soWidth}`),
    ].join(' ').toLowerCase();
    return hay.includes(q);
  });

  if (state.bhSort === 'pivot') {
    list.sort((a, b) =>
      (a.thicknessNum - b.thicknessNum) || (a.widthNum - b.widthNum) || a.castingGrade.localeCompare(b.castingGrade)
    );
  } else if (state.bhSort === 'heats') {
    list.sort((a, b) => b.heats - a.heats || b.balanceMt - a.balanceMt);
  } else if (state.bhSort === 'mt') {
    list.sort((a, b) => b.balanceMt - a.balanceMt);
  } else if (state.bhSort === 'remaining') {
    list.sort((a, b) => {
      const ra = Math.max(0, a.heats - (sched.get(a.key) || 0));
      const rb = Math.max(0, b.heats - (sched.get(b.key) || 0));
      return rb - ra || a.sortDt - b.sortDt;
    });
  } else {
    list.sort((a, b) => a.sortDt - b.sortDt || a.thicknessNum - b.thicknessNum || a.widthNum - b.widthNum);
  }
  return list;
}

function renderBalanceHeat() {
  const body = $('bhBody');
  if (!state.bh) return;
  const groups = filteredBhGroups();
  if (!groups.length) {
    body.innerHTML = `<div class="caster-empty">No open Balance Heat groups match the current filter.</div>`;
    return;
  }
  const schedDetails = computeScheduledDetails(state.rows);
  const allVisibleSelected = groups.length > 0 && groups.every((g) => state.bhSelectedGroups.has(g.key));
  const someVisibleSelected = groups.some((g) => state.bhSelectedGroups.has(g.key));

  const html = [
    `<table class="bh-table">`,
    `<colgroup>`,
    `<col style="width:26px;">`,
    `<col style="width:20px;">`,
    `<col style="width:36px;">`,
    `<col style="width:60px;">`,
    `<col>`,
    `<col style="width:66px;">`,
    `<col style="width:58px;">`,
    `<col style="width:94px;">`,
    `<col style="width:84px;">`,
    `<col style="width:100px;">`,
    `</colgroup>`,
    `<thead><tr>`,
    `<th class="center"><input type="checkbox" class="cs-check" id="bhSelectAll" aria-label="Select all visible groups"${allVisibleSelected ? ' checked' : ''}></th>`,
    `<th><span class="sr-only">Expand</span></th>`,
    `<th>Thk</th>`,
    `<th>Width</th>`,
    `<th>Grade Casting</th>`,
    `<th class="num">MT</th>`,
    `<th class="num">Slabs</th>`,
    `<th class="num col-heats">Heats</th>`,
    `<th class="col-created" title="Oldest slab Created On date in each group">Created</th>`,
    `<th class="center">Add</th>`,
    `</tr></thead><tbody>`,
  ];

  const isPivotView = state.bhSort === 'pivot';
  const bhNowMs = Date.now();
  let grandMt = 0;
  let grandSlabs = 0;
  let grandUsed = 0;
  let grandHeatsSum = 0;

  const renderGroupRow = (g) => {
    const isExp = state.bhExpanded.has(g.key);
    const isSel = state.bhSelectedGroups.has(g.key);
    const { maxHeats, inSeq: used, committedCount, uncastedInSeq, remaining: rem, stageCounts, slots } = getGroupCapInfo(g, schedDetails);
    grandMt += g.balanceMt;
    grandSlabs += g.balanceSlabs;
    grandUsed += used;
    grandHeatsSum += maxHeats;
    const pct = maxHeats > 0 ? Math.min(100, Math.round((used / maxHeats) * 100)) : (used > 0 ? 100 : 0);
    const hasActiveStage = (stageCounts['under-vd'] || 0) > 0 || (stageCounts['under-tapping'] || 0) > 0;
    const isAllCasted = used > 0 && stageCounts.casted === used && !hasActiveStage && (stageCounts.planned || 0) === 0;
    const isOver = used > maxHeats;
    const isFull = maxHeats > 0 && used === maxHeats;
    const isInSeqOnly = used > 0 && !hasActiveStage && !isAllCasted;
    const isUnderheat = isUnderheatGroup(g);
    const isNewGroup = state.bhNewKeys.has(g.key);
    const statusCls = [
      hasActiveStage
        ? ' is-active'
        : isAllCasted
          ? ' is-complete'
          : isOver
            ? ' is-over'
            : isInSeqOnly
              ? ' is-inseq'
              : '',
      isUnderheat ? ' is-underheat' : '',
    ].join('');
    const slotIds = slots.map((s) => s.id).join(',');
    const stageSummaryLong = formatStageSummary(stageCounts);
    const stageSummaryShort = formatStageSummary(stageCounts, { short: true });
    const slotTip = slots.length
      ? `${stageSummaryLong ? `${stageSummaryLong} — ` : ''}In sequence: ${slots.map((s) => `${s.seq || 'Heat'} (R${s.rowNum ?? s.idx + 1} · ${s.stageLabel}${s.castStart ? ` · ${s.castStart}` : ''})`).join(', ')}${committedCount ? ` · ${committedCount} active/casted excluded from open BH cap` : ''} — click to jump`
      : '';
    const wHex = widthColorFor(g.width);
    const agedPri = getAgedGroupPriorities(g, bhNowMs, 1);
    const priBadge = agedPri.show
      ? ` <span class="bh-badge pri" title="Priority (${esc(agedPri.labels.join(', '))}) · oldest ${esc(agedPri.oldestDate)} (&gt;1 mo old)">PRI</span>`
      : g.priorityKind === 'last'
        ? ` <span class="bh-badge last">LAS</span>`
        : '';
    const newBadge = isNewGroup
      ? ` <span class="bh-badge new" title="New heat group added in last Balance Heat refresh">New</span>`
      : '';
    const underheatBadge = isUnderheat
      ? ` <span class="bh-badge underheat" title="Underheat quantity (${Math.round(g.balanceMt)} MT &lt; ${UNDERHEAT_GROUP_MT_THRESHOLD} MT)">Underheat</span>`
      : '';
    const seqPillCls = hasActiveStage ? 'stage-vd' : isAllCasted ? 'done' : isOver ? 'over' : '';
    const seqPillText = `${used}/${maxHeats}`;
    const schedBadge = used > 0
      ? `<button type="button" class="bh-seq-pill ${seqPillCls}" data-jump-ids="${esc(slotIds)}" title="${esc(slotTip)}"><span class="bh-seq-dot" aria-hidden="true"></span>${seqPillText}</button>`
      : '';

    const inlineStagePills = [];
    if (used > 0) {
      const idsByStage = (st) => slots.filter((s) => s.stage === st).map((s) => s.id).join(',');
      if (stageCounts.casted > 0) {
        inlineStagePills.push(`<button type="button" class="bh-mini-pill cast" data-jump-ids="${esc(idsByStage('casted'))}" title="Jump to Casted heat(s)">${stageCounts.casted} Casted</button>`);
      }
      if (stageCounts['under-vd'] > 0) {
        inlineStagePills.push(`<button type="button" class="bh-mini-pill active" data-jump-ids="${esc(idsByStage('under-vd'))}" title="Jump to Under VD heat(s)">${stageCounts['under-vd']} VD</button>`);
      }
      if (stageCounts['under-tapping'] > 0) {
        inlineStagePills.push(`<button type="button" class="bh-mini-pill active" data-jump-ids="${esc(idsByStage('under-tapping'))}" title="Jump to Under Tapping heat(s)">${stageCounts['under-tapping']} Tap</button>`);
      }
      if (stageCounts.planned > 0) {
        inlineStagePills.push(`<button type="button" class="bh-mini-pill plan" data-jump-ids="${esc(idsByStage('planned'))}" title="Jump to Planned heat(s) in sequence">${stageCounts.planned} In Seq</button>`);
      }
      if (rem > 0) {
        inlineStagePills.push(`<span class="bh-mini-pill free" title="Unscheduled heat(s) remaining in Balance Heat">${rem} Free</span>`);
      }
    }
    const inlinePillsHtml = inlineStagePills.length
      ? `<div class="bh-row-stage-pills">${inlineStagePills.join('')}</div>`
      : '';

    const cntVal = getGroupCount(g.key);
    const willExceedOnInc = used + cntVal >= maxHeats;
    const willExceedOnAdd = used + cntVal > maxHeats;
    const capTip = maxHeats === 0
      ? `0 full heats (${Math.round(g.balanceMt)} MT < 115 MT) — adding triggers underheat warning`
      : `Max ${maxHeats} heat${maxHeats === 1 ? '' : 's'} (${Math.round(g.balanceMt)} MT). ${rem} free${stageSummaryShort ? ` (${stageSummaryShort})` : ''}.`;

    html.push(
      `<tr class="bh-group-row${isExp ? ' expanded' : ''}${isSel ? ' selected' : ''}${statusCls}" draggable="true" data-gkey="${esc(g.key)}">`,
      `<td class="center"><input type="checkbox" class="cs-check" data-bh-chk="${esc(g.key)}" aria-label="Select ${esc(g.thickness)}x${esc(g.width)} ${esc(g.castingGrade)}"${isSel ? ' checked' : ''}></td>`,
      `<td class="center"><button type="button" class="bh-expand-btn" data-toggle="${esc(g.key)}" aria-expanded="${isExp}" aria-label="Toggle details for ${esc(g.thickness)}x${esc(g.width)} ${esc(g.castingGrade)}"><span class="bh-chevron" aria-hidden="true">&#9654;</span></button></td>`,
      `<td class="mono">${esc(g.thickness)}</td>`,
      `<td class="mono"><span class="bh-width-cell"><span class="cs-w-dot" style="background:${esc(wHex)};"></span>${esc(g.widthNum > 0 ? g.widthNum.toLocaleString('en-US') : g.width)}</span></td>`,
      `<td class="bh-grade-cell" title="${esc(g.castingGrade)}${isNewGroup ? ' · New' : ''}${isUnderheat ? ` · Underheat (<${UNDERHEAT_GROUP_MT_THRESHOLD} MT)` : ''}${used > 0 ? ` · ${slotTip}` : ''}${g.customers.length ? ` · ${esc(g.customers.slice(0, 3).join(', '))}` : ''}"><div class="bh-grade-inline"><span class="bh-grade-name">${esc(g.castingGrade)}${newBadge}${underheatBadge}${priBadge} <span class="cs-panel-meta">(${g.rowCount})</span></span>${inlinePillsHtml}</div></td>`,
      `<td class="num mono">${Math.round(g.balanceMt).toLocaleString('en-US')}</td>`,
      `<td class="num mono">${Math.round(g.balanceSlabs)}</td>`,
      `<td class="num mono col-heats"><div class="bh-heat-stack"><div class="bh-heat-wrap"><span class="bh-heat-pill-slot">${schedBadge}</span><span class="bh-heat-num">${g.heats}</span></div>${used > 0 ? `<span class="bh-mini-bar${isAllCasted ? ' done' : ''}"><span style="width:${pct}%${hasActiveStage ? ';background:#eab308;' : isOver ? ';background:var(--warning);' : ''}"></span></span>` : ''}</div></td>`,
      `<td class="mono col-created" title="Oldest slab Created On date">${esc(g.oldestCreatedOn || '—')}</td>`,
      `<td class="center bh-ctrl-cell"><div class="bh-ctrl-wrap" title="${esc(capTip)}">` +
        `<div class="bh-stepper${willExceedOnAdd ? ' is-at-cap' : ''}">` +
          `<button type="button" class="bh-step-btn dec" data-step-dec="${esc(g.key)}" aria-label="Decrease heats"${cntVal <= 1 ? ' disabled' : ''}>${SVG_ICONS.minus}</button>` +
          `<input type="number" class="bh-count-input mono" data-cnt="${esc(g.key)}" min="1" max="20" value="${cntVal}" aria-label="Heats to add (max ${maxHeats})">` +
          `<button type="button" class="bh-step-btn inc${willExceedOnInc ? ' at-cap' : ''}" data-step-inc="${esc(g.key)}" aria-label="Increase heats"${willExceedOnInc ? ' title="Exceeds available Balance Heat — triggers underheat warning"' : ''}>${SVG_ICONS.plus}</button>` +
        `</div>` +
        `<button type="button" class="bh-add-btn${willExceedOnAdd ? ' is-cap-warn' : ''}" data-add-group="${esc(g.key)}" title="${willExceedOnAdd ? 'Underheat warning — exceeds max heats' : 'Append to Slab Caster'}" aria-label="Add ${cntVal} heat${cntVal === 1 ? '' : 's'}">${SVG_ICONS.arrowRight}</button>` +
      `</div></td>`,
      `</tr>`
    );

    if (isExp) {
      const custLabel = `${g.customers.length} customer${g.customers.length === 1 ? '' : 's'}`;
      const routeLabel = g.routes.length ? g.routes.join(' / ') : 'Route —';
      const inSeqStrip = slots.length
        ? `<div class="bh-inseq-strip"><strong>In sequence (${slots.length}${stageSummaryLong ? ` · ${stageSummaryLong}` : ''}):</strong>` +
          slots.map((s) => {
            const cls = stagePillClass(s.stage, seqPillCls);
            return `<button type="button" class="bh-seq-pill ${cls}" data-jump-ids="${esc(s.id)}" title="Click to jump to Row ${s.rowNum ?? s.idx + 1} (Sheet Row ${s.sheetRow} · ${esc(s.stageLabel)})">${esc(s.seq || 'Heat')} &middot; R${s.rowNum ?? s.idx + 1} &middot; ${esc(s.stageLabel)}${s.castStart ? ` &middot; ${esc(s.castStart)}` : ''}</button>`;
          }).join('') + `</div>`
        : '';
      const buckets = g.heatBuckets || [];
      const bucketStrip = buckets.length
        ? `<div class="bh-heat-plan-strip"><span style="font-weight:600;color:var(--mute);">Tentative heats (priority first @ 230 MT):</span>` +
          buckets.map((b) => {
            const matchedSlot = slots[b.heatNo - 1];
            const cls = [
              'bh-bucket-pill',
              matchedSlot ? 'in-seq' : '',
              b.priorityCount > 0 ? 'has-pri' : '',
            ].filter(Boolean).join(' ');
            const tip = [
              `Tentative Heat ${b.label}: ~${Math.round(b.mt)} MT`,
              b.orderType ? `Order: ${b.orderType}` : 'Order: —',
              b.bay ? `Bay: ${b.bay}` : '',
              b.priorityCount ? `${b.priorityCount} priority line(s)` : '',
              matchedSlot ? `Matched seq slot: ${matchedSlot.seq || `R${matchedSlot.rowNum ?? matchedSlot.idx + 1}`}` : 'Not yet in sequence',
            ].filter(Boolean).join(' · ');
            const shortMeta = [b.orderType, b.bay ? (b.bay === 'AB BAY' ? 'AB' : 'SL') : ''].filter(Boolean).join('·');
            return `<span class="${cls}" title="${esc(tip)}">${esc(b.label)} &middot; ${Math.round(b.mt)} MT${shortMeta ? ` &middot; ${esc(shortMeta)}` : ''}${b.priorityCount ? ` &middot; ${b.priorityCount}P` : ''}${matchedSlot ? ` &middot; ${esc(matchedSlot.seq || `R${matchedSlot.rowNum ?? matchedSlot.idx + 1}`)}` : ''}</span>`;
          }).join('') + `</div>`
        : '';
      html.push(
        `<tr class="bh-detail-row"><td colspan="10"><div class="bh-detail-wrap">`,
        inSeqStrip,
        bucketStrip,
        `<div class="bh-detail-meta">`,
        `<span class="bh-badge">${esc(g.thickness)} × ${esc(g.width)}</span>`,
        `<span class="bh-badge">${esc(g.castingGrade)}</span>`,
        `<span class="bh-badge">${esc(routeLabel)}</span>`,
        `<span class="bh-badge">${custLabel}</span>`,
        `<span class="bh-badge mono">Exact ${g.exactHeats.toFixed(2)} heats (@ 230 MT)</span>`,
        `<span class="bh-badge mono">Plate ${g.balPlateMt.toFixed(1)} MT</span>`,
        `<span class="cs-panel-meta">Sorted: Priority first, then oldest Created On</span>`,
        `</div>`,
        `<div class="bh-subtable-scroll"><table class="bh-subtable"><thead><tr>`,
        `<th class="bh-sticky-1"><span class="sr-only">Select</span></th>`,
        `<th class="bh-sticky-2">Add</th>`,
        `<th>Status</th><th>Heat</th><th>Priority</th><th>Campaign</th><th>Sr</th><th>SO / Item</th><th>Customer</th><th>Bal Slabs</th><th>Bal MT</th><th>Plate MT</th><th>Slab L</th><th>SO T×W</th><th>Plate L</th><th>Ratio</th><th>Yield%</th><th>Supply Cond.</th><th>UT</th><th>Route</th><th>Line</th><th>Promise</th><th>Created</th><th>Trf Bal</th><th>Remarks</th><th>All</th>`,
        `</tr></thead><tbody>`
      );
      let prevHeatNo = null;
      for (const r of g.rows) {
        const rk = `${g.key}::${r.rowId}`;
        const rSel = state.bhSelectedRows.has(rk);
        const rSlots = schedDetails.byRowId.get(r.rowId) || [];
        const hStart = r.tentativeHeatStart || 1;
        const hLabel = r.tentativeHeatLabel || `1/${Math.max(1, g.heats)}`;
        const isBoundary = prevHeatNo !== null && hStart !== prevHeatNo;
        prevHeatNo = hStart;
        const isHeatScheduled = hStart <= used;
        const slotCls = [
          'bh-slot-tag',
          r.tentativeIsUnderheat ? 'under' : (r.tentativeIsSpan ? 'span' : (isHeatScheduled ? 'scheduled' : '')),
        ].filter(Boolean).join(' ');
        const heatTip = `Tentative heat ${hLabel} (cumulative ${Math.round(r.tentativeCumStartMt || 0)}–${Math.round(r.tentativeCumEndMt || 0)} MT @ 230 MT/heat)${r.tentativeIsSpan ? ' — straddles 230 MT heat boundary' : ''}${isHeatScheduled ? ' · corresponding heat slot already in sequence' : ''}`;
        const priCell = r.priority
          ? (r.priorityKind === 'priority'
            ? `<span class="bh-badge pri">${esc(r.priority)}</span>`
            : r.priorityKind === 'last'
              ? `<span class="bh-badge last">${esc(r.priority)}</span>`
              : esc(r.priority))
          : `<span class="cs-panel-meta">—</span>`;
        const grpBadgeCls = stageCounts.casted === used && used > 0
          ? 'stage-cast'
          : stageCounts['under-vd'] > 0
            ? 'stage-vd'
            : stageCounts['under-tapping'] > 0
              ? 'stage-tap'
              : 'sched';
        const statusCell = rSlots.length
          ? rSlots.map((s) => `<button type="button" class="bh-seq-pill ${stagePillClass(s.stage, 'done')}" data-jump-ids="${esc(s.id)}" title="Jump to Row ${s.rowNum ?? s.idx + 1} (Sheet Row ${s.sheetRow} · ${esc(s.stageLabel)})">${esc(s.seq || `R${s.rowNum ?? s.idx + 1}`)} &middot; ${esc(s.stageLabel)}</button>`).join(' ')
          : (used > 0 ? `<span class="bh-badge ${grpBadgeCls}" title="Group has ${used}/${maxHeats} heats in sequence (${esc(stageSummaryLong)})">Grp ${used}/${maxHeats}${stageSummaryShort && committedCount > 0 ? ` · ${esc(stageSummaryShort)}` : ''}</span>` : `<span class="cs-panel-meta">Open</span>`);
        const negTrf = cleanNum(r.transferBalToPm) < 0 ? ' class="neg mono"' : ' class="mono"';
        const remarks = [r.ppcRemark, r.qcRemark, r.slabDesignRemarks, r.chargingRemarks !== '0' ? r.chargingRemarks : '']
          .filter(Boolean).join(' · ');
        html.push(
          `<tr class="bh-item-row${rSel ? ' selected' : ''}${isBoundary ? ' heat-boundary' : ''}" draggable="true" data-gkey="${esc(g.key)}" data-rid="${esc(r.rowId)}">`,
          `<td class="bh-sticky-1"><input type="checkbox" class="cs-check" data-bh-rchk="${esc(rk)}" aria-label="Select SO ${esc(r.soNo)}"${rSel ? ' checked' : ''}></td>`,
          `<td class="bh-sticky-2"><button type="button" class="bh-add-btn is-detail${uncastedInSeq >= maxHeats ? ' is-cap-warn' : ''}" data-add-row="${esc(g.key)}" data-rid="${esc(r.rowId)}" title="Append as 1 heat">${SVG_ICONS.plus}</button></td>`,
          `<td>${statusCell}</td>`,
          `<td><span class="${slotCls}" title="${esc(heatTip)}">${esc(hLabel)}</span></td>`,
          `<td>${priCell}</td>`,
          `<td class="mono">${esc(r.campaignPlanNo || '—')}</td>`,
          `<td class="mono">${esc(r.serialNo || '—')}</td>`,
          `<td class="mono">${esc(r.soNo)}${r.soItem ? `/${esc(r.soItem)}` : ''}</td>`,
          `<td title="${esc(r.customer)}">${esc((r.customer || '—').slice(0, 26))}</td>`,
          `<td class="mono">${r.balanceSlabs}</td>`,
          `<td class="mono">${r.balanceMt.toFixed(2)}</td>`,
          `<td class="mono">${r.balPlateMt.toFixed(2)}</td>`,
          `<td class="mono">${esc(r.slabLength || '—')}</td>`,
          `<td class="mono">${esc(r.soThickness)}×${esc(r.soWidth)}</td>`,
          `<td class="mono">${esc(r.plateLength || '—')}</td>`,
          `<td class="mono">${esc(r.ratio || '—')}</td>`,
          `<td class="mono">${esc(r.yieldPct || '—')}</td>`,
          `<td>${esc(r.supplyCondition || '—')}</td>`,
          `<td>${esc(r.levelOfUt || '—')}</td>`,
          `<td>${esc(r.processRoute || '—')}</td>`,
          `<td>${esc(r.line || '—')}</td>`,
          `<td class="mono">${esc(r.promiseDate || '—')}</td>`,
          `<td class="mono">${esc(r.createdOn || '—')}</td>`,
          `<td${negTrf}>${esc(r.transferBalToPm || '—')}</td>`,
          `<td title="${esc(remarks)}">${esc(remarks.slice(0, 32) || '—')}</td>`,
          `<td><button type="button" class="cs-btn sm" data-inspect-row="${esc(g.key)}" data-rid="${esc(r.rowId)}">90</button></td>`,
          `</tr>`
        );
      }
      html.push(`</tbody></table></div></div></td></tr>`);
    }
  };

  if (isPivotView) {
    // Group into distinct thickness sections (200, 260, 300...) with PIVOT-style subtotals!
    const byThk = new Map();
    for (const g of groups) {
      const tk = g.thickness || '—';
      if (!byThk.has(tk)) byThk.set(tk, []);
      byThk.get(tk).push(g);
    }
    const sortedThks = [...byThk.entries()].sort((a, b) => cleanNum(a[0]) - cleanNum(b[0]));
    for (const [tk, list] of sortedThks) {
      const subMt = list.reduce((a, x) => a + x.balanceMt, 0);
      const subSlabs = list.reduce((a, x) => a + x.balanceSlabs, 0);
      const subHeatsPivot = Math.round(subMt / 230); // Matches Google Sheets PIVOT formula
      const subUsed = list.reduce((a, x) => a + (schedDetails.byGroup.get(x.key)?.count || 0), 0);
      const subOldest = list.reduce((best, x) => (!best || (x.sortDt && x.sortDt < best.sortDt) ? x : best), null)?.oldestCreatedOn || '—';
      html.push(
        `<tr class="bh-sec-hdr"><td colspan="10">${esc(tk)} mm section &middot; ${list.length} group${list.length === 1 ? '' : 's'} &middot; ${Math.round(subMt).toLocaleString('en-US')} MT &middot; ${subHeatsPivot} heat${subHeatsPivot === 1 ? '' : 's'}${subUsed ? ` &middot; ${subUsed} in seq` : ''}</td></tr>`
      );
      for (const g of list) renderGroupRow(g);
      html.push(
        `<tr class="bh-subtotal-row">` +
        `<td colspan="5" style="padding-left:10px;">${esc(tk)} Total</td>` +
        `<td class="num mono">${Math.round(subMt).toLocaleString('en-US')}</td>` +
        `<td class="num mono">${Math.round(subSlabs).toLocaleString('en-US')}</td>` +
        `<td class="num mono col-heats"><div class="bh-heat-wrap"><span class="bh-heat-pill-slot">${subUsed ? `<span class="bh-badge ${subUsed >= subHeatsPivot ? 'done' : 'sched'}">${subUsed}/${subHeatsPivot}</span>` : ''}</span><span class="bh-heat-num">${subHeatsPivot}</span></div></td>` +
        `<td class="mono col-created" title="Oldest slab Created On date in ${esc(tk)} mm section">${esc(subOldest)}</td>` +
        `<td></td>` +
        `</tr>`
      );
    }
  } else {
    for (const g of groups) renderGroupRow(g);
  }

  // Grand Total row (matches Google Sheets PIVOT Grand Total: ROUND(SUM(Balance qty) / 230, 0))
  const grandHeatsPivot = Math.round(grandMt / 230);
  const grandOldest = groups.reduce((best, x) => (!best || (x.sortDt && x.sortDt < best.sortDt) ? x : best), null)?.oldestCreatedOn || '—';
  html.push(
    `<tr class="bh-grand-row">` +
    `<td colspan="5" style="padding-left:10px;">Grand Total (${groups.length} group${groups.length === 1 ? '' : 's'})</td>` +
    `<td class="num mono">${Math.round(grandMt).toLocaleString('en-US')}</td>` +
    `<td class="num mono">${Math.round(grandSlabs).toLocaleString('en-US')}</td>` +
    `<td class="num mono col-heats"><div class="bh-heat-wrap"><span class="bh-heat-pill-slot">${grandUsed ? `<span class="bh-badge ${grandUsed >= grandHeatsPivot ? 'done' : 'sched'}">${grandUsed}/${grandHeatsPivot}</span>` : ''}</span><span class="bh-heat-num">${grandHeatsPivot}</span></div></td>` +
    `<td class="mono col-created" title="Oldest slab Created On date across all visible groups">${esc(grandOldest)}</td>` +
    `<td></td>` +
    `</tr>`
  );
  html.push(`</tbody></table>`);
  body.innerHTML = html.join('');
  const selAll = $('bhSelectAll');
  if (selAll) selAll.indeterminate = !allVisibleSelected && someVisibleSelected;
}

function renderCaster() {
  $('casterBanner').textContent = state.bannerText || 'SLAB CASTER';
  const allSel = state.rows.length > 0 && state.rows.every((r) => state.casterSelected.has(r.id));
  const someSel = state.rows.some((r) => state.casterSelected.has(r.id));
  const hdr = $('casterHeaderRow');
  hdr.innerHTML =
    `<th class="th-act" title="Select all rows (Shift+click for range)"><div class="th-act-inner">` +
    `<input type="checkbox" class="cs-check" id="casterSelectAll" aria-label="Select all caster rows"${allSel ? ' checked' : ''}>` +
    `<span># &middot; Edit</span></div><span class="c-col-resizer" data-resize-col="act" title="Drag to resize (double-click to reset)"></span></th>` +
    state.headers.map((h, i) => {
      const colKey = COLS[i]?.key || '';
      return `<th>${esc(h)}${colKey ? `<span class="c-col-resizer" data-resize-col="${colKey}" title="Drag to resize (double-click to reset)"></span>` : ''}</th>`;
    }).join('');
  applyCasterColWidths();
  initCasterColResizers();
  const cAll = $('casterSelectAll');
  if (cAll) cAll.indeterminate = !allSel && someSel;

  const tbody = $('casterTbody');
  if (!state.rows.length) {
    tbody.innerHTML = `<tr><td colspan="13" class="caster-empty" style="background:#ffffff;color:#475569;border-bottom:1px solid #000;">No heats scheduled on this tab yet. Drag Balance Heat groups/lines here or click <strong>+ Heat</strong>.</td></tr>`;
    return;
  }

  const alertsMap = detectSequenceAlerts(state.rows);
  const redRanges = computeAlertRanges(state.rows, alertsMap);
  const trailingRootByIdx = new Map();
  for (const rg of redRanges) {
    for (let k = rg.startIdx; k <= rg.endIdx; k++) {
      trailingRootByIdx.set(k, rg.rootIdx);
    }
  }
    const bhAlertsMap = getBhAlertsMap();
    const compatAlertsMap = getCompatAlertsMap();
    const blockTotals = computeBlockStats(state.rows);

  const priSpan = new Array(state.rows.length).fill(1);
  const priSkip = new Array(state.rows.length).fill(false);
  state.priSpanMap = new Map();
  let i = 0;
  while (i < state.rows.length) {
    const r = state.rows[i];
    if (r.kind !== 'heat' || !r.priority) { i++; continue; }
    let j = i + 1;
    while (j < state.rows.length && state.rows[j].kind === 'heat' && state.rows[j].priority === r.priority) {
      priSkip[j] = true;
      j++;
    }
    priSpan[i] = j - i;
    state.priSpanMap.set(i, j - 1);
    i = j;
  }

  const dayCutoff = getDayCutoff();
  const out = [];
  let lastHeatEndStr = '';
  state.rows.forEach((r, idx) => {
    const isSel = state.casterSelected.has(r.id);
    const rowNum = idx + 1;
    const sheetRowNum = idx + 3;
    const isDayCutoff = dayCutoff.hasOverflow && idx === dayCutoff.cutoffIdx - 1;
    const rowAlerts = alertsMap.get(idx) || [];
    const rootAlertIdx = trailingRootByIdx.has(idx) ? trailingRootByIdx.get(idx) : null;
    const isRootAlert = rowAlerts.length > 0;
    const isTrailingAlert = !isRootAlert && rootAlertIdx !== null;
    const bhAlert = bhAlertsMap.get(idx) || null;
    const compatAlert = compatAlertsMap.get(idx) || null;
    const hasRedAlert = isRootAlert || isTrailingAlert;
    const hasBhAlert = Boolean(bhAlert);
    const hasCompatAlert = Boolean(compatAlert);
    const hasAnyAlert = hasRedAlert || hasBhAlert || hasCompatAlert;
    const clickAlertIdx = isTrailingAlert ? rootAlertIdx : idx;
    const tipParts = [
      ...rowAlerts.map((a) => a.message),
      ...(isTrailingAlert ? [`Follows sequence alert on Row ${rootAlertIdx + 1}`] : []),
      ...(compatAlert ? [compatAlert.message] : []),
      ...(bhAlert ? [bhAlert.message] : []),
    ];
    const alertTip = hasAnyAlert ? `${tipParts.join(' · ')} — click for fixes` : '';
    const alertIconBtn = hasAnyAlert
      ? `<button type="button" class="c-alert-btn${hasRedAlert ? (isTrailingAlert ? ' trailing' : '') : ' amber'}" data-alert-row="${clickAlertIdx}" title="${esc(alertTip)}" aria-label="Alert on row ${rowNum}">${SVG_ICONS.warn}</button>`
      : '';
    const heatStage = getHeatStage(r);
    const stageDot = heatStage && heatStage !== 'planned'
      ? `<span class="c-stage-dot ${heatStage}" title="${esc(HEAT_STAGE_LABELS[heatStage])}" aria-label="${esc(HEAT_STAGE_LABELS[heatStage])}"></span>`
      : '';
    const dayTag = isDayCutoff
      ? `<span class="caster-day-tag" title="End of 24h casting day (${esc(dayCutoff.endTime)} &rarr; ${esc(dayCutoff.endTime)}, row ${dayCutoff.cutoffIdx}) — rows below carry over when creating a new day sheet">${dayCutoff.cutoffIdx}</span>`
      : '';
    const actCell =
      `<td class="caster-act-cell"><div class="caster-act-inner">` +
      `<div class="caster-act-left">` +
      `<input type="checkbox" class="cs-check" data-c-chk="${idx}" aria-label="Select row ${rowNum}"${isSel ? ' checked' : ''}>` +
      `<span class="caster-rownum" title="Row ${rowNum} (Google Sheet row ${sheetRowNum})${heatStage ? ` · ${HEAT_STAGE_LABELS[heatStage]}` : ''}${isDayCutoff ? ` · 24h day-end cutoff (${dayCutoff.endTime})` : ''}">${rowNum}</span>${stageDot}${dayTag}` +
      `<button type="button" class="c-act-btn c-drag-handle" title="Drag to reorder (drags all selected)" aria-label="Drag row ${rowNum}">${SVG_ICONS.grip}</button>` +
      (hasAnyAlert ? alertIconBtn : '') +
      `</div>` +
      `<div class="caster-act-right">` +
      `<button type="button" class="c-act-btn" data-move="up" data-idx="${idx}" title="Move up" aria-label="Move row ${rowNum} up"${idx === 0 ? ' disabled' : ''}>${SVG_ICONS.up}</button>` +
      `<button type="button" class="c-act-btn" data-move="down" data-idx="${idx}" title="Move down" aria-label="Move row ${rowNum} down"${idx === state.rows.length - 1 ? ' disabled' : ''}>${SVG_ICONS.down}</button>` +
      `<button type="button" class="c-act-btn" data-palette="${idx}" title="Colors & row actions" aria-label="Colors for row ${rowNum}">${SVG_ICONS.palette}</button>` +
      `<button type="button" class="c-act-btn del" data-del="${idx}" title="Delete row" aria-label="Delete row ${rowNum}">${SVG_ICONS.trash}</button>` +
      `</div></div></td>`;

    if (r.kind === 'break') {
      const bg = r.colors?.B || '#00ff00';
      const ink = inkForHex(bg);
      const isEditing = state.editing?.rowIdx === idx && state.editing?.field === 'breakLabel';
      const nextBlk = blockTotals.get(idx + 1);
      const isSecBrk = isSectionChangeBreak(r);
      const defaultBrkHours = isSecBrk ? 3 : 1;
      const brkStartMin = lastHeatEndStr ? parseHHMM(lastHeatEndStr) : null;
      let brkEndMin = brkStartMin !== null ? (brkStartMin + defaultBrkHours * 60) % 1440 : null;
      let gapMins = defaultBrkHours * 60;
      const nextHeat = state.rows.slice(idx + 1).find((x) => x?.kind === 'heat');
      if (brkStartMin !== null && nextHeat?.castStartPinned && parseHHMM(nextHeat.castStart) !== null) {
        const pinnedMin = parseHHMM(nextHeat.castStart);
        gapMins = ((pinnedMin - brkStartMin) + 1440) % 1440;
        brkEndMin = pinnedMin;
      }
      const brkStartStr = brkStartMin !== null ? formatHHMM(brkStartMin) : '';
      const brkEndStr = brkEndMin !== null ? formatHHMM(brkEndMin) : '';
      if (brkEndStr) lastHeatEndStr = brkEndStr;
      const brkTimeTag = brkStartStr
        ? `${brkStartStr}–${brkEndStr} · ${formatDurationLabel(gapMins)}`
        : formatDurationLabel(gapMins);
      const metaTag = nextBlk
        ? `<span class="brk-meta-tag" title="Cast block summary below this break">Block ${nextBlk.blockIdx}: ${nextBlk.heats}h · ${Math.round(nextBlk.mt)} MT</span>`
        : '';
      const durTag = `<span class="brk-meta-tag" title="Dashboard-only break duration (not synced to Google Sheet)">${esc(brkTimeTag)}</span>`;
      out.push(
        `<tr class="caster-row break-row${isSel ? ' selected' : ''}${isDayCutoff ? ' day-cutoff' : ''}" draggable="true" data-cidx="${idx}">`,
        actCell,
        `<td style="background:#ffffff;color:#000;">${renderCellContent(idx, 'priority', r.priority, 'center', true, null)}</td>`,
        `<td class="brk-cell" colspan="8" style="background:${esc(bg)};color:${ink};">`,
        isEditing
          ? `<input class="caster-cell-input" data-edit-input="1" value="${esc(r.breakLabel || 'BREAK')}" aria-label="Break label">`
          : `<div class="brk-wrap"><button type="button" class="caster-cell-btn bold" style="width:auto;min-width:80px;" data-edit="${idx}" data-field="breakLabel">${esc(r.breakLabel || 'BREAK')}</button>${metaTag}${durTag}</div>`,
        `</td>`,
        `<td style="background:#ffffff;"></td>` +
        `<td style="background:#ffffff;color:#000000;text-align:center;" title="Dashboard-only break start">${esc(brkStartStr)}</td>` +
        `<td style="background:#ffffff;color:#000000;text-align:center;" title="Dashboard-only break end">${esc(brkEndStr)}</td>`,
        `</tr>`
      );
      return;
    }

    if (r.castEnd) lastHeatEndStr = r.castEnd;
    const cells = [];
    for (const c of COLS) {
      if (c.key === 'A' && priSkip[idx]) continue;
      const bg = r.colors?.[c.key] || '#ffffff';
      const ink = inkForHex(bg);
      const rsAttr = (c.key === 'A' && priSpan[idx] > 1) ? ` rowspan="${priSpan[idx]}"` : '';
      const isBold = Boolean(c.bold || (c.key === 'B' && bg !== '#ffffff'));
      const val = r[c.field] ?? '';
      let extraClass = '';
      let extraAttr = '';
      let spanBadge = '';
      if (c.key === 'A') {
        const spanEnd = state.priSpanMap.get(idx) ?? idx;
        let anyPriSel = false;
        for (let k = idx; k <= spanEnd; k++) {
          if (state.priSelected.has(k)) { anyPriSel = true; break; }
        }
        extraClass += ` col-priority${anyPriSel ? ' pri-selected' : ''}`;
        extraAttr = ` data-pri-start="${idx}" data-pri-end="${spanEnd}" style="background:${esc(bg)};--pri-bg:${esc(bg)};color:${ink};" title="Click to edit, drag or Ctrl+click to select multiple & merge"`;
        if (priSpan[idx] > 1) {
          spanBadge = `<span class="pri-span-badge" title="Merged across ${priSpan[idx]} heats">${priSpan[idx]}h</span>`;
        }
      }
      if (c.key === 'K' && r.castStartPinned) {
        extraClass += r.castStartPinSource === 'vd' ? ' is-time-pinned-vd' : ' is-time-pinned';
      }
      const styleAttr = c.key === 'A' ? '' : ` style="background:${esc(bg)};color:${ink};"`;
      cells.push(
        `<td${rsAttr} data-col="${c.key}" class="${extraClass.trim()}"${extraAttr}${styleAttr}>${renderCellContent(idx, c.field, val, c.align, isBold, c.list)}${spanBadge}</td>`
      );
    }
    out.push(`<tr class="caster-row${isSel ? ' selected' : ''}${isDayCutoff ? ' day-cutoff' : ''}" draggable="true" data-cidx="${idx}"${hasAnyAlert ? ` title="${esc(alertTip)}"` : ''}>${actCell}${cells.join('')}</tr>`);
  });
  tbody.innerHTML = out.join('');

  if (state.editing) {
    const inp = tbody.querySelector('[data-edit-input="1"]');
    if (inp) {
      inp.focus();
      inp.select();
      if (inp.dataset.orderInput === '1') openOrderDropdown(inp, state.editing.rowIdx);
    }
  } else {
    closeOrderDropdown();
  }

  renderAlertOverlayFrames(redRanges, bhAlertsMap, trailingRootByIdx);
}

function renderAlertOverlayFrames(redRanges, bhAlertsMap, trailingRootByIdx) {
  const frame = document.querySelector('.caster-sheet-frame');
  if (!frame) return;
  let layer = frame.querySelector('.cs-alert-overlay-layer');
  if (!layer) {
    layer = document.createElement('div');
    layer.className = 'cs-alert-overlay-layer';
    frame.appendChild(layer);
  }
  layer.innerHTML = '';
  const frameRect = frame.getBoundingClientRect();

  const placeBox = (startIdx, endIdx, kind) => {
    const trStart = $('casterTbody').querySelector(`[data-cidx="${startIdx}"]`);
    const trEnd = $('casterTbody').querySelector(`[data-cidx="${endIdx}"]`);
    if (!trStart || !trEnd) return;
    const cellB = trStart.querySelector('td[data-col="B"]');
    const cellI = trEnd.querySelector('td[data-col="I"]');
    if (!cellB || !cellI) return;
    const rB = cellB.getBoundingClientRect();
    const rI = cellI.getBoundingClientRect();
    const box = document.createElement('div');
    box.className = `cs-alert-frame${kind === 'amber' ? ' amber' : ''}`;
    box.style.left = `${rB.left - frameRect.left - 1}px`;
    box.style.top = `${rB.top - frameRect.top - 1}px`;
    box.style.width = `${rI.right - rB.left + 2}px`;
    box.style.height = `${rI.bottom - rB.top + 2}px`;
    layer.appendChild(box);
  };

  for (const rg of redRanges) {
    placeBox(rg.startIdx, rg.endIdx, 'red');
  }
  for (const [idx] of bhAlertsMap) {
    if (trailingRootByIdx.has(idx)) continue; // already inside red outer box
    placeBox(idx, idx, 'amber');
  }

  // Interactive hoverable red day-end line adjusted dynamically to 24h casting day (22:00 -> 22:00).
  const dayCutoff = getDayCutoff();
  if (dayCutoff.hasOverflow && dayCutoff.cutoffIdx > 0) {
    const cutRowIdx = dayCutoff.cutoffIdx - 1;
    const trCut = $('casterTbody').querySelector(`[data-cidx="${cutRowIdx}"]`);
    if (trCut) {
      const rCut = trCut.getBoundingClientRect();
      const overflowCount = Math.max(0, state.rows.length - dayCutoff.cutoffIdx);
      const nextTitle = suggestNextDateTitle(state.currentTab?.title || '');
      const existingNext = state.tabs.find((t) => t.title === nextTitle);
      const line = document.createElement('div');
      line.className = 'cs-day-cutoff-line';
      line.style.top = `${rCut.bottom - frameRect.top - 7}px`;
      line.style.width = `${frame.scrollWidth}px`;
      const daySpanTxt = dayCutoff.dynamic ? ` (${dayCutoff.endTime}→${dayCutoff.endTime})` : '';
      line.innerHTML =
        `<div class="cs-day-cutoff-tip" role="tooltip">` +
          `<span>Day end · R${dayCutoff.cutoffIdx}${esc(daySpanTxt)} · ${overflowCount} row${overflowCount === 1 ? '' : 's'} below</span>` +
          `<button type="button" class="cs-btn sm primary" data-move-overflow="1">${existingNext ? `Move to ${esc(nextTitle)}` : `New day ${esc(nextTitle)}`} &rarr;</button>` +
        `</div>`;
      line.addEventListener('click', (ev) => {
        if (ev.target.closest('[data-move-overflow]') || ev.target === line) {
          ev.stopPropagation();
          openMoveOverflowModal();
        }
      });
      layer.appendChild(line);
    }
  }
}

function openMoveOverflowModal() {
  const dayCutoff = getDayCutoff();
  const overflowRows = dayCutoff.hasOverflow ? state.rows.slice(dayCutoff.cutoffIdx) : [];
  if (!overflowRows.length) return;
  const nextTitle = suggestNextDateTitle(state.currentTab?.title || '');
  const existingNext = state.tabs.find((t) => t.title === nextTitle) || null;
  if (!existingNext) {
    openNewTabModal();
    return;
  }
  const srcTitle = state.currentTab?.title || 'current sheet';
  openModal(
    `Move ${overflowRows.length} row${overflowRows.length === 1 ? '' : 's'} to ${nextTitle}`,
    `<div class="cs-form-field">` +
      `<div style="font-size:12.5px;color:var(--text-hi);margin-bottom:8px;">` +
        `Next day's tab <strong>${esc(nextTitle)}</strong> already exists. Rows <strong>${dayCutoff.cutoffIdx + 1}–${state.rows.length}</strong> from <strong>${esc(srcTitle)}</strong> will be inserted at the top of <strong>${esc(nextTitle)}</strong> (dashboard times start at 22:00, never synced to Google Sheet).` +
      `</div>` +
      `<label style="display:flex;align-items:center;gap:7px;cursor:pointer;font-size:12.5px;">` +
        `<input type="checkbox" id="moveOverflowRemoveSrc" checked> Remove rows ${dayCutoff.cutoffIdx + 1}–${state.rows.length} from ${esc(srcTitle)} after moving` +
      `</label>` +
    `</div>`,
    [
      { label: 'Cancel', onClick: (close) => close() },
      {
        label: `Move to ${nextTitle}`,
        primary: true,
        onClick: async (close, backdrop) => {
          const removeFromSrc = backdrop.querySelector('#moveOverflowRemoveSrc').checked;
          const carried = recalculateSequence(cloneRows(overflowRows), {
            autoSeq: true,
            autoTime: true,
            startOffset: 0,
            stepMinutes: 60,
            defaultStartTime: DEFAULT_CAST_START,
            forceStartTime: true,
          });
          setSyncPill('saving', `Moving to ${nextTitle}…`);
          try {
            const getRes = await apiFetch(`/api/sms-grade-plan?gid=${encodeURIComponent(existingNext.sheetId)}`);
            const targetData = await getRes.json().catch(() => ({}));
            if (!getRes.ok) throw new Error(targetData.error || `Load ${nextTitle} failed`);
            const existingTargetRows = Array.isArray(targetData.rows) ? targetData.rows : [];
            const combined = [...carried, ...existingTargetRows];
            const sheetRows = combined.map((r) => ({ ...r, castStart: '', castEnd: '' }));
            const saveRes = await apiFetch('/api/sms-grade-plan', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'save',
                tab: existingNext.title,
                gid: existingNext.sheetId,
                baseHash: targetData.hash,
                force: false,
                rows: sheetRows,
              }),
            });
            const saveData = await saveRes.json().catch(() => ({}));
            if (!saveRes.ok) throw new Error(saveData.error || `Save ${nextTitle} failed (${saveRes.status})`);
            close();
            if (removeFromSrc) {
              commitMutation(cloneRows(state.rows.slice(0, dayCutoff.cutoffIdx)));
            }
            showToast(`Moved ${overflowRows.length} row${overflowRows.length === 1 ? '' : 's'} to ${nextTitle}`, 'success');
          } catch (err) {
            setSyncPill('error', 'Move failed');
            showToast(err.message, 'error');
          }
        },
      },
    ]
  );
}

function closeOrderDropdown() {
  const dd = document.getElementById('csOrderDropdown');
  if (!dd) return;
  dd._cleanup?.();
  dd.remove();
}

function openOrderDropdown(inputEl, rowIdx) {
  closeOrderDropdown();
  const rakes = extractLiveRakes(state.bh?.groups || []);
  const groups = [
    STATIC_ORDER_TYPE_GROUPS[0],
    { group: 'Rakes (live)', isHtc: false, items: rakes },
    STATIC_ORDER_TYPE_GROUPS[1],
  ];

  const dd = document.createElement('div');
  dd.id = 'csOrderDropdown';
  dd.className = 'cs-order-dd';
  dd.setAttribute('role', 'listbox');
  dd.setAttribute('aria-label', 'Order Type suggestions');

  let activeIdx = -1;
  let visibleItems = [];

  const renderOptions = (filterText) => {
    const q = String(filterText || '').trim().toLowerCase();
    visibleItems = [];
    const html = [];
    for (const grp of groups) {
      const matches = grp.items.filter((it) => !q || it.toLowerCase().includes(q));
      if (!matches.length) continue;
      html.push(`<div class="cs-order-dd-grp">${esc(grp.group)}</div>`);
      for (const item of matches) {
        const i = visibleItems.push(item) - 1;
        const dotColor = grp.isHtc ? '#00ffff' : isYellowGoodsOrderType(item) ? '#ffff00' : '#ffffff';
        const dot = `<span class="cs-w-dot" style="background:${dotColor};"></span>`;
        html.push(
          `<button type="button" class="cs-order-dd-item${i === activeIdx ? ' active' : ''}" data-dd-val="${esc(item)}" role="option">${dot}<span>${esc(item)}</span></button>`
        );
      }
    }
    html.push(`<div class="cs-order-dd-hint">Type any custom value &amp; press Enter</div>`);
    dd.innerHTML = html.join('');
  };

  const position = () => {
    const rect = inputEl.getBoundingClientRect();
    const dw = dd.offsetWidth || 210;
    const dh = dd.offsetHeight || 220;
    let left = Math.max(8, Math.min(window.innerWidth - dw - 8, rect.left));
    let top = rect.bottom + 2;
    if (top + dh > window.innerHeight - 10) top = Math.max(8, rect.top - dh - 2);
    dd.style.left = `${left}px`;
    dd.style.top = `${top}px`;
  };

  document.body.appendChild(dd);
  renderOptions('');
  position();

  const onInput = () => {
    activeIdx = -1;
    renderOptions(inputEl.value);
    position();
  };
  const onKey = (ev) => {
    if (ev.key === 'ArrowDown' && visibleItems.length) {
      ev.preventDefault();
      activeIdx = (activeIdx + 1) % visibleItems.length;
      renderOptions(inputEl.value);
    } else if (ev.key === 'ArrowUp' && visibleItems.length) {
      ev.preventDefault();
      activeIdx = (activeIdx - 1 + visibleItems.length) % visibleItems.length;
      renderOptions(inputEl.value);
    } else if (ev.key === 'Enter' && activeIdx >= 0 && visibleItems[activeIdx]) {
      ev.preventDefault();
      ev.stopPropagation();
      const val = visibleItems[activeIdx];
      closeOrderDropdown();
      finishInlineEdit(val);
    }
  };
  // Use pointerdown preventDefault so input focusout doesn't cancel selection!
  dd.addEventListener('pointerdown', (ev) => {
    const btn = ev.target.closest('[data-dd-val]');
    if (!btn) return;
    ev.preventDefault();
    const val = btn.dataset.ddVal;
    closeOrderDropdown();
    finishInlineEdit(val);
  });
  inputEl.addEventListener('input', onInput);
  inputEl.addEventListener('keydown', onKey);
  dd._cleanup = () => {
    inputEl.removeEventListener('input', onInput);
    inputEl.removeEventListener('keydown', onKey);
  };
}

function renderCellContent(rowIdx, field, val, align, bold, listId) {
  if (state.editing?.rowIdx === rowIdx && state.editing?.field === field) {
    if (field === 'orderType') {
      return `<div class="caster-order-input-wrap"><input class="caster-cell-input" data-edit-input="1" data-order-input="1" value="${esc(val)}" aria-label="Edit orderType"></div>`;
    }
    return `<input class="caster-cell-input" data-edit-input="1" value="${esc(val)}"${listId ? ` list="${listId}"` : ''} aria-label="Edit ${esc(field)}">`;
  }
  const cls = `caster-cell-btn${align === 'left' ? ' align-left' : ''}${bold ? ' bold' : ''}`;
  let pinHtml = '';
  if (field === 'castStart') {
    const row = state.rows[rowIdx];
    if (row?.castStartPinned) {
      const isVd = row.castStartPinSource === 'vd';
      const tip = isVd
        ? 'Auto-pinned when VD turned green (nearest 15m). Click to adjust or reset.'
        : 'Pinned start time — rows below cascade from here. Click to adjust or reset.';
      pinHtml = `<span class="c-pin-dot${isVd ? ' vd' : ''}" title="${esc(tip)}" aria-label="${esc(tip)}"><svg viewBox="0 0 16 16" width="10" height="10" fill="currentColor" aria-hidden="true"><path d="M9.8 1.5 14.5 6.2l-1.4 1.4-1.2-.5-3.1 3.1.4 2.1-1.3 1.3-2.5-2.5-3.2 3.2-1-1 3.2-3.2L1.9 7.6l1.3-1.3 2.1.4 3.1-3.1-.5-1.2z"/></svg></span>`;
    }
  }
  return `<button type="button" class="${cls}" data-edit="${rowIdx}" data-field="${field}">${esc(val)}${pinHtml}</button>`;
}

function findGroupAndRow(gkey, rid = null) {
  const g = state.bh?.groups?.find((x) => x.key === gkey);
  if (!g) return { group: null, row: null };
  const row = rid ? g.rows.find((x) => x.rowId === rid) : null;
  return { group: g, row };
}

function buildSelectedBhItems({ useFullHeats = false, useRemainingForDrag = false } = {}) {
  const sched = useRemainingForDrag ? computeUncastedScheduledCounts(state.rows) : null;
  const items = [];
  for (const k of state.bhSelectedGroups) {
    const g = state.bh?.groups?.find((x) => x.key === k);
    if (!g) continue;
    const cnt = useRemainingForDrag
      ? groupDragHeatCount(g, sched)
      : useFullHeats
        ? Math.max(1, g.heats)
        : getGroupCount(k);
    items.push({ gkey: k, rid: null, count: Math.max(1, Math.min(200, cnt)) });
  }
  for (const rk of state.bhSelectedRows) {
    const [gkey, rid] = rk.split('::');
    items.push({ gkey, rid, count: 1 });
  }
  return items;
}

function confirmMoveExistingHeatsModal(matches, targetIndex, { onCutMove, onKeepAndAdd }) {
  const tabTitle = state.currentTab?.title || 'current sheet';
  const movableCount = matches.reduce((sum, m) => sum + m.movableSlots.length, 0);
  const rowsHtml = matches.map((m) => {
    const slotText = m.allSlots
      .map((s) => `${s.seq || 'Heat'} (R${s.rowNum ?? s.idx + 1}${s.stage !== 'planned' ? ` · ${s.stageLabel}` : ''})`)
      .join(', ');
    const stageNote = m.lockedSlots.length && m.movableSlots.length
      ? `${m.movableSlots.length} movable · ${m.lockedSlots.length} active/casted`
      : m.lockedSlots.length
        ? `${m.lockedSlots.length} active/casted (locked)`
        : `${m.movableSlots.length} planned`;
    return `<tr>` +
      `<td class="mono"><strong>${esc(m.group.thickness)}×${esc(m.group.width)}</strong> ${esc(m.group.castingGrade)}</td>` +
      `<td class="mono">${esc(tabTitle)}</td>` +
      `<td class="mono" style="white-space:normal;min-width:150px;">${esc(slotText)}</td>` +
      `<td class="cs-panel-meta">${esc(stageNote)}</td>` +
      `</tr>`;
  }).join('');

  const buttons = [
    { label: 'Cancel', onClick: (close) => close() },
    {
      label: 'Keep & add copy',
      onClick: (close) => {
        close();
        onKeepAndAdd();
      },
    },
  ];
  if (movableCount > 0) {
    buttons.push({
      label: `Cut & move here (${movableCount})`,
      primary: true,
      onClick: (close) => {
        close();
        onCutMove();
      },
    });
  }

  openModal(
    'Heats already planned',
    `<div class="cs-warn-callout">${SVG_ICONS.warn}<div>` +
      (movableCount > 0
        ? `These heats were already planned on <strong>${esc(tabTitle)}</strong>. Do you want to <strong>cut them from their current sequence</strong> and move them to <strong>row ${Math.min(targetIndex + 1, state.rows.length + 1)}</strong>?`
        : `These heats are already on <strong>${esc(tabTitle)}</strong> and are currently <strong>Under VD, Under Tapping, or Casted</strong> (locked from cutting).`) +
    `</div></div>` +
    `<table class="bh-subtable" style="width:100%;margin-top:8px;"><thead><tr>` +
    `<th>Group</th><th>Date</th><th>Existing Sequence(s)</th><th>Status</th>` +
    `</tr></thead><tbody>${rowsHtml}</tbody></table>`,
    buttons
  );
}

function insertBatchFromBh(items, insertIndex, { withBreaks = false, skipWarning = false, skipMovePrompt = false } = {}) {
  if (!items.length) return;
  if (!skipMovePrompt && state.rows.length > 0 && state.bh?.groups) {
    const details = computeScheduledDetails(state.rows);
    const seenKeys = new Set();
    const matches = [];
    for (const it of items) {
      if (!it?.gkey || seenKeys.has(it.gkey)) continue;
      seenKeys.add(it.gkey);
      const entry = details.byGroup.get(it.gkey);
      const group = state.bh.groups.find((g) => g.key === it.gkey);
      if (!entry || !entry.slots?.length || !group) continue;
      const movableSlots = entry.slots.filter((s) => s.stage === 'planned');
      const lockedSlots = entry.slots.filter((s) => s.stage !== 'planned');
      matches.push({
        gkey: it.gkey,
        group,
        allSlots: entry.slots,
        movableSlots,
        lockedSlots,
      });
    }
    if (matches.length > 0) {
      const movableIds = new Set();
      for (const m of matches) {
        const reqCount = items
          .filter((it) => it.gkey === m.gkey)
          .reduce((s, it) => s + Math.max(1, Number(it.count) || 1), 0);
        // Cut up to the requested number of planned heats (keeping any extras untouched).
        m.movableSlots.slice(0, reqCount).forEach((slot) => movableIds.add(slot.id));
      }
      confirmMoveExistingHeatsModal(matches, insertIndex, {
        onCutMove: () => {
          const baseRows = cloneRows(state.rows);
          const cutRows = baseRows.filter((r) => movableIds.has(r.id));
          let removedBefore = 0;
          baseRows.forEach((r, idx) => {
            if (movableIds.has(r.id) && idx < insertIndex) removedBefore++;
          });
          const remaining = baseRows.filter((r) => !movableIds.has(r.id));
          const pos = Math.max(0, Math.min(remaining.length, insertIndex - removedBefore));
          // Re-insert the cut heat rows intact at the new target slot (preserving Order Type/Hydris/etc.)
          // plus insert any remaining un-cut heat count requested.
          let cursor = pos;
          const byGroupCount = new Map();
          items.forEach((it) => {
            byGroupCount.set(it.gkey, (byGroupCount.get(it.gkey) || 0) + Math.max(1, Number(it.count) || 1));
          });
          let cutPlaced = 0;
          const cutByKey = new Map();
          for (const r of cutRows) {
            const k = `${String(r.sec || '').trim()}|${String(r.width || '').trim()}|${String(r.grade || '').trim().toUpperCase()}`;
            if (!cutByKey.has(k)) cutByKey.set(k, []);
            cutByKey.get(k).push(r);
          }
          const matchedGkeys = new Set(matches.map((m) => m.gkey));
          const extraItems = [];
          items.forEach((it, itemIdx) => {
            const { group, row } = findGroupAndRow(it.gkey, it.rid);
            if (!group) return;
            if (withBreaks && itemIdx > 0) {
              remaining.splice(cursor++, 0, createBreakRow('BREAK', '#00ff00'));
            }
            const want = Math.max(1, Math.min(200, Number(it.count) || 1));
            const pool = cutByKey.get(group.key) || [];
            const take = Math.min(want, pool.length);
            for (let i = 0; i < take; i++) {
              remaining.splice(cursor++, 0, pool.shift());
              cutPlaced++;
            }
            if (want > take) {
              if (matchedGkeys.has(group.key)) {
                extraItems.push({ ...it, count: want - take });
              } else {
                for (let i = 0; i < want - take; i++) {
                  remaining.splice(cursor, 0, rowFromBalanceHeat(group, row, remaining, cursor, { tapWeight: state.optTapWeight }));
                  cursor++;
                }
              }
            }
          });
          commitMutation(remaining);
          showToast(
            `Moved ${cutPlaced} heat${cutPlaced === 1 ? '' : 's'} from ${state.currentTab?.title || 'sequence'} to R${pos + 1} (Ctrl+Z to undo)`,
            'success'
          );
          if (extraItems.length > 0) {
            insertBatchFromBh(extraItems, cursor, { withBreaks, skipWarning: false, skipMovePrompt: true });
          }
        },
        onKeepAndAdd: () => {
          insertBatchFromBh(items, insertIndex, { withBreaks, skipWarning, skipMovePrompt: true });
        },
      });
      return;
    }
  }
  if (!skipWarning && state.bh?.groups) {
    const overflows = checkUnderheatOverflow(state.bh.groups, state.rows, items);
    if (overflows.length > 0) {
      confirmUnderheatModal(overflows, () => {
        insertBatchFromBh(items, insertIndex, { withBreaks, skipWarning: true, skipMovePrompt: true });
      });
      return;
    }
  }
  const next = cloneRows(state.rows);
  let pos = Math.max(0, Math.min(next.length, insertIndex));
  let totalAdded = 0;
  items.forEach((it, itemIdx) => {
    const { group, row } = findGroupAndRow(it.gkey, it.rid);
    if (!group) return;
    if (withBreaks && itemIdx > 0) {
      next.splice(pos++, 0, createBreakRow('BREAK', '#00ff00'));
    }
    const n = Math.max(1, Math.min(200, Number(it.count) || 1));
    const currentInSeq = computeUncastedScheduledCounts(next).get(group.key) || 0;
    for (let i = 0; i < n; i++) {
      const bucketIndex = currentInSeq + i;
      next.splice(pos, 0, rowFromBalanceHeat(group, row, next, pos, { tapWeight: state.optTapWeight, bucketIndex }));
      pos++;
      totalAdded++;
    }
  });
  if (totalAdded > 0) {
    commitMutation(next);
    showToast(`Added ${totalAdded} heat${totalAdded === 1 ? '' : 's'} to Slab Caster`, 'success');
  }
}

function moveCasterIndices(indices, insertAt) {
  if (!indices.length) return;
  const next = moveRowIndices(state.rows, indices, insertAt);
  commitMutation(next);
}

function clearBhSelection() {
  state.bhSelectedGroups.clear();
  state.bhSelectedRows.clear();
  state.bhLastGroupKey = null;
  renderBalanceHeat();
  updateSelectionBars();
}

function clearCasterSelection() {
  state.casterSelected.clear();
  state.casterLastId = null;
  renderCaster();
  updateSelectionBars();
}

// Classic Google Sheets 10×8 color grid (80 standard colors).
const GS_COLOR_GRID = [
  '#000000','#434343','#666666','#999999','#b7b7b7','#cccccc','#d9d9d9','#efefef','#f3f3f3','#ffffff',
  '#980000','#ff0000','#ff9900','#ffff00','#00ff00','#00ffff','#4a86e8','#0000ff','#9900ff','#ff00ff',
  '#e6b8af','#f4cccc','#fce5cd','#fff2cc','#d9ead3','#d0e0e3','#c9daf8','#cfe2f3','#d9d2e9','#ead1dc',
  '#dd7e6b','#ea9999','#f9cb9c','#ffe599','#b6d7a8','#a2c4c9','#a4c2f4','#9fc5e8','#b4a7d6','#d5a6bd',
  '#cc4125','#e06666','#f6b26b','#ffd966','#93c47d','#76a5af','#6d9eeb','#6fa8dc','#8e7cc3','#c27ba0',
  '#a61c00','#cc0000','#e69138','#f1c232','#6aa84f','#45818e','#3c78d8','#3d85c6','#674ea7','#a64d79',
  '#85200c','#990000','#b45f06','#bf9000','#38761d','#134f5c','#1155cc','#0b5394','#351c75','#741b47',
  '#5b0f00','#660000','#783f04','#7f6000','#274e13','#0c343d','#1c4587','#073763','#20124d','#4c1130',
];

function normalizeHex6(val) {
  let s = String(val || '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(s)) s = s.split('').map((c) => c + c).join('');
  return /^[0-9a-fA-F]{6}$/.test(s) ? `#${s.toLowerCase()}` : null;
}

function closeColorPicker() {
  document.getElementById('csColorPicker')?.remove();
}

function openCustomColorPicker({ label, initialHex, triggerEl, onApply }) {
  closeColorPicker();
  const currentHex = normalizeHex6(initialHex) || '#ffffff';

  const pop = document.createElement('div');
  pop.id = 'csColorPicker';
  pop.className = 'cs-cp-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', `Google Sheets color palette for ${label}`);

  const gridHtml = GS_COLOR_GRID.map((hx) => {
    const sel = hx === currentHex;
    const tick = sel
      ? `<span style="color:${inkForHex(hx)};font-size:11px;font-weight:800;line-height:1;">&#10003;</span>`
      : '';
    return `<button type="button" class="cs-gs-cell${sel ? ' selected' : ''}" style="background:${hx};" data-gs-hex="${hx}" title="${hx.toUpperCase()}" aria-label="Color ${hx}">${tick}</button>`;
  }).join('');

  pop.innerHTML =
    `<div class="cs-cp-hd"><span>Color &middot; ${esc(label)}</span>` +
    `<button type="button" class="cs-alert-close" data-cp-cancel="1" aria-label="Close color picker">&times;</button></div>` +
    `<button type="button" class="cs-gs-reset" data-gs-hex="#ffffff">` +
      `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M8 2s4.5 5 4.5 8a4.5 4.5 0 1 1-9 0C3.5 7 8 2 8 2Z"/><path d="M2 14 14 2"/></svg>` +
      `<span>Reset</span>` +
    `</button>` +
    `<div class="cs-gs-grid" role="listbox" aria-label="Standard colors">${gridHtml}</div>` +
    `<div class="cs-cp-custom-lbl">Custom hex</div>` +
    `<div class="cs-cp-hex-row">` +
      `<div class="cs-cp-preview" id="csCpPreview" style="background:${esc(currentHex)};"></div>` +
      `<input type="text" class="cs-input" id="csCpHexInput" maxlength="7" value="${esc(currentHex.toUpperCase())}" placeholder="#RRGGBB" aria-label="Hex color code">` +
      `<button type="button" class="cs-btn sm primary" id="csCpApplyBtn">Apply</button>` +
    `</div>`;

  document.body.appendChild(pop);
  const rect = triggerEl.getBoundingClientRect();
  const pw = pop.offsetWidth || 256;
  const ph = pop.offsetHeight || 296;
  let left = rect.right + 8;
  if (left + pw > window.innerWidth - 10) left = Math.max(10, rect.left - pw - 8);
  let top = Math.max(10, Math.min(window.innerHeight - ph - 10, rect.top - 40));
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;

  const preview = pop.querySelector('#csCpPreview');
  const hexInput = pop.querySelector('#csCpHexInput');

  hexInput.addEventListener('input', () => {
    const valid = normalizeHex6(hexInput.value);
    if (valid) preview.style.background = valid;
  });
  hexInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      const finalHex = normalizeHex6(hexInput.value) || currentHex;
      closeColorPicker();
      onApply(finalHex);
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      closeColorPicker();
    }
  });

  pop.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-cp-cancel]')) { closeColorPicker(); return; }
    const cell = ev.target.closest('[data-gs-hex]');
    if (cell) {
      const hex = cell.dataset.gsHex;
      closeColorPicker();
      onApply(hex);
      return;
    }
    if (ev.target.closest('#csCpApplyBtn')) {
      const finalHex = normalizeHex6(hexInput.value) || currentHex;
      closeColorPicker();
      onApply(finalHex);
    }
  });
}

function closePopover() {
  closeColorPicker();
  if (state.activePopover) {
    state.activePopover.remove();
    state.activePopover = null;
    if (lastPopoverTrigger && document.contains(lastPopoverTrigger)) {
      lastPopoverTrigger.focus();
    }
    lastPopoverTrigger = null;
  }
}

function openAlertFixPopover(rowIdx, triggerEl) {
  closePopover();
  const alertsMap = detectSequenceAlerts(state.rows);
  const alerts = alertsMap.get(rowIdx) || [];
  const bhAlert = getBhAlertsMap().get(rowIdx) || null;
  const compatAlert = getCompatAlertsMap().get(rowIdx) || null;
  if (!alerts.length && !bhAlert && !compatAlert) return;
  lastPopoverTrigger = triggerEl;

  const pop = document.createElement('div');
  pop.className = `cs-popover cs-alert-popover${!alerts.length && (bhAlert || compatAlert) ? ' amber' : ''}`;
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', `Alert fixes for row ${rowIdx + 1}`);

  const totalCount = alerts.length + (bhAlert ? 1 : 0) + (compatAlert ? 1 : 0);
  const hdLabel = totalCount > 1
    ? `Row ${rowIdx + 1} · ${totalCount} alerts`
    : alerts.length
      ? `Row ${rowIdx + 1} · Sequence alert`
      : compatAlert
        ? `Row ${rowIdx + 1} · Grade compatibility`
        : `Row ${rowIdx + 1} · Balance Heat alert`;

  const fixLookup = [];
  const seqHtml = alerts.map((a) => {
    const buttons = a.fixes.map((fix) => {
      const fi = fixLookup.push(fix) - 1;
      return `<button type="button" class="cs-btn sm" data-apply-fix="${fi}">${esc(fix.label)}</button>`;
    }).join('');
    return (
      `<div class="cs-alert-item">` +
      `<div class="cs-alert-msg">${SVG_ICONS.warn}<span>${esc(a.message)}</span></div>` +
      (buttons ? `<div class="cs-alert-fixes-lbl">Suggested fixes</div><div class="cs-alert-fixes">${buttons}</div>` : '') +
      `</div>`
    );
  }).join('');

  const compatHtml = compatAlert
    ? (() => {
        const breakFix = compatAlert.fixes?.[0];
        const bfi = breakFix ? fixLookup.push(breakFix) - 1 : -1;
        return (
          `<div class="cs-alert-item">` +
          `<div class="cs-alert-msg amber">${SVG_ICONS.warn}<span>${esc(compatAlert.message)}</span></div>` +
          `<div class="cs-alert-fixes-lbl">Acknowledge &amp; remember (or break)</div>` +
          `<div class="cs-alert-fixes">` +
          `<button type="button" class="cs-btn sm primary" data-accept-compat="one">Accept ${esc(compatAlert.fromBase)} &rarr; ${esc(compatAlert.toBase)}</button>` +
          `<button type="button" class="cs-btn sm" data-accept-compat="both">Accept both ways</button>` +
          (bfi >= 0 ? `<button type="button" class="cs-btn sm" data-apply-fix="${bfi}">${esc(breakFix.label)}</button>` : '') +
          `</div></div>`
        );
      })()
    : '';

  const bhHtml = bhAlert
    ? `<div class="cs-alert-item">` +
      `<div class="cs-alert-msg amber">${SVG_ICONS.warn}<span>${esc(bhAlert.message)}</span></div>` +
      `<div class="cs-alert-fixes-lbl">Actions</div>` +
      `<div class="cs-alert-fixes">` +
      (bhAlert.groupKey ? `<button type="button" class="cs-btn sm" data-bh-jump="${esc(bhAlert.groupKey)}">Jump to group</button>` : '') +
      `<button type="button" class="cs-btn sm" data-edit-field="sec">Edit SEC</button>` +
      `<button type="button" class="cs-btn sm" data-edit-field="width">Edit Width</button>` +
      `<button type="button" class="cs-btn sm" data-edit-field="grade">Edit Grade</button>` +
      `<button type="button" class="cs-btn sm" data-dismiss-bh="${esc(state.rows[rowIdx]?.id || '')}">Dismiss</button>` +
      `</div></div>`
    : '';

  pop.innerHTML =
    `<div class="cs-alert-pop-hd"><span>${esc(hdLabel)}</span>` +
    `<button type="button" class="cs-alert-close" data-close-alert="1" aria-label="Close alert popover">&times;</button></div>` +
    seqHtml + compatHtml + bhHtml;

  document.body.appendChild(pop);
  const rect = triggerEl.getBoundingClientRect();
  const pw = pop.offsetWidth || 320;
  const ph = pop.offsetHeight || 160;
  let left = rect.right + 8;
  if (left + pw > window.innerWidth - 10) left = Math.max(10, rect.left - pw - 8);
  let top = rect.top;
  if (top + ph > window.innerHeight - 10) top = Math.max(10, window.innerHeight - ph - 10);
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;

  pop.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-close-alert]')) { closePopover(); return; }
    const fixBtn = ev.target.closest('[data-apply-fix]');
    if (fixBtn) {
      const fix = fixLookup[Number(fixBtn.dataset.applyFix)];
      if (!fix) return;
      closePopover();
      commitMutation(applySequenceFix(state.rows, fix));
      showToast(`Applied fix: ${fix.label} (Ctrl+Z to undo)`, 'success');
      return;
    }
    const acceptCompat = ev.target.closest('[data-accept-compat]');
    if (acceptCompat && compatAlert) {
      const bothWays = acceptCompat.dataset.acceptCompat === 'both';
      closePopover();
      acceptGradeCompatPair(compatAlert.fromBase, compatAlert.toBase, { bothWays });
      return;
    }
    const bhJump = ev.target.closest('[data-bh-jump]');
    if (bhJump) {
      const gk = bhJump.dataset.bhJump;
      closePopover();
      state.bhExpanded.add(gk);
      const ws = $('workspace');
      if (ws.dataset.layout === 'focus-caster') {
        ws.dataset.layout = 'split';
        document.querySelectorAll('[data-layout-btn]').forEach((b) => b.classList.toggle('on', b.dataset.layoutBtn === 'split'));
      }
      if (window.innerWidth <= 1160) {
        ws.dataset.pane = 'bh';
        document.querySelectorAll('[data-pane-btn]').forEach((b) => {
          const on = b.dataset.paneBtn === 'bh';
          b.classList.toggle('active', on);
          b.setAttribute('aria-selected', String(on));
        });
      }
      renderBalanceHeat();
      requestAnimationFrame(() => {
        const tr = $('bhBody').querySelector(`[data-gkey="${CSS.escape(gk)}"]`);
        if (tr) tr.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
      return;
    }
    const editF = ev.target.closest('[data-edit-field]');
    if (editF) {
      const field = editF.dataset.editField;
      closePopover();
      state.editing = { rowIdx, field };
      renderCaster();
      return;
    }
    const dismiss = ev.target.closest('[data-dismiss-bh]');
    if (dismiss) {
      state.bhAlertDismissed.add(dismiss.dataset.dismissBh);
      closePopover();
      updateKpis();
      renderCaster();
    }
  });

  state.activePopover = pop;
  pop.querySelector('button')?.focus();
}

function openColorPopover(targetIndices, triggerEl, { title = 'Row color options', singleRow = true } = {}) {
  closePopover();
  if (!targetIndices.length) return;
  lastPopoverTrigger = triggerEl;
  const primaryRow = state.rows[targetIndices[0]];
  const allBreaks = targetIndices.every((i) => state.rows[i]?.kind === 'break');

  const pop = document.createElement('div');
  pop.className = 'cs-popover';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', title);

  const section = (label, cols, swatches, withPicker = true) =>
    `<div class="cs-swatch-section"><div class="cs-swatch-label">${label}</div><div class="cs-swatch-row">` +
    swatches.map((hex) =>
      `<button type="button" class="cs-swatch" style="background:${hex};" data-set-col="${cols}" data-set-hex="${hex}" title="${hex}" aria-label="Set ${label} to ${hex}"></button>`
    ).join('') +
    (withPicker
      ? `<button type="button" class="cs-swatch cs-swatch-picker" data-open-picker="${cols}" data-picker-label="${esc(label)}" title="Custom color picker…" aria-label="Custom color for ${esc(label)}">` +
          `<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M8 3v10M3 8h10"/></svg>` +
        `</button>`
      : '') +
    `</div></div>`;

  const applyLabel = targetIndices.length > 1 ? ` (${targetIndices.length} rows)` : '';
  if (allBreaks) {
    pop.innerHTML =
      section(`Break bar color${applyLabel}`, 'B,C,D,E,F,G,H,I', BREAK_SWATCHES) +
      (singleRow ? `<div style="display:flex;gap:6px;margin-top:8px;"><button type="button" class="cs-btn sm" data-row-action="insert-heat-below">+ Heat below</button><button type="button" class="cs-btn sm" data-row-action="dup">Duplicate</button></div>` : '');
  } else {
    pop.innerHTML =
      section(`SEQ (B)${applyLabel}`, 'B', SEQ_SWATCHES) +
      section(`WIDTH (D)${applyLabel}`, 'D', WIDTH_SWATCHES) +
      section(`GRADE (E)${applyLabel}`, 'E', ['#ffffff', ...GRADE_PALETTE]) +
      `<div class="cs-gi-grid" aria-label="Route, Order, and Bay colors${applyLabel}">` +
      section(`ROUTE (G)`, 'G', GI_SWATCHES, false) +
      section(`ORDER (H)`, 'H', GI_SWATCHES, false) +
      section(`BAY (I)`, 'I', GI_SWATCHES, false) +
      `</div>` +
      `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;">` +
      `<button type="button" class="cs-btn sm" data-row-action="toggle-gi">Toggle G:I green</button>` +
      (singleRow ? `<button type="button" class="cs-btn sm" data-row-action="insert-break-below">+ Break below</button><button type="button" class="cs-btn sm" data-row-action="dup">Duplicate</button>` : '') +
      `</div>`;
  }

  document.body.appendChild(pop);
  const rect = triggerEl.getBoundingClientRect();
  const pw = pop.offsetWidth || 230;
  const ph = pop.offsetHeight || 220;
  let left = rect.right + 6;
  if (left + pw > window.innerWidth - 10) left = Math.max(10, rect.left - pw - 6);
  let top = rect.top;
  if (top + ph > window.innerHeight - 10) top = Math.max(10, window.innerHeight - ph - 10);
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;

  const applyColorWithPropagation = (cols, hex) => {
    const colorPatch = {};
    for (const c of cols) colorPatch[c] = hex;
    const expandedIndices = expandColorTargetIndices(state.rows, targetIndices, cols);
    commitMutation(applyBulkPatchToIndices(state.rows, expandedIndices, {}, colorPatch), { recalc: false });
    if (expandedIndices.length > targetIndices.length) {
      const kindLbl = cols[0] === 'D' ? 'WIDTH' : cols[0] === 'E' ? 'GRADE' : '';
      showToast(`Applied ${hex.toUpperCase()} to ${expandedIndices.length} matching ${kindLbl} rows (Ctrl+Z to undo)`, 'info');
    }
    closePopover();
  };

  pop.addEventListener('click', (ev) => {
    const pickerBtn = ev.target.closest('[data-open-picker]');
    if (pickerBtn) {
      const cols = pickerBtn.dataset.openPicker.split(',');
      const lbl = pickerBtn.dataset.pickerLabel || 'Color';
      const initHex = primaryRow?.colors?.[cols[0]] || '#ffffff';
      openCustomColorPicker({
        label: lbl,
        initialHex: initHex,
        triggerEl: pickerBtn,
        onApply: (hex) => applyColorWithPropagation(cols, hex),
      });
      return;
    }
    const sw = ev.target.closest('[data-set-hex]');
    if (sw) {
      const cols = sw.dataset.setCol.split(',');
      applyColorWithPropagation(cols, sw.dataset.setHex);
      return;
    }
    const actBtn = ev.target.closest('[data-row-action]');
    if (!actBtn) return;
    const act = actBtn.dataset.rowAction;
    if (act === 'toggle-gi') {
      const isGreen = primaryRow?.colors?.G === '#34a853';
      const target = isGreen ? '#ffffff' : '#34a853';
      commitMutation(applyBulkPatchToIndices(state.rows, targetIndices, {}, { G: target, H: target, I: target }), { recalc: false });
    } else if (act === 'insert-break-below' && singleRow) {
      const next = cloneRows(state.rows);
      next.splice(targetIndices[0] + 1, 0, createBreakRow('BREAK', '#00ff00'));
      commitMutation(next);
    } else if (act === 'insert-heat-below' && singleRow) {
      const next = cloneRows(state.rows);
      next.splice(targetIndices[0] + 1, 0, {
        id: `ht-${Date.now().toString(36)}`,
        kind: 'heat', priority: '', seq: '', sec: '300', width: '2300', grade: '',
        tapWeight: String(state.optTapWeight), route: 'VD', orderType: '', bay: '', hydris: '', castStart: '', castEnd: '',
        colors: defaultColors('heat'),
      });
      commitMutation(next);
    } else if (act === 'dup' && singleRow) {
      const next = cloneRows(state.rows);
      const copy = { ...next[targetIndices[0]], id: `dup-${Date.now().toString(36)}`, colors: { ...next[targetIndices[0]].colors } };
      next.splice(targetIndices[0] + 1, 0, copy);
      commitMutation(next);
    }
    closePopover();
  });

  state.activePopover = pop;
  pop.querySelector('button')?.focus();
}

function openCastStartPopover(rowIdx, triggerEl) {
  closePopover();
  const row = state.rows[rowIdx];
  if (!row || row.kind !== 'heat') return;
  const pop = document.createElement('div');
  pop.className = 'cs-popover cs-time-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Adjust cast start time');
  const isPinned = Boolean(row.castStartPinned);
  const subTxt = isPinned
    ? (row.castStartPinSource === 'vd' ? 'Auto-pinned when VD turned green' : 'Pinned start time (cascades below)')
    : 'Auto-calculated — editing pins a new anchor';
  const curVal = /^\d{2}:\d{2}$/.test(String(row.castStart || '')) ? row.castStart : '22:00';
  pop.innerHTML =
    `<div class="cs-time-pop-hd">` +
      `<div class="cs-time-pop-title">R${rowIdx + 1} &middot; ${esc(row.grade || 'Heat')}</div>` +
      `<div class="cs-time-pop-sub">${esc(subTxt)}</div>` +
    `</div>` +
    `<div class="cs-time-pop-row">` +
      `<input type="time" id="csTimeAnchorInp" value="${esc(curVal)}" aria-label="Cast start time (HH:mm)">` +
    `</div>` +
    `<div class="cs-time-shifts">` +
      `<button type="button" class="cs-btn sm" data-tshift="30">+30m</button>` +
      `<button type="button" class="cs-btn sm" data-tshift="60">+1h</button>` +
      `<button type="button" class="cs-btn sm" data-tshift="120">+2h</button>` +
      `<button type="button" class="cs-btn sm" data-tshift="180">+3h</button>` +
      `<button type="button" class="cs-btn sm" data-tnow="1" title="Round current time to nearest 15-min block">Now (15m)</button>` +
    `</div>` +
    `<div class="cs-time-pop-ft">` +
      (isPinned ? `<button type="button" class="cs-btn sm" data-treset="1">Reset</button>` : '') +
      `<button type="button" class="cs-btn sm" data-tclose="1">Cancel</button>` +
      `<button type="button" class="cs-btn sm primary" data-tapply="1">Apply</button>` +
    `</div>`;
  document.body.appendChild(pop);
  state.activePopover = pop;
  lastPopoverTrigger = triggerEl;

  const rect = triggerEl.getBoundingClientRect();
  const popRect = pop.getBoundingClientRect();
  let left = Math.min(window.innerWidth - popRect.width - 10, Math.max(10, rect.left - popRect.width + rect.width));
  let top = rect.bottom + 6;
  if (top + popRect.height > window.innerHeight - 10) top = Math.max(10, rect.top - popRect.height - 6);
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;

  const inp = pop.querySelector('#csTimeAnchorInp');
  const applyAnchor = (timeStr) => {
    const mins = parseHHMM(timeStr);
    if (mins === null) { showToast('Enter a valid HH:mm time', 'error'); return; }
    const fmt = formatHHMM(mins);
    const next = state.rows.map((r, i) => (
      i === rowIdx ? { ...r, castStart: fmt, castStartPinned: true, castStartPinSource: 'manual' } : { ...r }
    ));
    state.rows = applyDashboardTimes(next, { hydrate: false });
    saveTimeAnchors(state.rows, state.currentTab?.title, { markServerDirty: true });
    updateKpis();
    renderCaster();
    closePopover();
    showToast(`R${rowIdx + 1} CAST START pinned to ${fmt} (click Save timings to sync to server)`, 'info');
  };

  pop.addEventListener('click', (e) => {
    const sh = e.target.closest('[data-tshift]');
    if (sh) {
      const base = parseHHMM(inp.value) ?? parseHHMM(curVal) ?? 22 * 60;
      inp.value = formatHHMM((base + Number(sh.dataset.tshift)) % 1440);
      return;
    }
    if (e.target.closest('[data-tnow]')) {
      inp.value = roundToNearest15Min(new Date());
      return;
    }
    if (e.target.closest('[data-tapply]')) {
      applyAnchor(inp.value);
      return;
    }
    if (e.target.closest('[data-treset]')) {
      const next = state.rows.map((r, i) => {
        if (i !== rowIdx) return { ...r };
        const copy = { ...r };
        delete copy.castStartPinned;
        delete copy.castStartPinSource;
        return copy;
      });
      state.rows = applyDashboardTimes(next, { hydrate: false });
      saveTimeAnchors(state.rows, state.currentTab?.title, { markServerDirty: true });
      updateKpis();
      renderCaster();
      closePopover();
      showToast(`R${rowIdx + 1} reset to automatic cast time`, 'info');
      return;
    }
    if (e.target.closest('[data-tclose]')) closePopover();
  });
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); applyAnchor(inp.value); }
    else if (e.key === 'Escape') { e.preventDefault(); closePopover(); }
  });
  setTimeout(() => inp.focus(), 10);
}

function openModal(title, bodyHtml, footerButtons = []) {
  const backdrop = document.createElement('div');
  backdrop.className = 'cs-modal-backdrop';
  backdrop.innerHTML =
    `<div class="cs-modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">` +
    `<div class="cs-modal-hd"><h2>${esc(title)}</h2>` +
    `<button type="button" class="cs-btn sm icon-only" data-close-modal="1" aria-label="Close">&times;</button></div>` +
    `<div class="cs-modal-body">${bodyHtml}</div>` +
    `<div class="cs-modal-ft"></div></div>`;
  const close = () => {
    backdrop.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop || e.target.closest('[data-close-modal]')) close();
  });
  const ft = backdrop.querySelector('.cs-modal-ft');
  if (!footerButtons.length) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'cs-btn'; b.textContent = 'Close';
    b.addEventListener('click', close);
    ft.appendChild(b);
  } else {
    footerButtons.forEach((def) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `cs-btn${def.primary ? ' primary' : ''}${def.warn ? ' warn-solid' : ''}`;
      b.textContent = def.label;
      b.addEventListener('click', () => def.onClick(close, backdrop));
      ft.appendChild(b);
    });
  }
  document.body.appendChild(backdrop);
  return { backdrop, close };
}

function updateBhRefreshButtonUi() {
  const btn = $('bhRefreshSapBtn');
  if (!btn) return;
  const job = state.bhRefreshJob;
  if (job?.active) {
    btn.classList.add('is-running');
    btn.textContent = job.btnLabel || 'Refreshing…';
    btn.title = job.label || 'Balance Heat refresh from SAP in progress — click to view status';
  } else {
    btn.classList.remove('is-running');
    btn.textContent = 'Refresh from SAP';
    btn.title = 'Run SAP Balance Heat script (WS only), push to Google Sheet SAP tab, and reload';
  }
}

let bhModalUpdater = null;

function setBhJobState(patch) {
  state.bhRefreshJob = { ...(state.bhRefreshJob || {}), ...patch };
  updateBhRefreshButtonUi();
  if (typeof bhModalUpdater === 'function') bhModalUpdater();
}

function closeBhJobSocket() {
  const job = state.bhRefreshJob;
  if (job?.pollTimer) clearInterval(job.pollTimer);
  if (job?.ws) {
    try { job.ws.close(); } catch { /* ignore */ }
  }
  if (state.bhRefreshJob) {
    state.bhRefreshJob.ws = null;
    state.bhRefreshJob.pollTimer = null;
  }
}

function bhRelayRead(job, kind, extra = {}) {
  return new Promise((resolve, reject) => {
    const ws = job?.ws;
    if (!ws || ws.readyState !== 1) return reject(new Error('Relay socket disconnected'));
    const requestId = (crypto.randomUUID ? crypto.randomUUID() : `req-${Date.now()}-${Math.random()}`);
    const timer = setTimeout(() => {
      if (job.pending?.delete(requestId)) reject(new Error('Bot PC did not respond in time'));
    }, 20000);
    job.pending.set(requestId, {
      resolve: (data) => { clearTimeout(timer); resolve(data); },
      reject: (err) => { clearTimeout(timer); reject(err); },
    });
    ws.send(JSON.stringify({
      type: 'read',
      pcId: job.pcId,
      runId: job.runId,
      kind,
      requestId,
      ...extra,
    }));
  });
}

async function ensureBhRelaySocket(job) {
  if (job.ws && job.ws.readyState === 1) return job.ws;
  const tRes = await apiFetch('/api/balance-heat-refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'ticket' }),
  });
  const ticket = await tRes.json().catch(() => ({}));
  if (!tRes.ok || !ticket.ticket || !ticket.relay) {
    throw new Error(ticket.error || 'Could not obtain relay ticket');
  }
  return await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${ticket.relay.replace(/^http/, 'ws')}/connect?ticket=${encodeURIComponent(ticket.ticket)}`);
    const openTimer = setTimeout(() => {
      try { ws.close(); } catch { /* ignore */ }
      reject(new Error('Timed out connecting to automation relay'));
    }, 15000);
    ws.onopen = () => {
      clearTimeout(openTimer);
      job.ws = ws;
      ws.send(JSON.stringify({ type: 'state' }));
      resolve(ws);
    };
    ws.onmessage = (ev) => {
      try {
        const m = JSON.parse(ev.data);
        if (m.type === 'state') {
          if (m.run && state.bhRefreshJob?.runId === m.run.id) {
            handleBhRunStatusUpdate(m.run);
          }
        } else if (m.type === 'readResult' || m.type === 'runResult') {
          const p = job.pending.get(m.requestId);
          if (p) {
            job.pending.delete(m.requestId);
            if (m.error) p.reject(new Error(m.error));
            else p.resolve(m.data);
          }
        }
      } catch { /* ignore malformed frame */ }
    };
    ws.onerror = () => {
      clearTimeout(openTimer);
      reject(new Error('Relay WebSocket error'));
    };
    ws.onclose = () => {
      if (job.ws === ws) job.ws = null;
      for (const [, p] of job.pending) p.reject(new Error('Relay disconnected'));
      job.pending.clear();
    };
  });
}

async function fetchAndPushBalanceHeatWs(job) {
  if (job.pushing) return;
  job.pushing = true;
  try {
    setBhJobState({ active: true, phase: 'download', btnLabel: 'Fetching…', label: 'Downloading WS export from Bot PC…', pct: 72 });
    await ensureBhRelaySocket(job);
    const manifest = await bhRelayRead(job, 'manifest');
    const wsEntry = (manifest?.files || []).find((f) => f.name === 'balance-heat-ws.json.gz');
    if (!wsEntry) throw new Error('Run completed, but balance-heat-ws.json.gz is missing (ensure BalanceHeat.vbs & agent.py are updated).');

    const CHUNK_SIZE = 196608;
    const count = Math.ceil(wsEntry.size / CHUNK_SIZE);
    const parts = new Array(count);
    let nextIdx = 0;
    let bytesDone = 0;
    const worker = async () => {
      while (nextIdx < count) {
        const idx = nextIdx++;
        const offset = idx * CHUNK_SIZE;
        const expectedLen = Math.min(CHUNK_SIZE, wsEntry.size - offset);
        let chunk;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            chunk = await bhRelayRead(job, 'chunk', { file: wsEntry.name, offset });
            break;
          } catch (err) {
            if (attempt === 1) throw err;
          }
        }
        const raw = Uint8Array.from(atob(chunk.chunk), (ch) => ch.charCodeAt(0));
        if (!raw.length || chunk.offset !== offset || raw.length !== expectedLen) {
          throw new Error('Corrupted WS transfer chunk');
        }
        parts[idx] = raw;
        bytesDone += raw.length;
        const dlPct = Math.round((bytesDone / Math.max(1, wsEntry.size)) * 100);
        setBhJobState({
          pct: 72 + Math.round(dlPct * 0.14),
          label: `Downloading WS export… ${dlPct}%`,
        });
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, Math.max(1, count)) }, worker));

    const gzBlob = new Blob(parts, { type: 'application/gzip' });
    if (wsEntry.sha256 && crypto?.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', await gzBlob.arrayBuffer());
      const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
      if (hex !== wsEntry.sha256) throw new Error('WS export checksum mismatch');
    }

    setBhJobState({ active: true, phase: 'push', btnLabel: 'Pushing…', label: 'Clearing & updating BALANCE HEAT SAP tab…', pct: 89 });
    const pushRes = await apiFetch('/api/balance-heat-refresh?action=push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: gzBlob,
    });
    const pushData = await pushRes.json().catch(() => ({}));
    if (!pushRes.ok) throw new Error(pushData.error || `SAP push failed (HTTP ${pushRes.status})`);

    setBhJobState({ active: true, phase: 'reload', btnLabel: 'Reloading…', label: 'Reading updated Balance Heat back into sequencer…', pct: 96 });
    const nextBh = await loadBalanceHeat({ useCacheFirst: false, diffAsNew: true, updateBaseline: true });
    const newCount = state.bhNewKeys.size;
    const underheatCount = (nextBh?.groups || []).filter(isUnderheatGroup).length;
    setBhJobState({
      active: false,
      phase: 'done',
      btnLabel: 'Refresh from SAP',
      pct: 100,
      error: '',
      label: `Updated ${Number(pushData.rowCount || 0).toLocaleString('en-US')} SAP rows · ${newCount} new group${newCount === 1 ? '' : 's'} · ${underheatCount} underheat (<${UNDERHEAT_GROUP_MT_THRESHOLD} MT)${pushData.blobUpdated ? ' · Snapshot synced' : ''}`,
    });
    closeBhJobSocket();
    showToast(`Balance Heat updated · ${newCount} new · ${underheatCount} underheat`, 'success');
  } catch (err) {
    setBhJobState({
      active: false,
      phase: 'error',
      btnLabel: 'Refresh from SAP',
      error: err.message || 'Balance Heat refresh failed',
      label: err.message || 'Balance Heat refresh failed',
    });
    closeBhJobSocket();
    showToast(`Balance Heat refresh failed: ${err.message}`, 'error');
  } finally {
    job.pushing = false;
  }
}

function handleBhRunStatusUpdate(run) {
  const job = state.bhRefreshJob;
  if (!job || !run || run.id !== job.runId) return;
  if (job.pushing || job.phase === 'done' || job.phase === 'error') return;
  if (run.status === 'completed') {
    fetchAndPushBalanceHeatWs(job);
    return;
  }
  if (run.status === 'failed' || run.status === 'stopped') {
    const grabLog = async () => {
      try {
        if (job.ws?.readyState === 1) {
          const log = await bhRelayRead(job, 'log');
          const tail = String(log || '').trim().split(/\r?\n/).slice(-18).join('\n');
          if (tail) setBhJobState({ logText: tail });
        }
      } catch { /* ignore */ }
      closeBhJobSocket();
    };
    setBhJobState({
      active: false,
      phase: 'error',
      btnLabel: 'Refresh from SAP',
      error: run.error || `Run ${run.status}`,
      label: `SAP run ${run.status}: ${run.error || 'check Auto BTP logs'}`,
    });
    grabLog();
    showToast(`Balance Heat SAP run ${run.status}`, 'error');
    return;
  }
  if (run.status === 'running') {
    setBhJobState({
      active: true,
      phase: 'sap',
      btnLabel: 'Running…',
      label: `Running BalanceHeat.vbs (/ws-only) on ${run.pcName || job.pcName || 'Bot PC'}…`,
      pct: Math.max(job.pct || 10, 28),
    });
  } else {
    setBhJobState({
      active: true,
      phase: 'queued',
      btnLabel: 'Starting…',
      label: `Queued on ${run.pcName || job.pcName || 'Bot PC'}…`,
      pct: Math.max(job.pct || 5, 12),
    });
  }
}

async function pollBhRunLogAndStatus() {
  const job = state.bhRefreshJob;
  if (!job || !job.active || job.pushing || job.phase === 'download' || job.phase === 'push' || job.phase === 'reload') return;
  try {
    const res = await apiFetch('/api/balance-heat-refresh');
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.run && data.run.id === job.runId) {
      handleBhRunStatusUpdate(data.run);
    }
    if (job.active && !job.pushing && job.ws?.readyState === 1) {
      try {
        const log = await bhRelayRead(job, 'log');
        const lines = String(log || '').trim().split(/\r?\n/).slice(-14).join('\n');
        let pct = job.pct || 15;
        let label = job.label;
        if (/WS-only saved/i.test(log)) { pct = 68; label = 'WS sheet saved — finalizing export…'; }
        else if (/skipping SUMMARY/i.test(log)) { pct = 60; label = 'Processing WS columns (AB, CK, CL)…'; }
        else if (/Exporting BALANCE HEAT/i.test(log)) { pct = 42; label = 'Exporting SAP zpp_pmcprpt dump…'; }
        else if (/Connecting to SAP GUI/i.test(log)) { pct = 28; label = 'Connecting to SAP GUI…'; }
        setBhJobState({ logText: lines, pct, label });
      } catch { /* log may not exist yet */ }
    }
  } catch { /* transient poll failure */ }
}

async function openBalanceHeatRefreshModal() {
  const activeJob = state.bhRefreshJob;
  if (activeJob?.active) {
    const { backdrop, close } = openModal(
      'Refresh Balance Heat',
      `<div id="bhRefLiveWrap" class="bh-refresh-status"></div>`,
      [
        { label: 'Hide', onClick: (c) => c() },
        {
          label: 'Stop run',
          warn: true,
          onClick: async () => {
            if (!state.bhRefreshJob?.runId) return;
            try {
              await apiFetch('/api/balance-heat-refresh', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'stop', runId: state.bhRefreshJob.runId }),
              });
              showToast('Stop signal sent', 'info');
            } catch (e) {
              showToast(e.message, 'error');
            }
          },
        },
      ]
    );
    const paint = () => {
      const wrap = backdrop.querySelector('#bhRefLiveWrap');
      if (!wrap) { bhModalUpdater = null; return; }
      const j = state.bhRefreshJob || {};
      const pct = Math.max(4, Math.min(100, Math.round(j.pct || 0)));
      const chipState = j.phase === 'done' ? 'done' : j.phase === 'error' ? 'err' : 'active';
      const botName = j.pcName || 'Bot PC';
      wrap.innerHTML =
        `<div class="bh-ref-route" aria-hidden="true">` +
          `<span class="bh-ref-chip${j.active || j.phase === 'done' ? ' done' : ''}">SAP</span>` +
          `<span style="color:var(--mute);font-weight:700;">&rarr;</span>` +
          `<span class="bh-ref-chip ${chipState}">${esc(botName)}</span>` +
          `<span style="color:var(--mute);font-weight:700;">&rarr;</span>` +
          `<span class="bh-ref-chip${j.phase === 'done' ? ' done' : j.phase === 'push' || j.phase === 'reload' ? ' active' : ''}">BALANCE HEAT</span>` +
        `</div>` +
        `<div class="bh-ref-top">` +
          `<div style="font-size:13px;font-weight:700;color:var(--text-hi);">${esc(j.label || 'Running…')}</div>` +
          `<span class="bh-ref-pct mono">${pct}%</span>` +
        `</div>` +
        `<div class="bh-refresh-bar"><span style="width:${pct}%"></span></div>` +
        (j.error ? `<div class="cs-warn-callout" style="margin:0;">${SVG_ICONS.warn}<div>${esc(j.error)}</div></div>` : '') +
        (j.logText ? `<pre class="bh-refresh-log mono">${esc(j.logText)}</pre>` : '');
      if (!j.active) {
        const stopBtn = backdrop.querySelector('.cs-modal-ft .warn-solid');
        if (stopBtn) stopBtn.remove();
        const hideBtn = backdrop.querySelector('.cs-modal-ft button');
        if (hideBtn && hideBtn.textContent === 'Hide') hideBtn.textContent = 'Close';
      }
    };
    bhModalUpdater = paint;
    paint();
    const obs = new MutationObserver(() => {
      if (!document.body.contains(backdrop)) { bhModalUpdater = null; obs.disconnect(); }
    });
    obs.observe(document.body, { childList: true });
    return;
  }

  const { backdrop, close } = openModal(
    'Refresh Balance Heat',
    `<div id="bhRefBody" class="cs-panel-meta">Checking online Bot PCs and Google Sheet access…</div>`,
    [{ label: 'Cancel', onClick: (c) => c() }]
  );

  let status;
  try {
    const res = await apiFetch('/api/balance-heat-refresh');
    status = await res.json().catch(() => ({}));
    if (!res.ok && !status.relayConfigured && status.relayConfigured !== false) {
      throw new Error(status.error || `HTTP ${res.status}`);
    }
  } catch (err) {
    const body = backdrop.querySelector('#bhRefBody');
    if (body) body.innerHTML = `<div class="cs-warn-callout">${SVG_ICONS.warn}<div>${esc(err.message)}</div></div>`;
    return;
  }

  const body = backdrop.querySelector('#bhRefBody');
  const ft = backdrop.querySelector('.cs-modal-ft');
  if (!body || !ft) return;

  const canEditWarn = status.canEdit === false
    ? `<div class="cs-warn-callout" style="margin-bottom:10px;">${SVG_ICONS.warn}<div><strong>BALANCE HEAT is read-only</strong> for <code>${esc(status.serviceAccount || 'dbone-327@...')}</code>. Grant <strong>Editor</strong> access on the Google Sheet before pushing <code>WS &rarr; SAP</code>.</div></div>`
    : '';
  if (!status.relayConfigured) {
    body.innerHTML =
      canEditWarn +
      `<div class="bh-refresh-status">` +
      `<div style="font-size:12.5px;font-weight:600;">Automation relay not configured</div>` +
      `<div class="cs-panel-meta">Set <code>AUTOMATION_RELAY_URL</code> and <code>AUTOMATION_RELAY_SECRET</code> in this environment (or run from deployed Dashboard One).</div>` +
      `</div>`;
    return;
  }

  const machines = Array.isArray(status.machines) ? status.machines.filter((m) => !m.revoked) : [];
  const onlineReady = machines.filter((m) => m.connected && m.ready);
  const onlineAny = machines.filter((m) => m.connected);
  const defaultPc = onlineReady[0] || onlineAny[0] || machines[0] || null;
  const activeRun = status.run && !['completed', 'failed', 'stopped'].includes(status.run.status) ? status.run : null;

  body.innerHTML =
    canEditWarn +
    (activeRun ? `<div class="cs-warn-callout" style="margin-bottom:10px;">${SVG_ICONS.warn}<div>Another run (<code>${esc(activeRun.scope)}</code>) is currently <strong>${esc(activeRun.status)}</strong> on ${esc(activeRun.pcName || 'Bot PC')}. Wait for it to finish before starting Balance Heat refresh.</div></div>` : '') +
    `<div class="cs-form-field">` +
      `<label for="bhRefPc">Bot PC</label>` +
      `<select id="bhRefPc" class="cs-select">` +
      (machines.length
        ? machines.map((m) => {
            const tag = m.connected ? (m.ready ? 'Ready' : `Busy: ${m.reason || 'not ready'}`) : 'Offline';
            return `<option value="${esc(m.id)}"${defaultPc?.id === m.id ? ' selected' : ''}>${esc(m.name || m.id)} — ${esc(tag)}</option>`;
          }).join('')
        : `<option value="">No enrolled Bot PCs</option>`) +
      `</select>` +
    `</div>` +
    `<div class="cs-form-field" style="margin-top:10px;">` +
      `<label for="bhRefAcct">SAP account</label>` +
      `<select id="bhRefAcct" class="cs-select"></select>` +
    `</div>` +
    `<div id="bhRefCpWrap" style="margin-top:8px;display:none;">` +
      `<label style="display:flex;align-items:center;gap:6px;font-size:12px;"><input type="checkbox" id="bhRefAbandon" checked> Clear saved checkpoint on this PC and start fresh</label>` +
    `</div>` +
    `<div class="cs-panel-meta" style="margin-top:10px;line-height:1.45;">Runs <code>BalanceHeat.vbs /ws-only</code> (no pivots), uploads <code>WS</code> (90 cols <code>A:CL</code>) to Google Sheet <code>BALANCE HEAT &rarr; SAP</code>, updates the Blob snapshot, and reloads with <strong>New</strong> and <strong>Underheat (&lt;${UNDERHEAT_GROUP_MT_THRESHOLD} MT)</strong> tags.</div>`;

  const pcSel = backdrop.querySelector('#bhRefPc');
  const acctSel = backdrop.querySelector('#bhRefAcct');
  const cpWrap = backdrop.querySelector('#bhRefCpWrap');

  const syncAccounts = () => {
    const pc = machines.find((m) => m.id === pcSel.value);
    const accts = Array.isArray(pc?.accounts) ? pc.accounts : [];
    acctSel.innerHTML = accts.length
      ? accts.map((a, i) => `<option value="${esc(a)}"${i === 0 ? ' selected' : ''}>${esc(a)}</option>`).join('')
      : `<option value="">No saved SAP accounts</option>`;
    cpWrap.style.display = pc?.checkpoint ? 'block' : 'none';
  };
  syncAccounts();
  pcSel.addEventListener('change', syncAccounts);

  const startBtn = document.createElement('button');
  startBtn.type = 'button';
  startBtn.className = 'cs-btn primary';
  startBtn.textContent = 'Run Refresh';
  startBtn.disabled = !defaultPc || Boolean(activeRun) || !machines.length;
  if (status.canEdit === false) startBtn.title = 'Grant Editor access on BALANCE HEAT to push WS → SAP';
  startBtn.addEventListener('click', async () => {
    const pc = machines.find((m) => m.id === pcSel.value);
    const account = acctSel.value;
    if (!pc || !account) { showToast('Choose a PC and SAP account', 'error'); return; }
    startBtn.disabled = true;
    startBtn.textContent = 'Starting…';
    const runId = `bhws-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      const res = await apiFetch('/api/balance-heat-refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'run',
          id: runId,
          pcId: pc.id,
          account,
          abandon: Boolean(pc.checkpoint && backdrop.querySelector('#bhRefAbandon')?.checked),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

      const job = {
        active: true,
        phase: 'queued',
        btnLabel: 'Starting…',
        label: `Queued Balance Heat WS-only refresh on ${pc.name || pc.id}…`,
        pct: 10,
        runId: data.run?.id || runId,
        pcId: pc.id,
        pcName: pc.name || pc.id,
        error: '',
        logText: '',
        ws: null,
        pending: new Map(),
        pushing: false,
        pollTimer: null,
      };
      state.bhRefreshJob = job;
      updateBhRefreshButtonUi();
      close();
      openBalanceHeatRefreshModal();
      ensureBhRelaySocket(job).catch(() => { /* polling fallback remains active */ });
      job.pollTimer = setInterval(pollBhRunLogAndStatus, 3500);
      pollBhRunLogAndStatus();
    } catch (err) {
      startBtn.disabled = false;
      startBtn.textContent = 'Run Refresh';
      showToast(err.message, 'error');
    }
  });
  ft.appendChild(startBtn);
}

function openExcelPasteModal(initialText = '') {
  const { backdrop } = openModal(
    'Paste heats from Excel',
    `<div class="cs-form-field">` +
      `<label for="pasteExcelArea">Tab-separated rows (<code>SEC  WIDTH  GRADE  MT</code> — 3-col defaults to 1 heat; MT rounds via <code>ROUND(MT / 230, 0)</code>)</label>` +
      `<textarea id="pasteExcelArea" class="cs-input mono" style="height:104px;padding:8px;width:100%;resize:vertical;white-space:pre;" placeholder="300&#9;2100&#9;JA35WYNR01-VD&#9;455&#10;300&#9;2100&#9;JA35WYNR03-VD&#9;466">${esc(initialText)}</textarea>` +
    `</div>` +
    `<div style="display:flex;flex-wrap:wrap;gap:14px;margin-bottom:10px;font-size:12px;">` +
      `<label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;"><input type="checkbox" id="pasteBreakSec"> Insert BREAK on SEC change</label>` +
      `<label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;"><input type="checkbox" id="pasteBreakEach"> Insert BREAK between each pasted group</label>` +
    `</div>` +
    `<div id="pastePreviewWrap" style="max-height:280px;overflow:auto;border:1px solid var(--bdr);border-radius:var(--radius-xs,4px);"></div>`,
    [
      { label: 'Cancel', onClick: (close) => close() },
      {
        label: 'Append heats',
        primary: true,
        onClick: (close) => {
          const toAdd = getCheckedPasteEntries();
          if (!toAdd.length) return;
          const breakOnSec = backdrop.querySelector('#pasteBreakSec').checked;
          const breakEach = backdrop.querySelector('#pasteBreakEach').checked;
          const next = cloneRows(state.rows);
          const runningInSeq = computeUncastedScheduledCounts(next);
          let lastHeatSec = '';
          for (let i = next.length - 1; i >= 0; i--) {
            if (next[i].kind === 'heat' && next[i].sec) { lastHeatSec = next[i].sec; break; }
          }
          let totalAdded = 0;
          let warnedCount = 0;
          toAdd.forEach((entry, eIdx) => {
            if (entry.heats <= 0) return;
            const needSecBreak = breakOnSec && lastHeatSec && lastHeatSec !== entry.sec;
            const needGroupBreak = breakEach && eIdx > 0;
            if (needSecBreak || needGroupBreak) {
              next.push(
                needSecBreak
                  ? createBreakRow(formatSectionBreakLabel(entry.sec), SECTION_BREAK_COLOR)
                  : createBreakRow('BREAK', '#00ff00')
              );
            }
            for (let i = 0; i < entry.heats; i++) {
              const curUsed = runningInSeq.get(entry.key) || 0;
              let newRow;
              if (entry.group) {
                newRow = rowFromBalanceHeat(entry.group, null, next, next.length, {
                  tapWeight: state.optTapWeight,
                  bucketIndex: curUsed,
                });
                if (curUsed + 1 > (entry.group.heats || 0)) {
                  state.manualCheckIds.add(newRow.id);
                  warnedCount++;
                }
              } else {
                const colors = defaultColors('heat');
                colors.D = widthColorFor(entry.width);
                colors.E = pickGradeColor(entry.grade, next, next.length);
                colors.G = '#ffffff';
                colors.H = '#ffffff';
                colors.I = '#ffffff';
                newRow = {
                  id: `ht-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
                  kind: 'heat',
                  priority: '',
                  seq: '',
                  sec: entry.sec,
                  width: entry.width,
                  grade: entry.grade,
                  tapWeight: String(state.optTapWeight),
                  route: inferRouteFromGrade(entry.grade),
                  orderType: '',
                  bay: '',
                  hydris: '',
                  castStart: '',
                  castEnd: '',
                  colors,
                };
                state.manualCheckIds.add(newRow.id);
                warnedCount++;
              }
              next.push(newRow);
              runningInSeq.set(entry.key, curUsed + 1);
              lastHeatSec = entry.sec;
              totalAdded++;
            }
          });
          if (totalAdded > 0) {
            close();
            commitMutation(next);
            showToast(
              `Appended ${totalAdded} heat${totalAdded === 1 ? '' : 's'}${warnedCount ? ` (${warnedCount} missing/over BH — flagged amber)` : ''}`,
              warnedCount ? 'info' : 'success'
            );
            requestAnimationFrame(() => {
              const tail = $('casterTailDrop');
              if (tail) tail.scrollIntoView({ block: 'end', behavior: 'smooth' });
            });
          }
        },
      },
    ]
  );

  const area = backdrop.querySelector('#pasteExcelArea');
  const wrap = backdrop.querySelector('#pastePreviewWrap');
  const applyBtn = backdrop.querySelector('.cs-modal-ft .cs-btn.primary');
  let entries = [];
  let overrides = new Map(); // idx -> { checked, heats }

  const getCheckedPasteEntries = () =>
    entries
      .map((en, idx) => {
        if (!en.valid) return null;
        const ov = overrides.get(idx);
        const checked = ov ? ov.checked : true;
        const heats = ov ? ov.heats : en.heats;
        return checked && heats > 0 ? { ...en, heats } : null;
      })
      .filter(Boolean);

  const refreshBtn = () => {
    const sum = getCheckedPasteEntries().reduce((a, x) => a + x.heats, 0);
    applyBtn.textContent = sum > 0 ? `Append ${sum} heat${sum === 1 ? '' : 's'}` : 'Append heats';
    applyBtn.disabled = sum === 0;
  };

  const renderPreview = () => {
    entries = parseExcelHeatPaste(area.value, state.bh?.groups || [], state.rows);
    if (!entries.length) {
      wrap.innerHTML = `<div class="caster-empty" style="padding:18px;">Paste Excel rows above to preview parsed heats.</div>`;
      refreshBtn();
      return;
    }
    const rowsHtml = entries.map((en, idx) => {
      if (!en.valid) {
        return `<tr style="opacity:0.65;"><td></td><td colspan="6" style="color:var(--danger);font-size:11px;">Skipped: "${esc(en.raw)}" — ${esc(en.reason)}</td></tr>`;
      }
      const ov = overrides.get(idx);
      const checked = ov ? ov.checked : true;
      const heats = ov ? ov.heats : en.heats;
      const badgeCls = en.bhStatus === 'matched' ? 'done' : 'over';
      const autoMeta = [en.previewOrderType || (en.group ? 'Non-HTC' : '—'), en.previewBay ? (en.previewBay === 'AB BAY' ? 'AB BAY' : 'SHEARLINE') : ''].filter(Boolean).join(' · ');
      return (
        `<tr>` +
        `<td style="text-align:center;"><input type="checkbox" class="cs-check" data-p-chk="${idx}"${checked ? ' checked' : ''}></td>` +
        `<td class="mono">${esc(en.sec)}</td>` +
        `<td class="mono">${esc(en.width)}</td>` +
        `<td><strong>${esc(en.grade)}</strong></td>` +
        `<td class="mono" style="text-align:right;">${en.mt !== null ? Math.round(en.mt).toLocaleString('en-US') : '—'}</td>` +
        `<td style="text-align:center;"><input type="number" class="cs-input mono" data-p-heats="${idx}" min="0" max="20" value="${heats}" style="width:46px;height:24px;text-align:center;padding:0 3px;"></td>` +
        `<td>${esc(autoMeta)}</td>` +
        `<td><span class="bh-badge ${badgeCls}">${esc(en.bhMessage)}</span></td>` +
        `</tr>`
      );
    }).join('');
    wrap.innerHTML =
      `<table class="bh-subtable" style="width:100%;"><thead><tr>` +
      `<th style="width:28px;"></th><th>SEC</th><th>Width</th><th>Grade</th><th style="text-align:right;">MT</th><th style="text-align:center;">Heats</th><th>Auto Fill</th><th>Balance Heat</th>` +
      `</tr></thead><tbody>${rowsHtml}</tbody></table>`;
    refreshBtn();
  };

  area.addEventListener('input', () => { overrides.clear(); renderPreview(); });
  wrap.addEventListener('change', (e) => {
    const chk = e.target.closest('[data-p-chk]');
    if (chk) {
      const idx = Number(chk.dataset.pChk);
      const cur = overrides.get(idx) || { checked: true, heats: entries[idx]?.heats || 0 };
      overrides.set(idx, { ...cur, checked: chk.checked });
      refreshBtn();
      return;
    }
    const inp = e.target.closest('[data-p-heats]');
    if (inp) {
      const idx = Number(inp.dataset.pHeats);
      const cur = overrides.get(idx) || { checked: true, heats: entries[idx]?.heats || 0 };
      overrides.set(idx, { ...cur, heats: Math.max(0, Math.min(20, Math.round(Number(inp.value) || 0))) });
      refreshBtn();
    }
  });
  renderPreview();
  area.focus();
}

function openBulkEditModal() {
  const indices = getSelectedCasterIndices();
  if (!indices.length) return;
  openModal(
    `Bulk edit ${indices.length} selected row${indices.length === 1 ? '' : 's'}`,
    `<div class="cs-panel-meta" style="margin-bottom:10px;">Only filled fields are applied. Blank inputs leave each row's existing value unchanged.</div>` +
    `<div class="cs-form-grid">` +
    `<div class="cs-form-field"><label for="bkPriority">Casting Priority (A)</label><input id="bkPriority" class="cs-input" placeholder="e.g. P1: SUZLON"></div>` +
    `<div class="cs-form-field"><label for="bkTap">Tap Weight (F)</label><input id="bkTap" class="cs-input mono" placeholder="e.g. 235"></div>` +
    `<div class="cs-form-field"><label for="bkRoute">Route (G)</label><input id="bkRoute" class="cs-input" list="dlRoute" placeholder="VD / LF / RH"></div>` +
    `<div class="cs-form-field"><label for="bkOrderType">Order Type (H)</label><input id="bkOrderType" class="cs-input" list="dlOrderType" placeholder="HTC-FN / WIND"></div>` +
    `<div class="cs-form-field"><label for="bkBay">Shearline / AB Bay (I)</label><input id="bkBay" class="cs-input" list="dlBay" placeholder="SHEARLINE / AB BAY"></div>` +
    `<div class="cs-form-field"><label for="bkHydris">Hydris Value (J)</label><input id="bkHydris" class="cs-input" placeholder="%S-0.002, H2-1.7 MAX"></div>` +
    `</div>` +
    `<div class="cs-form-field" style="margin-top:6px;"><label for="bkGiColor">Optional G:I highlight color</label>` +
    `<select id="bkGiColor" class="cs-select"><option value="">Leave unchanged</option><option value="#34a853">Green (#34a853)</option><option value="#ffffff">White (#ffffff)</option><option value="#00ffff">Cyan (#00ffff)</option></select></div>`,
    [
      { label: 'Cancel', onClick: (close) => close() },
      {
        label: `Apply to ${indices.length} row${indices.length === 1 ? '' : 's'}`,
        primary: true,
        onClick: (close, backdrop) => {
          const patch = {
            priority: backdrop.querySelector('#bkPriority').value,
            tapWeight: backdrop.querySelector('#bkTap').value,
            route: backdrop.querySelector('#bkRoute').value,
            orderType: backdrop.querySelector('#bkOrderType').value,
            bay: backdrop.querySelector('#bkBay').value,
            hydris: backdrop.querySelector('#bkHydris').value,
          };
          const giHex = backdrop.querySelector('#bkGiColor').value;
          const autoOtColor = orderTypeColorFor(patch.orderType);
          const colorPatch = giHex
            ? { G: giHex, H: giHex, I: giHex }
            : (autoOtColor !== '#ffffff' ? { H: autoOtColor } : null);
          commitMutation(applyBulkPatchToIndices(state.rows, indices, patch, colorPatch), { recalc: false });
          showToast(`Updated ${indices.length} row${indices.length === 1 ? '' : 's'}`, 'success');
          close();
        },
      },
    ]
  );
}

function openNewTabModal() {
  const suggested = suggestNextDateTitle(state.currentTab?.title || '');
  const dayCutoff = getDayCutoff();
  const overflowRows = dayCutoff.hasOverflow ? state.rows.slice(dayCutoff.cutoffIdx) : [];
  const overflowCount = overflowRows.length;
  const srcTitle = state.currentTab?.title || 'current sheet';
  openModal(
    'Create new day tab',
    `<div class="cs-form-field">` +
    `<label for="newTabName">New tab name (DD/MM/YYYY)</label>` +
    `<input id="newTabName" class="cs-input mono" value="${esc(suggested)}" placeholder="03/01/2027">` +
    `</div>` +
    `<div class="cs-form-field">` +
    `<label style="display:flex;align-items:flex-start;gap:7px;cursor:pointer;">` +
      `<input type="radio" name="newTabMode" value="overflow"${overflowCount > 0 ? ' checked' : ' disabled'} style="margin-top:2px;">` +
      `<span><strong>Carry over rows after row ${dayCutoff.cutoffIdx} (${overflowCount} row${overflowCount === 1 ? '' : 's'})</strong>` +
      `<div class="cs-panel-meta">${overflowCount > 0 ? `Copies rows ${dayCutoff.cutoffIdx + 1}–${state.rows.length} from <strong>${esc(srcTitle)}</strong> (source sheet untouched) starting at row 1. Dashboard times reset to 22:00 (+1h heat/break, +3h section change) and are never synced to Google Sheet.` : `Current sheet fits inside the 24h casting day (${state.rows.length} row${state.rows.length === 1 ? '' : 's'}) — nothing past the cutoff to carry over.`}</div></span>` +
    `</label>` +
    `<label style="display:flex;align-items:flex-start;gap:7px;cursor:pointer;margin-top:6px;">` +
      `<input type="radio" name="newTabMode" value="empty"${overflowCount === 0 ? ' checked' : ''} style="margin-top:2px;">` +
      `<span><strong>Blank sheet</strong>` +
      `<div class="cs-panel-meta">Keeps banner, headers, and formatting from <strong>${esc(srcTitle)}</strong> with A3:L cleared.</div></span>` +
    `</label>` +
    `<label style="display:flex;align-items:flex-start;gap:7px;cursor:pointer;margin-top:6px;">` +
      `<input type="radio" name="newTabMode" value="all" style="margin-top:2px;">` +
      `<span><strong>Copy all rows (${state.rows.length})</strong>` +
      `<div class="cs-panel-meta">Copies every Slab Caster row from <strong>${esc(srcTitle)}</strong> as a starting draft.</div></span>` +
    `</label>` +
    `</div>`,
    [
      { label: 'Cancel', onClick: (close) => close() },
      {
        label: 'Create tab',
        primary: true,
        onClick: async (close, backdrop) => {
          const title = backdrop.querySelector('#newTabName').value.trim();
          const mode = backdrop.querySelector('input[name="newTabMode"]:checked')?.value || 'empty';
          const copyAll = mode === 'all';
          const carryOverflow = mode === 'overflow' && overflowCount > 0;
          if (!title) return;
          setSyncPill('saving', `Creating ${title}…`);
          try {
            const res = await apiFetch('/api/sms-grade-plan', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'createTab', title, sourceTab: state.currentTab?.title || '', copyRows: copyAll }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || `Failed (${res.status})`);
            close();
            let nextRows = data.rows || [];
            let nextHash = data.hash;
            let nextDirty = false;
            if (carryOverflow) {
              const carried = recalculateSequence(cloneRows(overflowRows), {
                autoSeq: true,
                autoTime: true,
                startOffset: 0,
                stepMinutes: 60,
                defaultStartTime: DEFAULT_CAST_START,
                forceStartTime: true,
              });
              const sheetRows = carried.map((r) => ({ ...r, castStart: '', castEnd: '' }));
              setSyncPill('saving', `Copying ${carried.length} overflow row${carried.length === 1 ? '' : 's'}…`);
              const saveRes = await apiFetch('/api/sms-grade-plan', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'save', tab: data.tab.title, gid: data.tab.sheetId, baseHash: nextHash, force: true, rows: sheetRows }),
              });
              const saveData = await saveRes.json().catch(() => ({}));
              if (saveRes.ok) {
                nextRows = carried;
                nextHash = saveData.hash || nextHash;
              } else {
                nextRows = carried;
                nextDirty = true;
                showToast(`Tab created, but carry-over save failed (${saveData.error || saveRes.status}) — click Save/Sync`, 'error');
              }
            } else {
              nextRows = applyDashboardTimes(nextRows);
            }
            state.tabs = data.tabs || state.tabs;
            state.currentTab = data.tab;
            state.rows = nextRows;
            state.serverHash = nextHash;
            state.lastSyncedAt = data.fetchedAt;
            state.dirty = nextDirty;
            state.casterSelected.clear();
            state.history.clear();
            state.optStartOffset = detectInitialOffset(state.rows);
            renderTabPicker();
            updateUndoButtons();
            updateKpis();
            renderCaster();
            renderBalanceHeat();
            updateSelectionBars();
            updateManualSaveUi();
            setSyncPill(nextDirty ? 'pending' : 'synced', `Created ${title}`);
            showToast(
              carryOverflow
                ? `Created "${title}" with ${nextRows.length} row${nextRows.length === 1 ? '' : 's'} carried over from after row 24`
                : `Created tab "${title}" in Copy of SMS GRADE PLAN`,
              'success'
            );
          } catch (err) {
            setSyncPill('error', 'Tab create failed');
            showToast(err.message, 'error');
          }
        },
      },
    ]
  );
}

function openDiffModal() {
  if (!state.conflictState) return;
  const diff = diffRows(state.rows, state.conflictState.rows || []);
  const rowsHtml = diff.details.map((d) =>
    `<tr><td class="mono">${d.row}</td><td><strong>${esc(d.type)}</strong></td><td>${esc(d.local)}</td><td>${esc(d.server)}</td></tr>`
  ).join('');
  openModal(
    `Changes vs Google Sheet (${diff.total} rows)`,
    `<table class="bh-subtable" style="width:100%;"><thead><tr><th>Row</th><th>Status</th><th>Your version</th><th>Google Sheet</th></tr></thead><tbody>${rowsHtml || '<tr><td colspan="4">No differences found.</td></tr>'}</tbody></table>`
  );
}

function closePriMergeBar() {
  document.getElementById('priMergeBar')?.remove();
}

function clearPriSelection() {
  state.priSelected.clear();
  state.priAnchorIdx = null;
  state.priDragging = false;
  state.priDragMoved = false;
  closePriMergeBar();
  renderCaster();
}

function priHeatIndicesFromSelection() {
  return [...state.priSelected]
    .filter((idx) => state.rows[idx]?.kind === 'heat')
    .sort((a, b) => a - b);
}

function isSelectionContiguousHeatRun(indices) {
  if (indices.length < 2) return true;
  for (let i = 1; i < indices.length; i++) {
    if (indices[i] !== indices[i - 1] + 1) return false;
  }
  return true;
}

function openPriMergeBar(anchorEl = null) {
  closePriMergeBar();
  const indices = priHeatIndicesFromSelection();
  if (!indices.length) return;
  const contiguous = isSelectionContiguousHeatRun(indices);
  const existing = state.rows[indices[0]]?.priority || '';
  const sameExisting = indices.every((i) => (state.rows[i]?.priority || '') === existing);
  const bar = document.createElement('div');
  bar.id = 'priMergeBar';
  bar.className = 'pri-merge-bar';
  bar.setAttribute('role', 'dialog');
  bar.setAttribute('aria-label', 'Merge and edit casting priority');
  const label = contiguous && indices.length > 1
    ? `Merge ${indices.length} heats (R${indices[0] + 1}–R${indices[indices.length - 1] + 1})`
    : `${indices.length} heat${indices.length === 1 ? '' : 's'} selected`;
  bar.innerHTML =
    `<span style="font-weight:700;white-space:nowrap;">${esc(label)}</span>` +
    `<input type="text" id="priMergeInput" class="cs-input" placeholder="e.g. P1: TATA STEEL" value="${esc(sameExisting ? existing : '')}" aria-label="Casting priority comment">` +
    `<button type="button" class="cs-btn sm primary" id="priMergeApplyBtn">${contiguous && indices.length > 1 ? 'Merge' : 'Apply'}</button>` +
    `<button type="button" class="cs-btn sm" id="priMergeClearBtn" title="Clear / unmerge comment">Clear</button>` +
    `<button type="button" class="cs-btn sm icon-only" id="priMergeCancelBtn" aria-label="Cancel">&times;</button>`;
  document.body.appendChild(bar);

  const refEl = anchorEl || $('casterTbody').querySelector(`[data-pri-start="${indices[0]}"]`) || $('casterScroll');
  const rect = refEl.getBoundingClientRect();
  const bw = bar.offsetWidth || 440;
  const bh = bar.offsetHeight || 42;
  let left = Math.max(10, Math.min(window.innerWidth - bw - 10, rect.left));
  let top = rect.top - bh - 6;
  if (top < 12) top = Math.min(window.innerHeight - bh - 10, rect.bottom + 6);
  bar.style.left = `${left}px`;
  bar.style.top = `${top}px`;

  const input = bar.querySelector('#priMergeInput');
  const applyVal = (val) => {
    const clean = String(val ?? '').trim();
    const next = cloneRows(state.rows);
    for (const idx of indices) {
      if (next[idx]?.kind === 'heat') next[idx].priority = clean;
    }
    state.priSelected.clear();
    state.priAnchorIdx = null;
    closePriMergeBar();
    commitMutation(next, { recalc: false });
    if (clean) {
      showToast(
        contiguous && indices.length > 1
          ? `Merged priority comment across ${indices.length} heats`
          : `Updated priority comment on ${indices.length} heat${indices.length === 1 ? '' : 's'}`,
        'success'
      );
    } else {
      showToast(`Cleared / unmerged priority on ${indices.length} heat${indices.length === 1 ? '' : 's'}`, 'info');
    }
  };
  bar.querySelector('#priMergeApplyBtn').addEventListener('click', () => applyVal(input.value));
  bar.querySelector('#priMergeClearBtn').addEventListener('click', () => applyVal(''));
  bar.querySelector('#priMergeCancelBtn').addEventListener('click', clearPriSelection);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); applyVal(input.value); }
    else if (e.key === 'Escape') { e.preventDefault(); clearPriSelection(); }
  });
  input.focus();
  input.select();
}

function finishInlineEdit(saveVal) {
  closeOrderDropdown();
  if (!state.editing) return;
  const { rowIdx, field } = state.editing;
  state.editing = null;
  if (saveVal !== null && state.rows[rowIdx]) {
    const cleaned = String(saveVal).trim();
    const cur = field === 'breakLabel' ? (state.rows[rowIdx].breakLabel || '') : (state.rows[rowIdx][field] || '');
    if (cleaned !== cur) {
      const next = cloneRows(state.rows);
      if (field === 'priority' && state.priSpanMap.has(rowIdx)) {
        const spanEnd = state.priSpanMap.get(rowIdx);
        for (let k = rowIdx; k <= spanEnd; k++) {
          if (next[k]?.kind === 'heat') next[k].priority = cleaned;
        }
      } else {
        next[rowIdx][field] = cleaned;
      }
      // ANY HTC order type -> fluorescent blue #00ffff; YELLOW GOODS -> fluorescent yellow #ffff00;
      // switching away resets auto blue/yellow back to white.
      if (field === 'orderType') {
        const autoHex = orderTypeColorFor(cleaned);
        const curH = String(next[rowIdx].colors.H || '').toLowerCase();
        if (autoHex !== '#ffffff') {
          next[rowIdx].colors.H = autoHex;
        } else if (curH === '#00ffff' || curH === '#ffff00') {
          next[rowIdx].colors.H = '#ffffff';
        }
      }
      if (field === 'sec' || field === 'width' || field === 'grade') {
        const editedRow = next[rowIdx];
        state.manualCheckIds.add(editedRow.id);
        state.bhAlertDismissed.delete(editedRow.id);
        if (field === 'width') {
          editedRow.colors.D = widthColorFor(cleaned);
        }
        const hit = checkBalanceHeatMatch(state.bh?.groups || [], next, rowIdx);
        if (hit) {
          showToast(hit.message, 'error');
        }
      }
      if (field === 'seq') {
        const firstHeatIdx = next.findIndex((r) => r?.kind === 'heat');
        const m = cleaned.match(/^(?:L\+)?(\d+)$/i);
        if (state.optAutoSeq && rowIdx === firstHeatIdx && m) {
          state.optStartOffset = Math.max(0, Math.min(99, Number(m[1]) || 0));
          next[rowIdx].seq = `L+${state.optStartOffset}`;
          commitMutation(next, { recalc: true });
          return;
        }
      }
      commitMutation(next, { recalc: field === 'castStart', autoColor: field === 'grade' || field === 'width' });
      return;
    }
  }
  renderCaster();
}

function clearDropIndicators() {
  document.querySelectorAll('.drop-before, .drop-after, .drag-over').forEach((el) => {
    el.classList.remove('drop-before', 'drop-after', 'drag-over');
  });
  document.querySelectorAll('[data-drop-label]').forEach((el) => el.removeAttribute('data-drop-label'));
}

function dragLabelFor(payload) {
  if (!payload) return '';
  if (payload.source === 'caster') {
    const n = payload.indices?.length || 1;
    return n > 1 ? `Move ${n} rows here` : 'Move row here';
  }
  const items = payload.items || [];
  const totalHeats = items.reduce((acc, it) => acc + (Number(it.count) || 1), 0);
  return `Drop ${totalHeats} heat${totalHeats === 1 ? '' : 's'} here`;
}

function deleteSelectedCasterRows() {
  const indices = getSelectedCasterIndices();
  if (!indices.length) return;
  const set = new Set(indices);
  const next = state.rows.filter((_, i) => !set.has(i));
  state.casterSelected.clear();
  commitMutation(next);
  showToast(`Deleted ${indices.length} row${indices.length === 1 ? '' : 's'} (Ctrl+Z to undo)`, 'info');
}

function initSplitResizer() {
  const ws = $('workspace');
  const handle = $('splitResizer');
  if (!ws || !handle) return;

  const applyRatio = (pct) => {
    const clamped = Math.max(25, Math.min(75, pct));
    ws.style.setProperty('--cs-bh-w', `${clamped.toFixed(2)}%`);
    return clamped;
  };
  try {
    const saved = Number(localStorage.getItem(SPLIT_RATIO_KEY));
    if (Number.isFinite(saved) && saved >= 25 && saved <= 75) applyRatio(saved);
  } catch { /* ignore */ }

  handle.addEventListener('dblclick', () => {
    applyRatio(47.5);
    try { localStorage.removeItem(SPLIT_RATIO_KEY); } catch { /* ignore */ }
  });

  handle.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 || ws.dataset.layout !== 'split' || window.innerWidth <= 1160) return;
    ev.preventDefault();
    handle.setPointerCapture(ev.pointerId);
    handle.classList.add('dragging');
    document.body.classList.add('cs-resizing');

    const onMove = (m) => {
      const rect = ws.getBoundingClientRect();
      if (rect.width < 800) return;
      // Permissible limits: keep both Balance Heat & Slab Caster comfortable.
      const minLeft = Math.min(520, rect.width * 0.30);
      const minRight = Math.min(480, rect.width * 0.28);
      const maxLeft = Math.max(minLeft, rect.width - minRight - 12);
      const px = Math.max(minLeft, Math.min(maxLeft, m.clientX - rect.left));
      applyRatio((px / rect.width) * 100);
    };
    const onUp = () => {
      handle.classList.remove('dragging');
      document.body.classList.remove('cs-resizing');
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      const raw = ws.style.getPropertyValue('--cs-bh-w');
      const num = parseFloat(raw);
      if (Number.isFinite(num)) {
        try { localStorage.setItem(SPLIT_RATIO_KEY, String(num)); } catch { /* ignore */ }
      }
      if (!state.editing) renderCaster();
      window.dispatchEvent(new Event('resize'));
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
  });
}

function wireEvents() {
  initSplitResizer();
  // Desktop panel layout toggle (BH / Split / Caster)
  document.querySelectorAll('[data-layout-btn]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const layout = btn.dataset.layoutBtn;
      $('workspace').dataset.layout = layout;
      document.querySelectorAll('[data-layout-btn]').forEach((b) => b.classList.toggle('on', b === btn));
    });
  });

  // Mobile pane switcher
  document.querySelectorAll('[data-pane-btn]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pane = btn.dataset.paneBtn;
      $('workspace').dataset.pane = pane;
      document.querySelectorAll('[data-pane-btn]').forEach((b) => {
        const on = b === btn;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', String(on));
      });
    });
  });

  // Bottom Google Sheets-style sheet tabs & popup menu
  $('sheetTabList').addEventListener('click', (e) => {
    const tabBtn = e.target.closest('[data-tab-gid]');
    if (tabBtn) switchToTab(tabBtn.dataset.tabGid);
  });
  $('allTabsMenuBtn').addEventListener('click', (e) => openAllTabsPopup(e.currentTarget));
  $('newTabBtn').addEventListener('click', openNewTabModal);
  // Auto-save toggle & manual Save button
  updateManualSaveUi();
  $('autoSaveToggle').addEventListener('change', (e) => {
    state.autoSave = e.target.checked;
    try { localStorage.setItem(AUTOSAVE_KEY, state.autoSave ? '1' : '0'); } catch { /* ignore */ }
    if (state.autoSave) {
      if (state.dirty && !state.conflictState) flushSave(false);
      else setSyncPill('synced', state.lastSyncedAt ? `Synced ${fmtClock(state.lastSyncedAt)}` : 'Synced');
    } else if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
      if (state.dirty) setSyncPill('pending', 'Unsaved (manual save)');
    }
    updateManualSaveUi();
  });
  $('manualSaveBtn').addEventListener('click', () => flushSave(false));

  $('syncNowBtn').addEventListener('click', async () => {
    if (state.dirty && !state.conflictState) await flushSave(false);
    else await loadCasterTab({ gid: state.currentTab?.sheetId });
  });
  $('undoBtn').addEventListener('click', () => {
    const prev = state.history.undo(state.rows);
    if (prev) {
      state.rows = prev;
      pruneCasterSelection();
      state.dirty = true;
      saveDraft();
      updateUndoButtons();
      updateKpis();
      renderCaster();
      renderBalanceHeat();
      updateSelectionBars();
      scheduleSave();
    }
  });
  $('redoBtn').addEventListener('click', () => {
    const nxt = state.history.redo(state.rows);
    if (nxt) {
      state.rows = nxt;
      pruneCasterSelection();
      state.dirty = true;
      saveDraft();
      updateUndoButtons();
      updateKpis();
      renderCaster();
      renderBalanceHeat();
      updateSelectionBars();
      scheduleSave();
    }
  });

  // Conflict banner
  $('conflictDiffBtn').addEventListener('click', openDiffModal);
  $('conflictLoadBtn').addEventListener('click', () => {
    if (!state.conflictState) return;
    const srv = state.conflictState;
    state.history.push(state.rows);
    state.rows = srv.rows || [];
    state.serverHash = srv.hash;
    state.lastSyncedAt = srv.fetchedAt;
    state.dirty = false;
    state.conflictState = null;
    pruneCasterSelection();
    clearDraft(state.currentTab?.title);
    hideConflictBanner();
    updateUndoButtons();
    updateKpis();
    renderCaster();
    renderBalanceHeat();
    updateSelectionBars();
    setSyncPill('synced', `Loaded ${fmtClock(srv.fetchedAt)}`);
    showToast('Loaded latest Google Sheet version', 'info');
  });
  $('conflictOverwriteBtn').addEventListener('click', () => flushSave(true));

function autoSequenceSelectedGroups(skipWarning = false) {
  const groups = [...state.bhSelectedGroups]
    .map((k) => state.bh?.groups?.find((x) => x.key === k))
    .filter(Boolean);
  const looseRows = [...state.bhSelectedRows].map((rk) => {
    const [gkey, rid] = rk.split('::');
    return { gkey, rid, count: 1 };
  });
  if (!groups.length && !looseRows.length) return;

  const sched = computeUncastedScheduledCounts(state.rows);
  const plan = buildAutoSequencePlan(groups, sched);
  const checkItems = [
    ...plan.filter((p) => p.type === 'group').map((p) => ({ gkey: p.group.key, count: p.count })),
    ...looseRows,
  ];
  if (!skipWarning && state.bh?.groups && checkItems.length) {
    const overflows = checkUnderheatOverflow(state.bh.groups, state.rows, checkItems);
    if (overflows.length > 0) {
      confirmUnderheatModal(overflows, () => autoSequenceSelectedGroups(true));
      return;
    }
  }

  const next = cloneRows(state.rows);
  let lastHeatSec = '';
  for (let i = next.length - 1; i >= 0; i--) {
    if (next[i].kind === 'heat' && next[i].sec) { lastHeatSec = String(next[i].sec).trim(); break; }
  }
  let addedHeats = 0;
  let addedBreaks = 0;
  const running = computeUncastedScheduledCounts(next);

  for (const step of plan) {
    if (step.type === 'sec-break') {
      next.push(createBreakRow(step.label, step.color));
      addedBreaks++;
      lastHeatSec = step.sec;
      continue;
    }
    const g = step.group;
    const gSec = String(g.thickness || '').trim();
    if (addedHeats === 0 && lastHeatSec && gSec && lastHeatSec !== gSec) {
      next.push(createBreakRow(formatSectionBreakLabel(gSec), SECTION_BREAK_COLOR));
      addedBreaks++;
    }
    const baseUsed = running.get(g.key) || 0;
    for (let i = 0; i < step.count; i++) {
      next.push(rowFromBalanceHeat(g, null, next, next.length, { tapWeight: state.optTapWeight, bucketIndex: baseUsed + i }));
      addedHeats++;
    }
    running.set(g.key, baseUsed + step.count);
    lastHeatSec = gSec;
  }
  for (const lr of looseRows) {
    const { group, row } = findGroupAndRow(lr.gkey, lr.rid);
    if (!group) continue;
    const baseUsed = running.get(group.key) || 0;
    next.push(rowFromBalanceHeat(group, row, next, next.length, { tapWeight: state.optTapWeight, bucketIndex: baseUsed }));
    running.set(group.key, baseUsed + 1);
    addedHeats++;
  }
  if (addedHeats > 0) {
    commitMutation(next);
    showToast(
      `Auto-sequenced ${groups.length} group${groups.length === 1 ? '' : 's'} (${addedHeats} heat${addedHeats === 1 ? '' : 's'}${addedBreaks ? `, ${addedBreaks} sec break${addedBreaks === 1 ? '' : 's'}` : ''})`,
      'success'
    );
  }
}

async function openHistoryPopover(triggerEl) {
  closePopover();
  lastPopoverTrigger = triggerEl;
  const pop = document.createElement('div');
  pop.className = 'cs-popover cs-history-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Audit and change history');
  pop.innerHTML =
    `<div class="cs-history-hd"><span>Audit &amp; Sync History</span>` +
    `<button type="button" class="cs-alert-close" data-close-hist="1" aria-label="Close history">&times;</button></div>` +
    `<div class="cs-history-list" id="csHistoryList"><div class="caster-empty" style="padding:18px;font-size:11.5px;">Loading history…</div></div>`;
  document.body.appendChild(pop);

  const rect = triggerEl.getBoundingClientRect();
  const pw = pop.offsetWidth || 340;
  let left = Math.max(8, Math.min(window.innerWidth - pw - 8, rect.right - pw));
  let top = Math.min(window.innerHeight - 370, rect.bottom + 6);
  pop.style.left = `${left}px`;
  pop.style.top = `${Math.max(8, top)}px`;
  pop.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-close-hist]')) closePopover();
  });
  state.activePopover = pop;

  try {
    const res = await apiFetch('/api/sms-grade-plan?action=audit');
    const data = await res.json().catch(() => ({}));
    const events = Array.isArray(data.events) ? data.events : [];
    const listEl = pop.querySelector('#csHistoryList');
    if (!listEl) return;
    if (!events.length) {
      listEl.innerHTML = `<div class="caster-empty" style="padding:18px;font-size:11.5px;">No saves or tab creations recorded yet.</div>`;
      return;
    }
    listEl.innerHTML = events.map((ev) => {
      const dt = new Date(ev.ts || Date.now());
      const when = `${dt.toLocaleDateString([], { day: '2-digit', month: '2-digit' })} ${dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}`;
      const label = ev.action === 'casting-create-tab' ? 'New tab' : 'Saved';
      return (
        `<div class="cs-history-item">` +
        `<div class="cs-history-item-top"><span>${esc(label)} · ${esc(ev.target || '—')}</span><span class="mono" style="font-size:10px;color:var(--dim);">${esc(when)}</span></div>` +
        `<div class="cs-history-item-meta">${esc(ev.detail || '')}${ev.actor ? ` · ${esc(ev.actor)}` : ''}</div>` +
        `</div>`
      );
    }).join('');
  } catch (err) {
    const listEl = pop.querySelector('#csHistoryList');
    if (listEl) listEl.innerHTML = `<div class="caster-empty" style="padding:18px;font-size:11.5px;color:var(--danger);">Could not load history: ${esc(err.message)}</div>`;
  }
}

  // Balance Heat selection action bar
  $('bhAutoSeqBtn')?.addEventListener('click', () => autoSequenceSelectedGroups(false));
  $('bhAddSel1Btn').addEventListener('click', () => {
    insertBatchFromBh(buildSelectedBhItems({ useFullHeats: false }), state.rows.length);
  });
  $('bhAddSelAllBtn').addEventListener('click', () => {
    insertBatchFromBh(buildSelectedBhItems({ useFullHeats: true }), state.rows.length);
  });
  $('bhAddSelBreakBtn').addEventListener('click', () => {
    insertBatchFromBh(buildSelectedBhItems({ useFullHeats: false }), state.rows.length, { withBreaks: true });
  });
  $('bhClearSelBtn').addEventListener('click', clearBhSelection);

  // Slab Caster selection action bar
  $('cSelUpBtn').addEventListener('click', () => {
    const indices = getSelectedCasterIndices();
    if (!indices.length || indices[0] === 0) return;
    moveCasterIndices(indices, indices[0] - 1);
  });
  $('cSelDownBtn').addEventListener('click', () => {
    const indices = getSelectedCasterIndices();
    const last = indices[indices.length - 1];
    if (!indices.length || last >= state.rows.length - 1) return;
    moveCasterIndices(indices, last + 2);
  });
  $('cSelBreakBtn').addEventListener('click', () => {
    const indices = getSelectedCasterIndices();
    if (!indices.length) return;
    const next = cloneRows(state.rows);
    next.splice(indices[indices.length - 1] + 1, 0, createBreakRow('BREAK', '#00ff00'));
    commitMutation(next);
  });
  $('cSelBulkEditBtn').addEventListener('click', openBulkEditModal);
  $('cSelColorBtn').addEventListener('click', (e) => {
    openColorPopover(getSelectedCasterIndices(), e.currentTarget, { title: 'Apply color to selected', singleRow: false });
  });
  $('cSelDupBtn').addEventListener('click', () => {
    const indices = getSelectedCasterIndices();
    if (!indices.length) return;
    const next = cloneRows(state.rows);
    const copies = indices.map((i) => ({
      ...next[i],
      id: `dup-${Date.now().toString(36)}-${i}`,
      colors: { ...next[i].colors },
    }));
    next.splice(indices[indices.length - 1] + 1, 0, ...copies);
    state.casterSelected = new Set(copies.map((c) => c.id));
    commitMutation(next);
    showToast(`Duplicated ${copies.length} row${copies.length === 1 ? '' : 's'}`, 'success');
  });
  $('cSelDelBtn').addEventListener('click', deleteSelectedCasterRows);
  $('cSelClearBtn').addEventListener('click', clearCasterSelection);

  // Balance Heat toolbar
  $('bhSearch').addEventListener('input', (e) => { state.bhSearch = e.target.value; renderBalanceHeat(); });
  $('bhSort').addEventListener('change', (e) => { state.bhSort = e.target.value; renderBalanceHeat(); });
  $('bhExpandAllBtn').addEventListener('click', () => {
    const groups = filteredBhGroups();
    if (state.bhExpanded.size >= groups.length && groups.length > 0) {
      state.bhExpanded.clear();
      $('bhExpandAllBtn').textContent = 'Expand all';
    } else {
      groups.forEach((g) => state.bhExpanded.add(g.key));
      $('bhExpandAllBtn').textContent = 'Collapse all';
    }
    renderBalanceHeat();
  });
  $('bhRefreshBtn').addEventListener('click', () => loadBalanceHeat({ useCacheFirst: false }));
  $('bhRefreshSapBtn')?.addEventListener('click', () => openBalanceHeatRefreshModal());
  $('bhFilterChips').addEventListener('change', (e) => {
    const sel = e.target.closest('[data-bh-sel]');
    if (!sel) return;
    if (sel.dataset.bhSel === 'thk') state.bhThickness = sel.value;
    else if (sel.dataset.bhSel === 'pri') state.bhPriority = sel.value;
    else if (sel.dataset.bhSel === 'route') state.bhRoute = sel.value;
    renderBhFilterChips();
    renderBalanceHeat();
  });
  $('bhFilterChips').addEventListener('click', (e) => {
    const thk = e.target.closest('[data-thk]');
    if (thk) { state.bhThickness = thk.dataset.thk; renderBhFilterChips(); renderBalanceHeat(); return; }
    const pri = e.target.closest('[data-pri]');
    if (pri) { state.bhPriority = pri.dataset.pri; renderBhFilterChips(); renderBalanceHeat(); return; }
    const bstat = e.target.closest('[data-bstat]');
    if (bstat) { state.bhStatus = bstat.dataset.bstat; renderBhFilterChips(); renderBalanceHeat(); return; }
    const rt = e.target.closest('[data-bhroute]');
    if (rt) { state.bhRoute = rt.dataset.bhroute; renderBhFilterChips(); renderBalanceHeat(); return; }
    const dr = e.target.closest('[data-duerisk]');
    if (dr) { state.bhDueRisk = !state.bhDueRisk; renderBhFilterChips(); renderBalanceHeat(); return; }
    const uh = e.target.closest('[data-bhunderheat]');
    if (uh) { state.bhUnderheatOnly = !state.bhUnderheatOnly; renderBhFilterChips(); renderBalanceHeat(); return; }
    const nw = e.target.closest('[data-bhnew]');
    if (nw) { state.bhNewOnly = !state.bhNewOnly; renderBhFilterChips(); renderBalanceHeat(); return; }
    const nwClr = e.target.closest('[data-bhnew-clear]');
    if (nwClr) {
      state.bhNewKeys = new Set();
      state.bhNewOnly = false;
      saveBhNewKeys(state.bhNewKeys);
      renderBhFilterChips();
      renderBalanceHeat();
      showToast('Cleared New badges', 'info');
    }
  });

  // Balance Heat stepper manual typing guard (triggers Underheat warning when crossing max heats)
  $('bhBody').addEventListener('change', (e) => {
    const inp = e.target.closest('[data-cnt]');
    if (!inp) return;
    const k = inp.dataset.cnt;
    const desired = Math.max(1, Math.min(20, Math.round(Number(inp.value) || 1)));
    const overflows = checkUnderheatOverflow(state.bh?.groups || [], state.rows, [{ gkey: k, count: desired }]);
    if (overflows.length > 0) {
      const prev = getGroupCount(k);
      const maxAllowed = Math.max(1, overflows[0].maxHeats - overflows[0].inSeq);
      confirmUnderheatModal(
        overflows,
        () => {
          state.bhCounts.set(k, desired);
          renderBalanceHeat();
        },
        () => {
          state.bhCounts.set(k, Math.min(prev, maxAllowed));
          renderBalanceHeat();
        }
      );
      return;
    }
    state.bhCounts.set(k, desired);
    renderBalanceHeat();
  });

  // Balance Heat delegated clicks (checkboxes, jump pills, steppers, expand, add, inspect)
  $('bhBody').addEventListener('click', (e) => {
    const jumpBtn = e.target.closest('[data-jump-ids]');
    if (jumpBtn) {
      const ids = jumpBtn.dataset.jumpIds.split(',').filter(Boolean);
      jumpToCasterRows(ids);
      return;
    }
    const decBtn = e.target.closest('[data-step-dec]');
    if (decBtn) {
      const k = decBtn.dataset.stepDec;
      state.bhCounts.set(k, Math.max(1, getGroupCount(k) - 1));
      renderBalanceHeat();
      return;
    }
    const incBtn = e.target.closest('[data-step-inc]');
    if (incBtn) {
      const k = incBtn.dataset.stepInc;
      const nextVal = Math.min(20, getGroupCount(k) + 1);
      const overflows = checkUnderheatOverflow(state.bh?.groups || [], state.rows, [{ gkey: k, count: nextVal }]);
      if (overflows.length > 0) {
        confirmUnderheatModal(overflows, () => {
          state.bhCounts.set(k, nextVal);
          renderBalanceHeat();
        });
        return;
      }
      state.bhCounts.set(k, nextVal);
      renderBalanceHeat();
      return;
    }
    const selAll = e.target.closest('#bhSelectAll');
    if (selAll) {
      const groups = filteredBhGroups();
      if (selAll.checked) groups.forEach((g) => state.bhSelectedGroups.add(g.key));
      else groups.forEach((g) => state.bhSelectedGroups.delete(g.key));
      renderBalanceHeat();
      updateSelectionBars();
      return;
    }
    const gChk = e.target.closest('[data-bh-chk]');
    if (gChk) {
      const k = gChk.dataset.bhChk;
      const groups = filteredBhGroups();
      if (e.shiftKey && state.bhLastGroupKey) {
        const a = groups.findIndex((g) => g.key === state.bhLastGroupKey);
        const b = groups.findIndex((g) => g.key === k);
        if (a !== -1 && b !== -1) {
          const [lo, hi] = a < b ? [a, b] : [b, a];
          for (let idx = lo; idx <= hi; idx++) state.bhSelectedGroups.add(groups[idx].key);
        }
      } else {
        if (gChk.checked) state.bhSelectedGroups.add(k);
        else state.bhSelectedGroups.delete(k);
      }
      state.bhLastGroupKey = k;
      renderBalanceHeat();
      updateSelectionBars();
      return;
    }
    const rChk = e.target.closest('[data-bh-rchk]');
    if (rChk) {
      const rk = rChk.dataset.bhRchk;
      if (rChk.checked) state.bhSelectedRows.add(rk);
      else state.bhSelectedRows.delete(rk);
      renderBalanceHeat();
      updateSelectionBars();
      return;
    }
    const toggle = e.target.closest('[data-toggle]');
    if (toggle) {
      const k = toggle.dataset.toggle;
      if (state.bhExpanded.has(k)) state.bhExpanded.delete(k);
      else state.bhExpanded.add(k);
      renderBalanceHeat();
      return;
    }
    const addG = e.target.closest('[data-add-group]');
    if (addG) {
      const k = addG.dataset.addGroup;
      insertBatchFromBh([{ gkey: k, rid: null, count: getGroupCount(k) }], state.rows.length);
      return;
    }
    const addR = e.target.closest('[data-add-row]');
    if (addR) {
      insertBatchFromBh([{ gkey: addR.dataset.addRow, rid: addR.dataset.rid, count: 1 }], state.rows.length);
      return;
    }
    const insp = e.target.closest('[data-inspect-row]');
    if (insp) {
      const { group, row } = findGroupAndRow(insp.dataset.inspectRow, insp.dataset.rid);
      if (!row) return;
      const grid = row.rawPairs.map((p) =>
        `<div class="cs-kv"><div class="cs-kv-k">${esc(p.label)}</div><div class="cs-kv-v mono">${esc(p.value)}</div></div>`
      ).join('');
      openModal(
        `All SAP Fields — ${group.thickness}×${group.width} ${group.castingGrade} (Row ${row.sheetRow})`,
        `<div class="cs-kv-grid">${grid}</div>`
      );
      return;
    }
    const gr = e.target.closest('.bh-group-row');
    if (gr && !e.target.closest('input, button')) {
      const k = gr.dataset.gkey;
      if (e.ctrlKey || e.metaKey) {
        if (state.bhSelectedGroups.has(k)) state.bhSelectedGroups.delete(k);
        else state.bhSelectedGroups.add(k);
        state.bhLastGroupKey = k;
        renderBalanceHeat();
        updateSelectionBars();
      } else {
        if (state.bhExpanded.has(k)) state.bhExpanded.delete(k);
        else state.bhExpanded.add(k);
        renderBalanceHeat();
      }
    }
  });

  // Balance Heat drag start (single or multi-selected!)
  $('bhBody').addEventListener('dragstart', (e) => {
    const itemTr = e.target.closest('.bh-item-row');
    if (itemTr) {
      const rk = `${itemTr.dataset.gkey}::${itemTr.dataset.rid}`;
      let items;
      if (state.bhSelectedRows.has(rk) || state.bhSelectedGroups.size > 0) {
        if (!state.bhSelectedRows.has(rk)) state.bhSelectedRows.add(rk);
        items = buildSelectedBhItems({ useRemainingForDrag: true });
      } else {
        items = [{ gkey: itemTr.dataset.gkey, rid: itemTr.dataset.rid, count: 1 }];
      }
      state.dragPayload = { source: 'bh-batch', items };
      itemTr.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'copy';
      e.dataTransfer.setData('text/plain', JSON.stringify(state.dragPayload));
      return;
    }
    const grpTr = e.target.closest('.bh-group-row');
    if (grpTr) {
      const k = grpTr.dataset.gkey;
      let items;
      if (state.bhSelectedGroups.has(k) || state.bhSelectedRows.size > 0) {
        if (!state.bhSelectedGroups.has(k)) state.bhSelectedGroups.add(k);
        items = buildSelectedBhItems({ useRemainingForDrag: true });
      } else {
        const g = state.bh?.groups?.find((x) => x.key === k);
        const sched = computeUncastedScheduledCounts(state.rows);
        let count = g ? groupDragHeatCount(g, sched) : getGroupCount(k);
        if (e.shiftKey) {
          const raw = prompt(`How many heats of ${g?.thickness}×${g?.width} ${g?.castingGrade} to drop?`, String(count));
          if (!raw) { e.preventDefault(); return; }
          count = Math.max(1, Math.min(200, Number(raw) || 1));
        }
        items = [{ gkey: k, rid: null, count }];
      }
      state.dragPayload = { source: 'bh-batch', items };
      grpTr.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'copy';
      e.dataTransfer.setData('text/plain', JSON.stringify(state.dragPayload));
    }
  });
  $('bhBody').addEventListener('dragend', () => {
    state.dragPayload = null;
    document.querySelectorAll('.dragging').forEach((el) => el.classList.remove('dragging'));
    clearDropIndicators();
  });

  // Slab Caster toolbar & bottom + Add heat / Paste / + Break buttons
  $('addHeatBtn').addEventListener('click', addManualHeat);
  $('pasteExcelBtn')?.addEventListener('click', () => openExcelPasteModal(''));
  $('tailAddHeatBtn')?.addEventListener('click', addManualHeat);
  $('tailPasteBtn')?.addEventListener('click', () => openExcelPasteModal(''));
  $('tailAddBreakBtn')?.addEventListener('click', () => commitMutation([...cloneRows(state.rows), createBreakRow('BREAK', '#00ff00')]));
  $('addBreakBtn').addEventListener('click', () => commitMutation([...cloneRows(state.rows), createBreakRow('BREAK', '#00ff00')]));
  $('addThkBreakBtn').addEventListener('click', () => commitMutation([...cloneRows(state.rows), createBreakRow(formatSectionBreakLabel('300'), SECTION_BREAK_COLOR)]));
  $('optAutoSeq').addEventListener('change', (e) => { state.optAutoSeq = e.target.checked; if (state.optAutoSeq) commitMutation(cloneRows(state.rows)); });
  $('optAutoTime').addEventListener('change', (e) => { state.optAutoTime = e.target.checked; if (state.optAutoTime) commitMutation(cloneRows(state.rows)); });
  $('optTapWeight').addEventListener('change', (e) => { state.optTapWeight = Math.max(100, Math.min(350, Number(e.target.value) || 235)); });
  $('historyBtn')?.addEventListener('click', (e) => openHistoryPopover(e.currentTarget));
  $('saveTimesBtn')?.addEventListener('click', () => saveTimeAnchorsToServer({ silent: false }));

  // Slab Caster header Select All checkbox
  $('casterHeaderRow').addEventListener('change', (e) => {
    if (e.target.id !== 'casterSelectAll') return;
    if (e.target.checked) state.rows.forEach((r) => state.casterSelected.add(r.id));
    else state.casterSelected.clear();
    renderCaster();
    updateSelectionBars();
  });

  // Slab Caster CASTING PRIORITY (col A) drag-select & Ctrl/Shift-select to merge comments
  const selectSpanIntoSet = (start, end, mode = 'add') => {
    for (let k = start; k <= end; k++) {
      if (state.rows[k]?.kind !== 'heat') continue;
      if (mode === 'toggle') {
        if (state.priSelected.has(k)) state.priSelected.delete(k);
        else state.priSelected.add(k);
      } else {
        state.priSelected.add(k);
      }
    }
  };
  const highlightPriCellsLive = () => {
    $('casterTbody').querySelectorAll('td.col-priority').forEach((td) => {
      const s = Number(td.dataset.priStart);
      const en = Number(td.dataset.priEnd);
      let sel = false;
      for (let k = s; k <= en; k++) {
        if (state.priSelected.has(k)) { sel = true; break; }
      }
      td.classList.toggle('pri-selected', sel);
    });
  };

  $('casterTbody').addEventListener('mousedown', (e) => {
    const td = e.target.closest('td.col-priority');
    if (!td || e.button !== 0 || e.target.closest('input')) return;
    const s = Number(td.dataset.priStart);
    const en = Number(td.dataset.priEnd);
    if (!Number.isFinite(s) || state.rows[s]?.kind !== 'heat') return;

    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      // Toggle this cell/span in multi-selection without dragging row.
      const anySelected = (() => {
        for (let k = s; k <= en; k++) if (state.priSelected.has(k)) return true;
        return false;
      })();
      if (anySelected) {
        for (let k = s; k <= en; k++) state.priSelected.delete(k);
      } else {
        selectSpanIntoSet(s, en, 'add');
      }
      state.priAnchorIdx = s;
      highlightPriCellsLive();
      if (priHeatIndicesFromSelection().length > 0) openPriMergeBar(td);
      else closePriMergeBar();
      return;
    }

    if (e.shiftKey && state.priAnchorIdx !== null) {
      e.preventDefault();
      const [lo, hi] = state.priAnchorIdx < s ? [state.priAnchorIdx, en] : [s, state.priAnchorIdx];
      state.priSelected.clear();
      selectSpanIntoSet(lo, hi, 'add');
      highlightPriCellsLive();
      openPriMergeBar(td);
      return;
    }

    // Begin potential drag-select across column A (prevent row drag while inside col A).
    state.priDragging = true;
    state.priDragMoved = false;
    state.priAnchorIdx = s;
    state.priDragStart = s;
    state.priDragStartEnd = en;
    closePriMergeBar();
  });

  $('casterTbody').addEventListener('mousemove', (e) => {
    if (!state.priDragging) return;
    const td = e.target.closest('td.col-priority');
    if (!td) return;
    const curStart = Number(td.dataset.priStart);
    const curEnd = Number(td.dataset.priEnd);
    if (!Number.isFinite(curStart)) return;
    if (curStart !== state.priDragStart) state.priDragMoved = true;
    if (state.priDragMoved) {
      const lo = Math.min(state.priDragStart, curStart);
      const hi = Math.max(state.priDragStartEnd, curEnd);
      state.priSelected.clear();
      selectSpanIntoSet(lo, hi, 'add');
      highlightPriCellsLive();
    }
  });

  document.addEventListener('mouseup', () => {
    if (!state.priDragging) return;
    const moved = state.priDragMoved;
    state.priDragging = false;
    state.priDragMoved = false;
    if (moved && priHeatIndicesFromSelection().length >= 2) {
      openPriMergeBar();
    }
  });

  // Width strip alert jump chips (cycles through alerted rows & opens fix popover)
  $('casterWidthStrip').addEventListener('click', (e) => {
    const cutBtn = e.target.closest('#jumpDayCutoffBtn');
    if (cutBtn) {
      const cutIdx = Math.max(0, getDayCutoff().cutoffIdx - 1);
      const tr = $('casterTbody').querySelector(`[data-cidx="${cutIdx}"]`);
      if (tr) tr.scrollIntoView({ block: 'center', behavior: 'smooth' });
      const line = document.querySelector('.cs-day-cutoff-line');
      if (line) {
        line.classList.add('is-hover');
        setTimeout(() => line.classList.remove('is-hover'), 2600);
      }
      return;
    }
    const compatBtn = e.target.closest('#jumpCompatAlertBtn');
    if (compatBtn) {
      const list = [...getCompatAlertsMap().keys()].sort((a, b) => a - b);
      if (!list.length) return;
      const targetIdx = list[state.alertCycleIdx % list.length];
      state.alertCycleIdx++;
      const tr = $('casterTbody').querySelector(`[data-cidx="${targetIdx}"]`);
      if (tr) {
        tr.scrollIntoView({ block: 'center', behavior: 'smooth' });
        const alertBtn = tr.querySelector('[data-alert-row]');
        setTimeout(() => { if (alertBtn && document.contains(alertBtn)) openAlertFixPopover(targetIdx, alertBtn); }, 180);
      }
      return;
    }
    const bhBtn = e.target.closest('#jumpBhAlertBtn');
    if (bhBtn) {
      const list = [...getBhAlertsMap().keys()].sort((a, b) => a - b);
      if (!list.length) return;
      const targetIdx = list[state.alertCycleIdx % list.length];
      state.alertCycleIdx++;
      const tr = $('casterTbody').querySelector(`[data-cidx="${targetIdx}"]`);
      if (tr) {
        tr.scrollIntoView({ block: 'center', behavior: 'smooth' });
        const alertBtn = tr.querySelector('[data-alert-row]');
        setTimeout(() => { if (alertBtn && document.contains(alertBtn)) openAlertFixPopover(targetIdx, alertBtn); }, 180);
      }
      return;
    }
    const btn = e.target.closest('#jumpSeqAlertBtn');
    if (!btn) return;
    const alerts = [...detectSequenceAlerts(state.rows).keys()].sort((a, b) => a - b);
    if (!alerts.length) return;
    const targetIdx = alerts[state.alertCycleIdx % alerts.length];
    state.alertCycleIdx++;
    const tr = $('casterTbody').querySelector(`[data-cidx="${targetIdx}"]`);
    if (tr) {
      tr.scrollIntoView({ block: 'center', behavior: 'smooth' });
      const alertBtn = tr.querySelector('[data-alert-row]');
      setTimeout(() => {
        if (alertBtn && document.contains(alertBtn)) openAlertFixPopover(targetIdx, alertBtn);
      }, 180);
    }
  });

  // Slab Caster row clicks (checkbox + Shift range + edit + row actions)
  $('casterTbody').addEventListener('click', (e) => {
    const alertBtn = e.target.closest('[data-alert-row]');
    if (alertBtn) {
      openAlertFixPopover(Number(alertBtn.dataset.alertRow), alertBtn);
      return;
    }
    const cChk = e.target.closest('[data-c-chk]');
    if (cChk) {
      const idx = Number(cChk.dataset.cChk);
      const r = state.rows[idx];
      if (!r) return;
      if (e.shiftKey && state.casterLastId) {
        const a = state.rows.findIndex((x) => x.id === state.casterLastId);
        if (a !== -1) {
          const [lo, hi] = a < idx ? [a, idx] : [idx, a];
          for (let i = lo; i <= hi; i++) state.casterSelected.add(state.rows[i].id);
        }
      } else {
        if (cChk.checked) state.casterSelected.add(r.id);
        else state.casterSelected.delete(r.id);
      }
      state.casterLastId = r.id;
      renderCaster();
      updateSelectionBars();
      return;
    }
    const delBtn = e.target.closest('[data-del]');
    if (delBtn) {
      const idx = Number(delBtn.dataset.del);
      const next = cloneRows(state.rows);
      next.splice(idx, 1);
      commitMutation(next);
      return;
    }
    const mvBtn = e.target.closest('[data-move]');
    if (mvBtn) {
      const idx = Number(mvBtn.dataset.idx);
      const target = mvBtn.dataset.move === 'up' ? idx - 1 : idx + 2;
      if (target >= 0 && target <= state.rows.length + 1) moveCasterIndices([idx], target);
      return;
    }
    const palBtn = e.target.closest('[data-palette]');
    if (palBtn) {
      const idx = Number(palBtn.dataset.palette);
      const selIndices = state.casterSelected.has(state.rows[idx]?.id) ? getSelectedCasterIndices() : [idx];
      openColorPopover(selIndices, palBtn, { singleRow: selIndices.length === 1 });
      return;
    }
    const editBtn = e.target.closest('[data-edit]');
    if (editBtn) {
      if (editBtn.dataset.field === 'priority' && (e.ctrlKey || e.metaKey || e.shiftKey || state.priSelected.size > 0)) {
        // Handled by column A mousedown/mouseup multi-select merge flow.
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        const idx = Number(editBtn.dataset.edit);
        const r = state.rows[idx];
        if (r) {
          if (state.casterSelected.has(r.id)) state.casterSelected.delete(r.id);
          else state.casterSelected.add(r.id);
          state.casterLastId = r.id;
          renderCaster();
          updateSelectionBars();
        }
        return;
      }
      if (editBtn.dataset.field === 'castStart') {
        const idx = Number(editBtn.dataset.edit);
        if (state.rows[idx]?.kind === 'heat') {
          openCastStartPopover(idx, editBtn);
          return;
        }
      }
      state.editing = { rowIdx: Number(editBtn.dataset.edit), field: editBtn.dataset.field };
      renderCaster();
    }
  });

  let suppressInlineFocusOut = false;
  const moveInlineEdit = (currentVal, dir) => {
    if (!state.editing) return;
    const { rowIdx, field } = state.editing;
    let targetIdx = rowIdx;
    let targetField = field;
    const editableFields = COLS.map((c) => c.field);
    const isFieldEditable = (rIdx, f) => {
      const r = state.rows[rIdx];
      if (!r) return false;
      if (r.kind === 'break') return f === 'priority' || f === 'breakLabel';
      if (f === 'priority') {
        for (const [start, end] of state.priSpanMap) {
          if (rIdx > start && rIdx <= end) return false;
        }
      }
      return editableFields.includes(f);
    };

    if (dir === 'up' || dir === 'down') {
      const step = dir === 'up' ? -1 : 1;
      for (let i = rowIdx + step; i >= 0 && i < state.rows.length; i += step) {
        const candidateField = state.rows[i].kind === 'break' && field !== 'priority' ? 'breakLabel' : field;
        if (isFieldEditable(i, candidateField)) {
          targetIdx = i;
          targetField = candidateField;
          break;
        }
      }
    } else {
      const step = dir === 'prev' ? -1 : 1;
      const curList = state.rows[rowIdx]?.kind === 'break' ? ['priority', 'breakLabel'] : editableFields;
      let pos = curList.indexOf(field);
      let r = rowIdx;
      for (let guard = 0; guard < state.rows.length * 14; guard++) {
        pos += step;
        const rowList = state.rows[r]?.kind === 'break' ? ['priority', 'breakLabel'] : editableFields;
        if (pos < 0) {
          r--;
          if (r < 0) break;
          const prevList = state.rows[r]?.kind === 'break' ? ['priority', 'breakLabel'] : editableFields;
          pos = prevList.length - 1;
        } else if (pos >= rowList.length) {
          r++;
          if (r >= state.rows.length) break;
          pos = 0;
        }
        const activeList = state.rows[r]?.kind === 'break' ? ['priority', 'breakLabel'] : editableFields;
        const f = activeList[pos];
        if (isFieldEditable(r, f)) {
          targetIdx = r;
          targetField = f;
          break;
        }
      }
    }

    suppressInlineFocusOut = true;
    finishInlineEdit(currentVal);
    suppressInlineFocusOut = false;
    state.editing = { rowIdx: targetIdx, field: targetField };
    renderCaster();
  };

  $('casterTbody').addEventListener('keydown', (e) => {
    const inp = e.target.closest('[data-edit-input="1"]');
    if (!inp) return;
    const ddOpen = Boolean(document.getElementById('csOrderDropdown'));
    if (e.key === 'Enter') { e.preventDefault(); finishInlineEdit(inp.value); }
    else if (e.key === 'Escape') { e.preventDefault(); finishInlineEdit(null); }
    else if (e.key === 'Tab') { e.preventDefault(); moveInlineEdit(inp.value, e.shiftKey ? 'prev' : 'next'); }
    else if (e.key === 'ArrowUp' && !ddOpen) { e.preventDefault(); moveInlineEdit(inp.value, 'up'); }
    else if (e.key === 'ArrowDown' && !ddOpen) { e.preventDefault(); moveInlineEdit(inp.value, 'down'); }
  });
  $('casterTbody').addEventListener('focusout', (e) => {
    if (suppressInlineFocusOut) return;
    const inp = e.target.closest('[data-edit-input="1"]');
    if (inp) finishInlineEdit(inp.value);
  });

  // Slab Caster multi-row drag & drop target
  $('casterTbody').addEventListener('dragstart', (e) => {
    if (e.target.closest('td.col-priority') || state.priDragging) {
      e.preventDefault();
      return;
    }
    const tr = e.target.closest('.caster-row');
    if (!tr || e.target.closest('input')) { e.preventDefault(); return; }
    const idx = Number(tr.dataset.cidx);
    const r = state.rows[idx];
    const indices = r && state.casterSelected.has(r.id) ? getSelectedCasterIndices() : [idx];
    state.dragPayload = { source: 'caster', indices };
    indices.forEach((i) => {
      const el = $('casterTbody').querySelector(`[data-cidx="${i}"]`);
      if (el) el.classList.add('dragging');
    });
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', JSON.stringify(state.dragPayload));
  });
  $('casterTbody').addEventListener('dragover', (e) => {
    if (!state.dragPayload) return;
    e.preventDefault();
    clearDropIndicators();
    const tr = e.target.closest('.caster-row');
    if (!tr) return;
    const rect = tr.getBoundingClientRect();
    const before = (e.clientY - rect.top) < rect.height / 2;
    tr.classList.add(before ? 'drop-before' : 'drop-after');
    tr.querySelector('.caster-act-cell')?.setAttribute('data-drop-label', dragLabelFor(state.dragPayload));
  });
  $('casterTbody').addEventListener('drop', (e) => {
    e.preventDefault();
    const payload = state.dragPayload;
    clearDropIndicators();
    if (!payload) return;
    const tr = e.target.closest('.caster-row');
    let insertIdx = state.rows.length;
    if (tr) {
      const rect = tr.getBoundingClientRect();
      const idx = Number(tr.dataset.cidx);
      insertIdx = (e.clientY - rect.top) < rect.height / 2 ? idx : idx + 1;
    }
    if (payload.source === 'caster') {
      moveCasterIndices(payload.indices, insertIdx);
    } else if (payload.source === 'bh-batch') {
      insertBatchFromBh(payload.items, insertIdx);
    }
    state.dragPayload = null;
  });
  $('casterTbody').addEventListener('dragend', () => {
    state.dragPayload = null;
    document.querySelectorAll('.dragging').forEach((el) => el.classList.remove('dragging'));
    clearDropIndicators();
  });

  // Tail drop zone
  const tail = $('casterTailDrop');
  tail.addEventListener('dragover', (e) => {
    if (!state.dragPayload) return;
    e.preventDefault();
    tail.classList.add('drag-over');
  });
  tail.addEventListener('dragleave', () => tail.classList.remove('drag-over'));
  tail.addEventListener('drop', (e) => {
    e.preventDefault();
    const payload = state.dragPayload;
    tail.classList.remove('drag-over');
    if (!payload) return;
    if (payload.source === 'caster') moveCasterIndices(payload.indices, state.rows.length);
    else if (payload.source === 'bh-batch') insertBatchFromBh(payload.items, state.rows.length);
    state.dragPayload = null;
  });

  // Global Ctrl+V paste handler for Excel tabular rows (when not typing inside an input/modal)
  document.addEventListener('paste', (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable) return;
    if (document.querySelector('.cs-modal-backdrop')) return;
    const text = e.clipboardData?.getData('text/plain') || '';
    if (!text.trim()) return;
    const testParsed = parseExcelHeatPaste(text, state.bh?.groups || [], state.rows);
    if (testParsed.some((r) => r.valid)) {
      e.preventDefault();
      openExcelPasteModal(text);
    }
  });

  // Global keyboard shortcuts & popover dismiss
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (document.getElementById('csColorPicker')) { closeColorPicker(); return; }
      if (document.getElementById('csTabsPopup')) { closeTabsPopup(); return; }
      if (state.activePopover) { closePopover(); return; }
      if (state.priSelected.size || document.getElementById('priMergeBar')) { clearPriSelection(); return; }
      if (!document.querySelector('.cs-modal-backdrop') && !state.editing) {
        if (state.bhSelectedGroups.size || state.bhSelectedRows.size) clearBhSelection();
        if (state.casterSelected.size) clearCasterSelection();
      }
      return;
    }
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault(); $('undoBtn').click();
    } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
      e.preventDefault(); $('redoBtn').click();
    } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
      e.preventDefault();
      if (state.priSelected.size === 0 && state.casterSelected.size > 0) {
        for (const i of getSelectedCasterIndices()) {
          if (state.rows[i]?.kind === 'heat') state.priSelected.add(i);
        }
        renderCaster();
      }
      if (priHeatIndicesFromSelection().length > 0) openPriMergeBar();
      else showToast('Select heat rows first to merge CASTING PRIORITY', 'info');
    } else if (e.altKey && e.key === 'ArrowUp' && state.casterSelected.size) {
      e.preventDefault(); $('cSelUpBtn').click();
    } else if (e.altKey && e.key === 'ArrowDown' && state.casterSelected.size) {
      e.preventDefault(); $('cSelDownBtn').click();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && state.casterSelected.size) {
      e.preventDefault(); deleteSelectedCasterRows();
    }
  });
  document.addEventListener('click', (e) => {
    const cp = document.getElementById('csColorPicker');
    if (cp && !cp.contains(e.target) && !e.target.closest('[data-open-picker]')) {
      closeColorPicker();
    }
    const tp = document.getElementById('csTabsPopup');
    if (tp && !tp.contains(e.target) && !e.target.closest('#allTabsMenuBtn')) {
      closeTabsPopup();
    }
    if (state.activePopover && !state.activePopover.contains(e.target) && !cp?.contains(e.target) && !e.target.closest('[data-palette], #cSelColorBtn, #historyBtn, [data-alert-row], #jumpSeqAlertBtn, #jumpCompatAlertBtn, #jumpBhAlertBtn, [data-field="castStart"]')) {
      closePopover();
    }
  });

  window.addEventListener('beforeunload', (e) => {
    if (state.dirty) { e.preventDefault(); e.returnValue = ''; }
  });
}

function startPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (document.hidden || !state.currentTab || state.saving) return;
    loadCasterTab({ gid: state.currentTab.sheetId, background: true });
  }, POLL_INTERVAL_MS);
}

wireEvents();
Promise.all([loadBalanceHeat({ useCacheFirst: true }), loadCasterTab(), loadGradeCompatibility(), loadEbtpRegions()]).then(() => { autoLearnGradeTransitions(state.rows); startPolling(); });
