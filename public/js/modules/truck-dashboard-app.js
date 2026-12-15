/* Vanilla DOM application for Truck-Dashboard.html.
 * Scope: Dispatch Planner + Auto Club. Excel upload overrides remain available;
 * Drive refresh is read-only and fetches only when this page opens or is refreshed.
 */
(function () {
  'use strict';

  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => Array.from(root.querySelectorAll(s));
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const attr = (v) => esc(v).replace(/`/g, '&#96;');
  const E = window.TruckEngine;
  const F = window.TruckFreight;
  const L = window.TruckLc;
  const fmt = window.TruckFormat.fmt;
  const money = window.TruckFormat.money;
  const toCsv = window.TruckFormat.toCsv;
  const allDims = window.TruckFormat.allDimensionEntries;
  const cityTable = window.INDIA_CITY_TABLE;
  const localDataApi = 'http://127.0.0.1:3100';
  const KINDS = [
    { kind: 'fr', label: 'Freight rate', token: '-FR' },
    { kind: 'sob', label: 'Transporter SOB', token: '-SOB' },
    { kind: 'plan', label: 'Dispatch plan', token: '-PLAN' },
    { kind: 'delay', label: 'Unloading delay', token: '-Delay' },
  ];
  const VIEWS = [
    ['planner', 'Dispatch Planner'],
    ['club', 'Auto Club'],
  ];
  const TABS = {
    planner: [['zone', 'Zone Plan'], ['manual-place', 'Vehicle Placement']],
    club: [['40', '40 MT Trucks'], ['32', '32 MT Trucks'], ['28', '28/26 MT Trucks'], ['ltl', 'LTL — Manual'], ['club-place', 'Vehicle Placement']],
  };

  // Every function below reads this single mutable page state.
  const state = {};
  state.params = new URLSearchParams(location.search);
  state.autoload = state.params.has('autoload');   // ?autoload=1 builds the plan as soon as Drive data is in
  state.fileUploaded = false;                      // set when the plan came from a manual upload, not Drive
  Object.assign(state, {
    view: 'planner', tab: { planner: 'zone', club: '40' }, planFilter: 'all', search: '',
    result: null, rawRows: null, fileName: '', sheetName: '', status: '', statusError: false,
    rateModel: null, rateName: '', rateStatus: 'No freight-rate file loaded',
    sob: null, sobMode: 'this session', pendingSob: null, sobStatus: 'SOB active for this session.',
    placed: new Set(), manual: [], manualSeq: 1, fuzzy: [],
    db: { index: null, kinds: {}, at: null, error: '' }, busy: false,
    delayAuto: null, mapTruck: null, searchText: '',
  });

  function setStatus(message, error = false) { state.status = message; state.statusError = error; renderUploads(); }
  function titleForKind(kind) { return (state.db.index?.kinds?.[kind]?.file?.name) || ''; }

  // ── Sheet parse cache ─────────────────────────────────────────────────────
  // SheetJS parse (XLSX.read + sheet_to_json) is the heaviest part of opening a
  // file. Cache the derived result per (kind, file name, lastModified) in
  // sessionStorage so a refresh or re-visit skips the blocking parse when the
  // sheet hasn't changed; fall back to a full re-parse on any mismatch.
  // v2: bumped because v1 entries were saved with JSON.stringify dropping every
  // Map field to '{}' — those stale entries still pass the cache-hit check
  // below and must not be read back.
  const SHEET_CACHE_PREFIX = 'truck-dashboard-sheet:v2:';
  const MAX_CACHE_ENTRY_CHARS = 2 * 1024 * 1024;
  function sheetCacheKey(kind, file) {
    return SHEET_CACHE_PREFIX + kind + '|' + (file.name || '') + '|' + (file.lastModified || 0);
  }
  // rateModel (byDestination/byState/byZone) and the SOB model (states) carry
  // Map fields. Plain JSON.stringify drops them to '{}' with no error, so a
  // page reload that hit this cache got a rateModel/sob whose lookups silently
  // stopped matching anything — rebuilt here by tagging/reviving Maps explicitly.
  function sheetCacheReplacer(key, value) { return value instanceof Map ? { __map: [...value.entries()] } : value; }
  function sheetCacheReviver(key, value) { return value && Array.isArray(value.__map) ? new Map(value.__map) : value; }
  function sheetCacheGet(kind, file) {
    try {
      const raw = sessionStorage.getItem(sheetCacheKey(kind, file));
      if (!raw) return null;
      return JSON.parse(raw, sheetCacheReviver);
    } catch { return null; }
  }
  function sheetCacheSet(kind, file, value) {
    try {
      const raw = JSON.stringify(value, sheetCacheReplacer);
      if (raw.length > MAX_CACHE_ENTRY_CHARS) return;
      sessionStorage.setItem(sheetCacheKey(kind, file), raw);
    } catch { /* storage unavailable or quota exceeded: skip cache */ }
  }

  function xlsxRead(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = e => {
        try { resolve(XLSX.read(new Uint8Array(e.target.result), { type: 'array', cellDates: false })); } catch (err) { reject(err); }
      };
      reader.onerror = () => reject(new Error('Could not read the file.'));
      reader.readAsArrayBuffer(file);
    });
  }

  async function parsePlanFile(file, defer = false) {
    setStatus('Reading ' + file.name + ' …');
    try {
      let rows, sheetName;
      const cached = sheetCacheGet('plan', file);
      if (cached && Array.isArray(cached.rows)) {
        rows = cached.rows; sheetName = cached.sheetName;
        setStatus(rows.length + ' rows loaded from sheet "' + sheetName + '" (cached).');
      } else {
        const wb = await xlsxRead(file);
        sheetName = wb.SheetNames.find(n => /plate|ct|ltl/i.test(n)) || wb.SheetNames[0];
        rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: '' });
        if (!rows.length) throw new Error('No data rows found in "' + sheetName + '".');
        sheetCacheSet('plan', file, { rows, sheetName });
      }
      const corrections = [];
      for (const city of [...new Set(rows.map(r => r['Ship To Party City']).filter(Boolean))]) {
        const resolved = E.resolveCity(city, cityTable);
        if (resolved.coords && resolved.fuzzy) corrections.push({ from: city, to: resolved.matchedAs, dist: resolved.fuzzyDist });
      }
      state.fuzzy = corrections;
      state.rawRows = rows;
      state.placed = new Set(); state.manual = []; state.manualSeq = 1;
      state.fileName = file.name; state.sheetName = sheetName; state.fileUploaded = true;
      invalidateViewCache();
      if (defer) { state.result = null; state.pendingBuild = true; setStatus(rows.length + ' rows loaded from sheet "' + sheetName + '".'); return true; }
      await buildPlan();
      return true;
    } catch (err) {
      console.error(err); setStatus('Could not parse dispatch plan: ' + err.message, true); return false;
    }
  }

  // Allocation is the heavy step, so it runs once per plan.
  // A single worker is kept alive for the whole page (it re-loads the engine in
  // ~150 ms instead of paying that cost on every build); inline fallback if the
  // worker can't start or its result can't be transferred.
  let planWorker = null, planWorkerBroken = false, planWorkerSeq = 0, planWorkerJobs = null;
  function getPlanWorker() {
    if (planWorker || planWorkerBroken || !window.Worker) return planWorker;
    try { planWorker = new Worker('public/js/modules/truck-plan-worker.js'); }
    catch (err) { console.warn('Plan worker unavailable, running inline', err && err.message); planWorkerBroken = true; return null; }
    planWorker.onmessage = (e) => {
      const job = planWorkerJobs; if (!job || !e.data) return;
      const m = e.data;
      // Ignore results from a superseded (stale) build so an older plan can never
      // overwrite a newer one when builds overlap.
      if (m.seq !== undefined && m.seq !== job.seq) return;
      if (m.type === 'progress') { if (job.onProgress) job.onProgress(m.frac, m.n); return; }
      planWorkerJobs = null; clearTimeout(job.timer);
      if (m.type === 'done') { job.resolve(m.res); return; }
      if (m.type === 'error' && m.retryable) {
        // Engine crashed inside the worker (e.g. a transient mismatch): retry inline once.
        console.warn('Plan worker error, running inline:', m.message);
        job.inline().then(job.resolve, job.reject); return;
      }
      if (m.type === 'error') { job.reject(new Error(m.message || 'Worker failed')); return; }
      job.inline().then(job.resolve, job.reject);
    };
    planWorker.onerror = (ev) => {
      console.warn('Plan worker error, running inline', ev && ev.message);
      killPlanWorker();
      const job = planWorkerJobs; if (!job) return;
      planWorkerJobs = null; clearTimeout(job.timer);
      job.inline().then(job.resolve, job.reject);
    };
    return planWorker;
  }
  function killPlanWorker() { try { planWorker && planWorker.terminate(); } catch {} planWorker = null; }
  function runAllocate(rows, onProgress) {
    const inline = () => E.allocate(rows, cityTable, onProgress);
    const worker = getPlanWorker();
    if (!worker) return inline();
    return new Promise((resolve, reject) => {
      const job = { seq: ++planWorkerSeq, resolve, reject, inline, onProgress, timer: null };
      job.timer = setTimeout(() => {
        if (planWorkerJobs !== job) return;
        console.warn('Plan worker timed out, running inline');
        planWorkerJobs = null; killPlanWorker(); inline().then(resolve, reject);
      }, 30000);
      planWorkerJobs = job;
      try { worker.postMessage({ seq: job.seq, rows }); }
      catch (err) { planWorkerJobs = null; clearTimeout(job.timer); inline().then(resolve, reject); }
    });
  }

  function buildPlan() {
    if (state.building || !state.rawRows?.length) return Promise.resolve();
    const rows = state.rawRows;
    state.pendingBuild = false; state.building = true; renderResults(); renderViewSwitch();
    setStatus('Building truck plan from ' + rows.length + ' rows …');
    const onProgress = (frac, n) => {
      const bar = $('#planBar'), txt = $('#planPct');
      if (bar) bar.style.width = Math.min(100, Math.round(frac * 100)) + '%';
      if (txt) txt.textContent = Math.min(100, Math.round(frac * 100)) + '% · ' + n + ' trucks built';
    };
    return new Promise(r => setTimeout(r, 30)) // let the status paint before the heavy work
      .then(() => runAllocate(rows, onProgress))
      .then(result => { state.result = result; })
      .catch(err => { console.error(err); setStatus('Could not build plan: ' + err.message, true); })
      .then(() => {
        state.building = false;
        if (state.result) setStatus(rows.length + ' rows parsed from sheet "' + state.sheetName + '".');
        render();
      });
  }

  async function parseRateFile(file, defer = false) {
    state.rateStatus = 'Reading ' + file.name + ' …'; renderUploads();
    try {
      let rateModel;
      const cached = sheetCacheGet('fr', file);
      if (cached && cached.records && cached.odcBands) {
        rateModel = cached;
        state.rateStatus = rateModel.records.length + ' rate rows loaded from cache.';
      } else {
        const wb = await xlsxRead(file);
        const sheetName = wb.SheetNames.find(n => /rate|freight|zone|state/i.test(n)) || wb.SheetNames[0];
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: '' });
        if (!rows.length) throw new Error('No rate rows found in "' + sheetName + '".');
        rateModel = F.buildFreightRateModel(rows, wb);
        sheetCacheSet('fr', file, rateModel);
      }
      state.rateModel = rateModel; state.rateName = file.name;
      invalidateViewCache();
      const bands = state.rateModel.odcBands.lengthBands.length + state.rateModel.odcBands.widthBands.length;
      state.rateStatus = state.rateModel.records.length + ' rate rows, ' + bands + ' ODC bands, and ' + (state.rateModel.rtoTable ? state.rateModel.rtoTable.states.size + ' RTO states' : 'no RTO table') + ' loaded.';
      defer ? renderUploads() : render(); return true;
    } catch (err) { state.rateStatus = 'Could not parse rate file: ' + err.message; renderUploads(); return false; }
  }

  async function parseSobFile(file) {
    state.sobStatus = 'Reading ' + file.name + ' …'; renderUploads();
    try {
      let sob;
      const cached = sheetCacheGet('sob', file);
      if (cached && cached.states && cached.transporters) {
        sob = cached;
        state.sobStatus = Object.keys(sob.states).length + ' states loaded from cache.';
      } else {
        sob = F.parseSobWorkbook(await xlsxRead(file));
        sheetCacheSet('sob', file, sob);
      }
      state.sob = sob; state.pendingSob = null; state.sobMode = 'this session';
      state.sobStatus = state.sob.transporters.length + ' transporters across ' + Object.keys(state.sob.states).length + ' states loaded from ' + file.name + '.';
      render();
    } catch (err) { state.sobStatus = 'Could not parse SOB file: ' + err.message; state.pendingSob = null; renderUploads(); }
  }

  async function downloadKind(kind, entry) {
    const res = await fetch('/api/truckdb-proxy?kind=' + encodeURIComponent(kind), { cache: 'no-store' });
    if (!res.ok) {
      let msg = await res.text(); try { msg = JSON.parse(msg).error || msg; } catch {}
      throw new Error(msg || 'Could not download ' + kind);
    }
    const blob = await res.blob();
    const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
    if (head[0] !== 0x50 || head[1] !== 0x4b) throw new Error('Incomplete or invalid XLSX download: ' + (entry?.name || kind));
    return new File([blob], entry?.name || kind + '.xlsx', { lastModified: entry?.modified || Date.now() });
  }

  async function downloadDatabaseFile(apiBase, entry) {
    const url = apiBase + '?name=' + encodeURIComponent(entry.name);
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error((await response.text()) || 'Could not download ' + entry.name);
    const blob = await response.blob();
    const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
    if (head[0] !== 0x50 || head[1] !== 0x4b) throw new Error('Incomplete or invalid XLSX download: ' + entry.name);
    return new File([blob], entry.name, { lastModified: entry.modified || Date.now() });
  }

  async function refreshDatabase(quiet = false) {
    if (state.busy) return;
    state.busy = true; state.db.error = '';
    const bootStatus = $('#boot-status'), bootMessage = $('#boot-msg');
    if (bootStatus && !quiet) { bootStatus.hidden = false; bootStatus.classList.add('active'); }
    if (bootMessage) bootMessage.textContent = 'Connecting to the truck data service…';
    // Show the strip immediately so the user sees loading pills right away.
    state.db = { index: null, kinds: {}, at: null, error: '' };
    renderDbStrip();
    try {
      // The proxy is asked first because it answers both the index and the file
      // bytes. Only a data service that carries both halves is usable — the
      // session's own origin does not mount /api/database at all, and a
      // standalone /api/database (the Vite app's drive.mjs) exists only when its
      // separate source tree is checked out.
      const fileApi = localDataApi + '/api/database/file';
      const endpoints = [
        { base: '/api/truckdb-proxy', indexUrl: '/api/truckdb-proxy', mode: 'kind' },
        { base: fileApi, indexUrl: localDataApi + '/api/database', mode: 'name' },
        ...(window.location.origin === localDataApi ? [] : [{ base: '/api/database/file', indexUrl: '/api/database', mode: 'name' }]),
      ];
      let index, databaseApi, lastError;
      for (const endpoint of endpoints) {
        try {
          const res = await fetch(endpoint.indexUrl, { cache: 'no-store' });
          const type = res.headers.get('content-type') || '';
          if (!type.includes('json')) throw new Error('Data service returned a non-JSON response.');
          const body = await res.json();
          if (!res.ok) throw new Error(body.error || 'Drive index request failed (' + res.status + ').');
          index = body;
          databaseApi = endpoint;
          break;
        } catch (err) { lastError = err; }
      }
      if (!index) throw lastError || new Error('Truck data service unavailable.');
      state.db = { index, kinds: {}, at: null, error: '', apiBase: databaseApi.base, apiMode: databaseApi.mode };
      renderDbStrip();

      // Step 2: fetch and read all four files at once (fr, sob, plan, delay). Nothing here
      // needs another file first, so doing it turn by turn only made start-up slower.
      const LOAD_ORDER = ['fr', 'sob', 'plan', 'delay'];
      LOAD_ORDER.forEach(kind => {
        const entry = index.kinds?.[kind]?.file;
        state.db.kinds[kind] = entry ? { state: 'loading', entry } : { state: 'missing' };
      });
      if (bootMessage) {
        const files = LOAD_ORDER.map(k => index.kinds?.[k]?.file?.name).filter(Boolean);
        bootMessage.textContent = files.length ? 'Loading ' + files.length + ' file(s): ' + files.join(', ') + '…' : 'No Drive files found.';
      }
      renderDbStrip();
      await Promise.all(LOAD_ORDER.map(async kind => {
        const entry = index.kinds?.[kind]?.file;
        if (!entry) return renderDbStrip();
        try {
          const file = databaseApi.mode === 'kind'
            ? await downloadKind(kind, entry)
            : await downloadDatabaseFile(databaseApi.base, entry);
          let ok = true;
          if (kind === 'fr') ok = await parseRateFile(file, true);
          else if (kind === 'sob') {
            state.sob = F.parseSobWorkbook(await xlsxRead(file));
            state.sobMode = 'drive';
            state.sobStatus = Object.keys(state.sob.states).length + ' states loaded from Drive.';
          } else if (kind === 'plan') ok = await parsePlanFile(file, true);
          if (ok === false) throw new Error('File could not be read as expected XLSX format.');
          state.db.kinds[kind] = { state: 'loaded', entry };
        } catch (err) {
          console.error(err);
          state.db.kinds[kind] = { state: 'error', entry, message: err.message };
        }
        state.db.at = new Date();
        renderDbStrip(); renderUploads(); // progress only; the plan is built once all files are in
      }));
      state.db.at = new Date();
      // ?autoload=1 (or auto-load set on this browser): the plan is built as soon as the
      // Drive files are in, so tab switching later never waits on allocation.
      if (!state.result && !state.fileUploaded && state.rawRows?.length && state.autoload) buildPlan();
      // Plan is built on demand (Run button) so the page never freezes right after loading.
    } catch (err) {
      // Friendly hint when running on localhost without the sheet server.
      let hint = err.message;
      if (err instanceof TypeError && /fetch/.test(err.message)) {
        hint = 'Sheet data service not reachable. Run `npm run dev` alongside VS Code Live Preview, or open http://127.0.0.1:3100/Truck-Dashboard.html';
      }
      state.db = { index: null, kinds: {}, at: new Date(), error: hint };
    }
    finally {
      state.busy = false;
      if (bootStatus) { bootStatus.classList.remove('active'); bootStatus.hidden = true; }
      render();
    }
  }

  
function renderDbStrip() {
    const box = $('#dbStrip'); if (!box) return;
    const labels = { loaded: 'Loaded', missing: 'Missing', error: 'Error' };
    const cls = { loaded: 'nonodc', missing: 'odc', error: 'unresolved' };
    const rows = KINDS.map(k => {
      const s = state.db.kinds[k.kind] || { state: 'missing' };
      const info = state.db.index?.kinds?.[k.kind];
      return '<tr><td><b>' + esc(k.label) + '</b></td><td class="mono">' + esc(k.token) + '</td><td>'
        + (s.entry ? esc(s.entry.name) : '<span class="muted">No file with ' + esc(k.token) + '</span>') + '</td><td>'
        + (s.entry?.modified ? new Date(s.entry.modified).toLocaleString('en-GB') : '') + '</td><td>' + ((s.state === 'loading' || (state.busy && !state.db.kinds[k.kind])) ? '<span class="pill loading"><i class="spin"></i>Loading…</span>' : '<span class="pill ' + (cls[s.state] || '') + '">' + (labels[s.state] || '—') + '</span>')
        + (s.message ? ' <span class="muted">' + esc(s.message) + '</span>' : '')
        + (info?.older?.length ? ' <span class="muted">· ' + info.older.length + ' older file(s) ignored</span>' : '') + '</td><td>' + uploadCell(k.kind) + '</td></tr>';
    }).join('');
    box.innerHTML = '<div class="block-head"><div class="table-head"><h3 class="chart-title">Google Drive folder <span class="muted">— newest tagged file used</span></h3><div class="rank-controls">'
      + (state.db.at ? '<span class="muted">Updated ' + state.db.at.toLocaleTimeString('en-GB') + '</span>' : '')
      + '<button type="button" class="btn primary" id="dbRefresh" ' + (state.busy ? 'disabled' : '') + '>' + (state.busy ? 'Refreshing…' : '↻ Refresh data') + '</button></div></div></div>'
      + (state.db.error ? '<div class="status-line error">' + esc(state.db.error) + '</div>' : '')
      + '<div class="table-scroll"><table class="db-table"><colgroup><col style="width:14%"><col style="width:7%"><col style="width:27%"><col style="width:15%"><col style="width:11%"><col style="width:26%"></colgroup><thead><tr><th>Data</th><th>Tag</th><th>File used</th><th>Modified</th><th>Status</th><th>Manual upload</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
    labelTableCells(box);
    $('#dbRefresh')?.addEventListener('click', refreshDatabase);    renderUploads();
  }

  // Tag each body/footer cell with its column heading so the mobile card layout
  // can show a label above every value without duplicating labels in each table
  // renderer. The value wrapper lets CSS put the label and value side by side
  // even when a cell contains multiple inline/block children.
  function labelTableCells(root) {
    if (!root) return;
    root.querySelectorAll('table').forEach(table => {
      const headers = Array.from(table.querySelectorAll('thead th')).map(th => th.textContent.trim());
      if (!headers.length) return;
      table.querySelectorAll('tbody tr, tfoot tr').forEach(tr => {
        let col = 0;
        Array.from(tr.children).forEach(cell => {
          if (cell.tagName !== 'TD' && cell.tagName !== 'TH') return;
          const span = Math.max(1, parseInt(cell.getAttribute('colspan') || '1', 10) || 1);
          cell.setAttribute('data-label', span === 1 ? (headers[col] || '') : '');
          col += span;
          if (cell.querySelector(':scope > .td-value')) return;
          const value = document.createElement('div');
          value.className = 'td-value';
          while (cell.firstChild) value.appendChild(cell.firstChild);
          cell.appendChild(value);
        });
      });
    });
  }

  // Manual-upload cell shown beside each Drive row's status (no cell for the delay file).
  function uploadCell(kind) {
    const cfg = {
      plan: { id: 'planUpload', hint: 'Sheet with SO No., Ship To Party City, Thick/Width/Length, ODC Remarks, Dispatch Plan', status: state.status, name: state.fileName, bad: state.statusError },
      fr: { id: 'rateUpload', hint: 'Destination/state, zone, transporter freight and marketing recovery', status: state.rateStatus, name: state.rateName },
      sob: { id: 'sobUpload', hint: 'Per-state rows, transporter percentage columns', status: state.sobStatus + (state.sobMode ? ' · ' + state.sobMode : ''), name: state.sobMode ? state.sobStatus : '' },
    }[kind];
    if (!cfg) return '';
    const extra = '';
    return '<div class="up-cell" id="' + cfg.id + '" title="' + attr(cfg.hint + (cfg.status ? ' — ' + cfg.status : '')) + '"><input type="file" accept=".xlsx,.xls" id="' + cfg.id + 'Input"><button class="btn secondary" type="button" data-pick="' + cfg.id + 'Input">Choose file</button>' + extra
      + (cfg.name ? '<span class="up-sub' + (cfg.bad ? ' err' : '') + '">' + esc(cfg.name) + '</span>' : '') + '</div>';
  }

  function renderUploads() {
    const root = $('#dbStrip'); if (!root) return;
    $$('[data-pick]', root).forEach(btn => btn.addEventListener('click', () => $('#' + btn.dataset.pick)?.click()));
    $('#planUploadInput')?.addEventListener('change', e => { if (e.target.files[0]) parsePlanFile(e.target.files[0]); e.target.value = ''; });
    $('#rateUploadInput')?.addEventListener('change', e => { if (e.target.files[0]) parseRateFile(e.target.files[0]); e.target.value = ''; });
    $('#sobUploadInput')?.addEventListener('change', e => { if (e.target.files[0]) parseSobFile(e.target.files[0]); e.target.value = ''; });
    $('#sobSave')?.addEventListener('click', () => { try { localStorage.setItem(F.SOB_STORAGE_KEY, JSON.stringify(state.pendingSob)); state.sob = state.pendingSob; state.sobMode = 'saved locally'; state.pendingSob = null; state.sobStatus = 'SOB saved in this browser.'; render(); } catch (err) { state.sobStatus = 'Could not save: ' + err.message; renderUploads(); } });
    
    $('#sobClear')?.addEventListener('click', () => { localStorage.removeItem(F.SOB_STORAGE_KEY); if (state.sobMode === 'saved locally') { state.sob = null; state.sobMode = null; } state.sobStatus = 'Saved SOB cleared.'; render(); });
    const drop = $('#planUpload');
    ['dragenter', 'dragover'].forEach(ev => drop?.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('dragover'); }));
    ['dragleave', 'drop'].forEach(ev => drop?.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('dragover'); }));
    drop?.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f) parsePlanFile(f); });
  }

  function renderViewSwitch() {
    const canRun = !!state.rawRows?.length && !state.building && !state.busy;
    const html='<button class="btn primary" type="button" id="runPlan" ' + (canRun ? '' : 'disabled') + '>' + (state.building ? '<i class="spin"></i> Running…' : '▶ Run plan') + '</button>' + VIEWS.map(([id, label]) => '<button class="btn ' + (state.view === id ? 'primary' : '') + '" data-view="' + id + '" aria-pressed="' + (state.view === id) + '">' + label + '</button>').join('');
    const box=$('#viewSwitch');
    // Re-writing identical markup on every render is wasted layout work.
    if(box.dataset.markup===html)return;
    box.dataset.markup=html; box.innerHTML=html;
    $('#runPlan')?.addEventListener('click', buildPlan);
    $$('[data-view]',box).forEach(b => b.addEventListener('click', () => { if (state.view === b.dataset.view) return; state.view = b.dataset.view; render(); }));
  }

  function stateOfCity(city) { return F.lookupFreight(state.rateModel, cityTable, city).state || ''; }
  function placeOfCity(city) { const x = F.lookupFreight(state.rateModel, cityTable, city); return { state: x.state || '', zone: x.zone || '' }; }

  // ── View cache ───────────────────────────
  // Every tab click used to rebuild its table from the plan (plus, for the truck
  // tables, a full freight/cost pass over every truck). That work is done once
  // per plan and reused until something it depends on changes, so switching tabs
  // is just showing already-built markup. Anything that changes the plan (new
  // file, recompute, resolve, rate/SOB upload) or a dependent piece of state
  // (search, plan filter, placed trucks, manual FTLs) bumps `ver`, which makes
  // the next render rebuild once and then cache again.
  const viewCache = new Map();
  const searchWords = new Map();
  let viewVer = 0;
  function invalidateViewCache() { viewVer++; viewCache.clear(); searchWords.clear(); }
  function viewKey(name) {
    return name + '|' + viewVer + '|' + state.planFilter + '|' + state.searchText + '|' + state.placed.size + '|' + state.manual.length;
  }
  function cachedView(name, build) {
    const key = viewKey(name);
    if (!viewCache.has(key)) viewCache.set(key, build());
    return viewCache.get(key);
  }

  // Free-text search terms + the SO/item list they are matched against are
  // built once per truck row instead of on every keystroke.
  function searchTerms() {
    let terms = searchWords.get(state.searchText);
    if (!terms) {
      terms = state.searchText.toLowerCase().split(/[\s,]+/).filter(Boolean);
      searchWords.set(state.searchText, terms);
      if (searchWords.size > 24) searchWords.delete(searchWords.keys().next().value);
    }
    return terms;
  }
  function matchesSearch(entries, cities = []) {
    const terms = searchTerms();
    if (!terms.length) return true;
    const hay = entries.map(([so]) => String(so).toLowerCase()).concat(cities.map(c => String(c).toLowerCase()));
    return terms.some(t => hay.some(x => x.includes(t)));
  }
  // Same match, but against a pre-joined lower-case haystack (see truckIndex).
  function matchesHay(hay) {
    const terms = searchTerms();
    if (!terms.length) return true;
    return terms.some(t => hay.indexOf(t) !== -1);
  }
  // With a search active, every intermediate view the user clicked through on the
  // way to the current term would otherwise pile up in the cache. Keep only the
  // current search value plus the one before it (cheap "select all, retype").
  function trimSearchCache() {
    const current = '|' + state.searchText;
    let kept = 0;
    for (const key of Array.from(viewCache.keys())) {
      if (key.slice(key.lastIndexOf('|')) === current) continue;
      if (kept < 1) { kept++; continue; }
      viewCache.delete(key);
    }
  }
  function soMeta() {
    if (!state.result) return new Map();
    const key = 'soMeta|' + viewVer;
    if (!viewCache.has(key)) viewCache.set(key, L.buildSoMeta(state.result.rows));
    return viewCache.get(key);
  }
  // planFilter -> 'does this SO/item pass?' lookups are tiny but asked once per
  // line, so resolve each filter term once and cache the answer per SO key.
  function planFilterFn(meta) {
    const key = 'planFilter|' + viewVer + '|' + state.planFilter;
    let memo = viewCache.get(key);
    if (!memo) { memo = new Map(); viewCache.set(key, memo); }
    const at = state.planFilter || 'all';
    return (so) => {
      let hit = memo.get(so);
      if (hit === undefined) { hit = L.matchesPlanFilter(at, meta.get(so)); memo.set(so, hit); }
      return hit;
    };
  }
  // Per-truck facts that never change between tab switches: lower-case search
  // haystack, destination state label, and whether the SO/item lines pass the
  // current plan filter. Built once per plan, then just filtered/grouped.
  function truckIndex() {
    const key = 'truckIndex|' + viewVer + '|' + state.planFilter;
    let index = viewCache.get(key);
    if (index) return index;
    const meta = soMeta(), pass = planFilterFn(meta), map = new Map();
    (state.result?.trucks || []).forEach(t => {
      const soKeys = [];
      let hay = '';
      t.lines.forEach(l => l.soBreakdown.forEach(([so]) => { soKeys.push(so); hay += '\n' + String(so).toLowerCase(); }));
      t.lines.forEach(l => { if (l.city) hay += '\n' + String(l.city).toLowerCase(); });
      const states = [...new Set(t.lines.map(l => stateOfCity(l.city)).filter(Boolean))];
      map.set(t.id, { hay, stateLabel: states.join(' / ') || 'Unknown state', filterPass: soKeys.some(pass) });
    });
    viewCache.set(key, map);
    return map;
  }

  // KPI tiles follow the hub design contract (Design_Context.md §4): one neutral
  // surface for every tile, colour on the value only, and green/red reserved for
  // the two real signals — trucks actually placed, and unresolved destinations.
  function renderKpis(result) {
    const byTier = { '40MT': 0, '32MT': 0, '28_26MT': 0 };
    result.trucks.forEach(t => byTier[t.tier]++);
    const placed = result.trucks.reduce((s, t) => s + t.totalMT, 0);
    const ltl = result.ltl.reduce((s, t) => s + t.pendingMT, 0);
    const odc = result.rows.reduce((s, r) => s + (r.isODC ? r.totalMT : 0), 0);
    const unresolved = result.rows.filter(r => !r.cityResolved).length;
    const share = (mt) => Math.round(mt / (result.totalMT || 1) * 100);
    const data = [
      ['Total dispatch', fmt(result.totalMT) + ' MT', result.rows.length + ' lines', '', result.rows.length + ' dispatch line(s) in the loaded plan'],
      ['40 MT trucks', byTier['40MT'], 'FTL · priority 1', '', 'Full-truck loads built on the 40 MT pass'],
      ['32 MT trucks', byTier['32MT'], 'priority 2', '', 'Trucks built on the 32 MT pass'],
      ['28/26 MT', byTier['28_26MT'], 'last resort', '', 'Suggested size, used only when 40/32 MT will not fit'],
      ['Placed on trucks', fmt(placed) + ' MT', share(placed) + '% of plan · ' + result.trucks.length + ' trucks', 'good', 'Tonnage the automatically built truck plan carries out of the total dispatch'],
      ['LTL manual', fmt(ltl) + ' MT', result.ltl.length + ' pending lines', '', ltl > 0 ? 'Left over after truck packing — needs manual clubbing' : 'Everything left fits outside the FTL plan'],
      ['ODC tonnage', fmt(odc) + ' MT', share(odc) + '% of plan', '', 'Over-dimensional cargo tonnage in the plan'],
      ['Unresolved cities', unresolved, 'excluded from clubbing', unresolved ? 'bad' : 'good', unresolved ? 'Destinations that could not be matched to a city on the map' : 'Every destination resolved to a city'],
    ];
    return '<div class="kpi-grid">' + data.map(x => '<div class="kpi ' + x[3] + '" title="' + attr(x[4]) + '"><div class="label">' + x[0] + '</div><div class="value">' + x[1] + '</div><div class="sub">' + x[2] + '</div></div>').join('') + '</div>';
  }

  function renderPlanPills(result) {
    const rows = result.rows.filter(r => r.totalMT > 0);
    const sum = fn => rows.filter(fn).reduce((s, r) => s + r.totalMT, 0);
    const count = fn => rows.filter(fn).length;
    const totalPlan = result.rows.reduce((s, r) => s + r.planMT, 0);
    const under = totalPlan - result.rows.reduce((s, r) => s + r.totalMT, 0);
    const isHtc = r => L.htcGroup(r.htc) === 'HTC';
    const isLc = r => L.isLcSoon(r.lcTs);
    const isOld = r => L.isAgeingHigh(r.ageing);
    const pills = [
      ['all', 'Total dispatch', fmt(sum(() => true)), count(() => true) + ' lines · plan ' + fmt(totalPlan) + ' − under loading ' + fmt(under), ''],
      ['htc', 'HTC (FN, Q, Q & T)', fmt(sum(isHtc)), count(isHtc) + ' lines', ''],
      ['nonhtc', 'Non-HTC', fmt(sum(r => !isHtc(r))), count(r => !isHtc(r)) + ' lines', ''],
      ['lc', 'LC expiry < 15 days', fmt(sum(isLc)), count(isLc) + ' lines · includes expired', 'critical'],
      ['ageing', 'Ageing > 15 days', fmt(sum(isOld)), count(isOld) + ' lines', 'critical'],
    ];
    // A plain div, not a <button>: the hub-wide button rule in theme.css forces
    // border-radius:var(--radius-pill) (and a solid fill for .on) on every real
    // <button> in this page, which turned this row into capsule-shaped chips
    // that clashed with the rectangular .kpi cards above. role=button + tabindex
    // keep it keyboard-operable without picking up that rule.
    return '<div class="plan-pills">' + pills.map(p => '<div class="plan-pill ' + p[4] + (state.planFilter === p[0] ? ' on' : '') + '" data-filter="' + p[0] + '" role="button" tabindex="0" aria-pressed="' + (state.planFilter === p[0]) + '"><span class="pp-label">' + p[1] + '</span><span class="pp-value">' + p[2] + ' MT</span><span class="pp-sub">' + p[3] + '</span></div>').join('') + '</div>';
  }

  function filteredTruckRows(tier) {
    const index = truckIndex();
    const groups = { '40MT': [], '32MT': [], '28_26MT': [] };
    (state.result?.trucks || []).forEach(t => {
      const fx = index.get(t.id);
      if (!groups[t.tier] || !fx || !fx.filterPass || !matchesHay(fx.hay)) return;
      groups[t.tier].push({ ...t, stateLabel: fx.stateLabel });
    });
    Object.values(groups).forEach(list => list.sort((a, b) => a.stateLabel.localeCompare(b.stateLabel) || a.id.localeCompare(b.id)));
    return groups[tier] || [];
  }

  function odcPill(load) {
    const odc = load.odcMT || 0, total = load.totalMT ?? load.pendingMT, non = load.nonOdcMT ?? total - odc;
    if (odc <= .005) return '<span class="pill nonodc">NON ODC ' + fmt(non) + '</span>';
    if (non <= .005) return '<span class="pill odc">ODC ' + fmt(odc) + '</span>';
    return '<span class="pill mixed">MIXED ' + Math.round(odc / total * 100) + '% ODC</span>';
  }
  function tierPill(t) { const cl = t.tier === '40MT' ? 'tier40' : t.tier === '32MT' ? 'tier32' : 'tier28'; return '<span class="pill ' + cl + '">' + esc(t.tierLabel) + '</span>'; }

  // Truck -> total transporter cost. The freight/cost pass over every truck is
  // the most expensive part of a truck table, so it is computed once per plan
  // instead of once per tab click.
  function truckCosts() {
    const key = 'truckCosts|' + viewVer;
    let cost = viewCache.get(key);
    if (cost) return cost;
    cost = new Map();
    F.analysisRows(state.rateModel, cityTable, state.result).forEach(r => {
      if (r.transporterCost == null) { if (!cost.has(r.truck)) cost.set(r.truck, null); }
      else cost.set(r.truck, (cost.get(r.truck) || 0) + r.transporterCost);
    });
    viewCache.set(key, cost);
    return cost;
  }

  function renderTruckTable(tier) {
    const trucks = filteredTruckRows(tier), meta = soMeta();
    const cost = truckCosts();
    const stateCounts = new Map();
    trucks.forEach(t => stateCounts.set(t.stateLabel, (stateCounts.get(t.stateLabel) || 0) + 1));
    const rows = trucks.map((t, idx) => {
      const placed = state.placed.has(t.id), clubbed = new Set(t.lines.map(l => l.customerKey || l.customer)).size > 1;
      const entries = t.lines.flatMap((l, li) => l.soBreakdown.map(([so, val]) => ({ li, so, val, customer: l.customer })));
      const perSo = (render, cls = '') => '<div class="' + cls + '">' + entries.map(e => '<div class="so-line club-' + e.li + '">' + (clubbed ? '<b class="club-badge">' + String.fromCharCode(65 + e.li) + '</b> ' : '') + render(e) + '</div>').join('') + '</div>';
      let stateHead = '';
      if (!idx || trucks[idx - 1].stateLabel !== t.stateLabel) { const n = stateCounts.get(t.stateLabel); stateHead = '<tr class="state-row"><td colspan="18"><b>' + esc(t.stateLabel) + '</b> <span class="muted">(' + n + ' truck' + (n === 1 ? '' : 's') + ')</span></td></tr>'; }
      const customers = clubbed ? t.lines.map((l, i) => '<div class="party club-' + i + '"><b class="club-badge">' + String.fromCharCode(65 + i) + '</b> ' + esc(l.customer) + '</div>').join('') : t.lines.map(l => esc(l.customer)).join(' + ');
      const cities = clubbed ? t.lines.map((l, i) => '<div class="party club-' + i + '"><b class="club-badge">' + String.fromCharCode(65 + i) + '</b> ' + esc(l.city) + '</div>').join('') : [...new Set(t.lines.map(l => l.city))].map(esc).join(' / ');
      const fill = Math.min(100, Math.round(t.totalMT / (t.tier === '40MT' ? 40 : t.tier === '32MT' ? 32 : 28) * 100));
      // The checkbox keeps its focus on re-render (see the focus guard in renderResults).
      return stateHead + '<tr class="' + (placed ? 'row-placed' : '') + '"><td><label><input type="checkbox" data-place="' + attr(t.id) + '" ' + (placed ? 'checked' : '') + '> ' + (placed ? '<span class="pill nonodc">Placed</span>' : '') + '</label></td>'
        + '<td class="mono">' + esc(t.id) + '</td><td>' + tierPill(t) + (t.suggestion ? ' <span class="muted">suggestion</span>' : '') + '</td>'
        + '<td>' + customers + (clubbed ? '<small class="muted"> clubbed</small>' : '') + '</td><td>' + cities + '</td><td class="num">' + fmt(t.totalMT) + '</td>'
        + '<td><span class="fill-bar"><span style="width:' + fill + '%"></span></span>' + fill + '%</td><td>' + odcPill(t) + '</td>'
        + '<td class="so-item-cell">' + perSo(e => esc(e.so)) + '</td><td class="muted">' + perSo(e => allDims(e.val).map(d => '<span class="' + (d.odc ? 'dim-odc' : '') + '">' + esc(d.text) + '</span>').join(' / ') || '—') + '</td>'
        + '<td class="num">' + perSo(e => fmt(e.val.mt)) + '</td><td class="num">' + perSo(e => fmt(e.val.pieceWeight)) + '</td><td class="num">' + perSo(e => e.val.count) + '</td>'
        + '<td>' + perSo(e => esc(meta.get(e.so)?.htc || '—')) + '</td><td>' + perSo(e => { const ts = meta.get(e.so)?.lcTs; return ts == null ? '—' : '<span class="' + (L.isLcSoon(ts) ? 'lc-soon' : '') + '">' + L.formatLc(ts) + '</span>'; }) + '</td>'
        + '<td class="num">' + perSo(e => { const v = meta.get(e.so)?.ageing; return v == null ? '—' : '<span class="' + (L.isAgeingHigh(v) ? 'lc-soon' : '') + '">' + v + '</span>'; }) + '</td>'
        + '<td class="num freight-cell">' + money(cost.get(t.id) ?? null) + '</td><td><button class="btn btn-map" data-route="' + attr(t.id) + '">View route</button></td></tr>';
    }).join('');
    const csv = [['State','Truck','Priority','Customers','Destinations','MT','ODC MT','Non-ODC MT','SO/item','Dimensions','Picked Qty MT','Pc Wt','Pieces'], ...trucks.map(t => [t.stateLabel,t.id,t.tierLabel,t.lines.map(l=>l.customer).join(' + '),t.lines.map(l=>l.city).join(' / '),t.totalMT,t.odcMT,t.nonOdcMT,t.lines.flatMap(l=>l.soBreakdown.map(([so])=>so)).join('; '),t.lines.flatMap(l=>l.soBreakdown.map(([,v])=>allDims(v).map(d=>d.text).join(' / '))).join('; '),t.lines.flatMap(l=>l.soBreakdown.map(([,v])=>v.mt)).join('; '),t.lines.flatMap(l=>l.soBreakdown.map(([,v])=>v.pieceWeight)).join('; '),t.lines.flatMap(l=>l.soBreakdown.map(([,v])=>v.count)).join('; ')])];
    return '<section class="block"><div class="table-scroll"><table class="truck-table"><thead><tr><th>Placed</th><th>Truck</th><th>Priority</th><th>Customer(s)</th><th>Destination</th><th class="num">MT</th><th>Fill</th><th>ODC split</th><th>SO / item</th><th>Dimensions</th><th class="num">Picked MT</th><th class="num">Pc Wt</th><th class="num">Pcs</th><th>HTC</th><th>LC date</th><th class="num">Ageing</th><th class="num">Total cost</th><th>Map</th></tr></thead><tbody>' + (rows || '<tr><td colspan="18" class="empty-state">No trucks in this tier.</td></tr>') + '</tbody></table></div><button class="btn text csv-toggle" data-csv="truck-' + tier + '">Copy as CSV</button><textarea class="csv-box hidden" id="csv-truck-' + tier + '" readonly>' + esc(toCsv(csv)) + '</textarea></section>';
  }

  function renderSummary() { return buildSummary(); }
  function buildSummary() {
    const meta = soMeta(), pass = planFilterFn(meta), map = new Map(), result = state.result;
    const add = (city, party, col, mt, so, val) => {
      if (!(mt > 0) || !pass(so)) return;
      const { zone, state: st } = placeOfCity(city), key = [zone, st, city, party].join('|'), cell = city + '\u0001' + party;
      if (!map.has(key)) map.set(key, { key:cell, zone:zone||'Unknown', state:st||'Unknown', city, party, mt40:0, mt32:0, mt28:0, ltl:0, odc:0, htc:new Set(), dims:new Map(), lcTs:null, ageing:null });
      const r = map.get(key); r[col] += mt; r.odc += Math.min(mt, val.odcMt||0);
      allDims(val).forEach(d => r.dims.set(d.text, d.odc || r.dims.get(d.text) || false));
      if (meta.get(so)?.htc) r.htc.add(meta.get(so).htc);
      if (meta.get(so)?.ageing != null) r.ageing = Math.max(r.ageing ?? 0, meta.get(so).ageing);
      if (meta.get(so)?.lcTs != null) r.lcTs = Math.min(r.lcTs ?? Infinity, meta.get(so).lcTs);
    };
    result.trucks.forEach(t => t.lines.forEach(l => l.soBreakdown.forEach(([so,v]) => add(l.city,l.customer,t.tier==='40MT'?'mt40':t.tier==='32MT'?'mt32':'mt28',v.mt,so,v))));
    result.ltl.forEach(l => l.soBreakdown.forEach(([so,v]) => add(l.city,l.customer,'ltl',v.mt,so,v)));
    const rows = [...map.values()].sort((a,b)=>a.zone.localeCompare(b.zone)||a.state.localeCompare(b.state)||a.city.localeCompare(b.city)||a.party.localeCompare(b.party));
    const has28 = rows.some(r=>r.mt28>0), totals={mt40:0,mt32:0,mt28:0,ltl:0,odc:0};
    rows.forEach(r=>Object.keys(totals).forEach(k=>totals[k]+=r[k]||0));
    const grand = totals.mt40+totals.mt32+totals.mt28+totals.ltl;
    return '<section class="block"><div class="block-head"><h2>Dispatch summary — zone / state / city / party</h2><div class="block-desc">Click rows to select plan lines for manual truck building.</div></div><div class="table-scroll"><table><thead><tr><th>Zone</th><th>State</th><th>City</th><th>Party</th><th>HTC</th><th>LC date</th><th class="num">Ageing</th><th class="num">ODC MT</th><th class="num">Non-ODC MT</th><th>Dimensions</th><th class="num">40MT</th><th class="num">32MT</th>'+(has28?'<th class="num">28/26MT</th>':'')+'<th class="num">LTL</th><th class="num">Total</th></tr></thead><tbody>'+rows.map((r,i)=>{const total=r.mt40+r.mt32+r.mt28+r.ltl;return '<tr class="sum-row" data-sum="'+i+'"><td>'+esc(r.zone)+'</td><td>'+esc(r.state)+'</td><td>'+esc(r.city)+'</td><td>'+esc(r.party)+'</td><td>'+([...r.htc].join(', ')||'Non-HTC')+'</td><td>'+(r.lcTs==null?'—':L.formatLc(r.lcTs))+'</td><td class="num">'+(r.ageing??'—')+'</td><td class="num">'+fmt(r.odc)+'</td><td class="num">'+fmt(total-r.odc)+'</td><td class="muted">'+[...r.dims].map(([d,o])=>'<div class="'+(o?'dim-odc':'')+'">'+esc(d)+'</div>').join('')+'</td><td class="num">'+fmt(r.mt40)+'</td><td class="num">'+fmt(r.mt32)+'</td>'+(has28?'<td class="num">'+fmt(r.mt28)+'</td>':'')+'<td class="num">'+fmt(r.ltl)+'</td><td class="num">'+fmt(total)+'</td></tr>';}).join('')+'</tbody><tfoot><tr><td colspan="7">Total</td><td class="num">'+fmt(totals.odc)+'</td><td class="num">'+fmt(grand-totals.odc)+'</td><td></td><td class="num">'+fmt(totals.mt40)+'</td><td class="num">'+fmt(totals.mt32)+'</td>'+(has28?'<td class="num">'+fmt(totals.mt28)+'</td>':'')+'<td class="num">'+fmt(totals.ltl)+'</td><td class="num">'+fmt(grand)+'</td></tr></tfoot></table></div></section>';
  }

  function renderLtl() {
    const meta = soMeta(), pass = planFilterFn(meta), out=[]; let c=0;
    state.result.ltlClusters.forEach(group=>{c++;group.forEach(item=>out.push({item,cluster:'C'+c,unresolved:false}));});
    state.result.ltlUnresolved.forEach(item=>out.push({item,cluster:'Unresolved',unresolved:true}));
    const list=out.filter(x=>matchesSearch(x.item.soBreakdown,[x.item.city])&&x.item.soBreakdown.some(([so])=>pass(so)));
    const csv=[['Cluster','Customer','Destination','Pending MT','ODC MT','Non-ODC MT','SO breakdown'],...list.map(x=>[x.cluster,x.item.customer,x.item.city,x.item.pendingMT,x.item.odcMT,x.item.nonOdcMT,x.item.soBreakdown.map(([so,v])=>so+':'+v.mt).join('; ')])];
    return '<section class="block"><div class="block-head"><h2>LTL — manual clubbing worklist</h2><div class="block-desc">Nearby destinations grouped within 100 km.</div></div><div class="table-scroll"><table><thead><tr><th>Cluster</th><th>Customer</th><th>Destination</th><th class="num">Pending MT</th><th>ODC split</th><th>SO / item</th><th>Dimensions</th><th class="num">Pieces</th></tr></thead><tbody>'+list.map(x=>'<tr><td>'+x.cluster+'</td><td>'+esc(x.item.customer)+'</td><td>'+esc(x.item.city)+'</td><td class="num">'+fmt(x.item.pendingMT)+'</td><td>'+odcPill(x.item)+'</td><td class="mono">'+x.item.soBreakdown.map(([so,v])=>'<div>'+esc(so)+' ('+fmt(v.mt)+')</div>').join('')+'</td><td class="muted">'+x.item.soBreakdown.map(([,v])=>allDims(v).map(d=>'<div class="'+(d.odc?'dim-odc':'')+'">'+esc(d.text)+'</div>').join('')).join('')+'</td><td class="num">'+x.item.soBreakdown.reduce((s,[,v])=>s+v.count,0)+'</td></tr>').join('')+'</tbody></table></div><button class="btn text csv-toggle" data-csv="ltl">Copy as CSV</button><textarea class="csv-box hidden" id="csv-ltl" readonly>'+esc(toCsv(csv))+'</textarea></section>';
  }

  function renderPlacement(mode) { return cachedView('placement-' + mode, () => buildPlacement(mode)); }
  function buildPlacement(mode) {
    const all = placementRows(mode), total = all.reduce((s,t)=>s+t.mt,0);
    return '<section class="block"><div class="block-head"><h2>Vehicle Placement ('+all.length+')</h2><div class="block-desc">Manual planner FTLs and Auto Club trucks marked Placed.</div></div>'+(all.length?'<div class="table-scroll"><table><thead><tr><th>Truck</th><th>Source</th><th>Size</th><th class="num">MT</th><th>ODC</th><th>Customers</th><th>Destinations</th><th>SO / item</th><th></th></tr></thead><tbody>'+all.map(t=>'<tr><td class="mono">'+esc(t.id)+'</td><td>'+t.kind+'</td><td>'+esc(t.size)+'</td><td class="num">'+fmt(t.mt)+'</td><td>'+t.odc+'</td><td>'+t.customers.map(esc).join('<br>')+'</td><td>'+t.cities.map(esc).join(' / ')+'</td><td class="mono">'+t.items.map(esc).join('<br>')+'</td><td><button class="btn" data-unplace="'+attr(t.id)+'">'+(t.kind==='Manual'?'Undo':'Unplace')+'</button></td></tr>').join('')+'</tbody><tfoot><tr><td colspan="3">Total</td><td class="num">'+fmt(total)+'</td><td colspan="5"></td></tr></tfoot></table></div>':'<div class="empty-state">No vehicles placed yet. Tick trucks in Auto Club or create a manual FTL in Zone Plan.</div>')+'</section>';
  }

  // Rows shown by a Vehicle Placement tab: auto-club trucks ticked Placed, or the
  // manual FTLs built from the Zone Plan in this session.
  function placementRows(mode) {
    const auto = mode === 'auto' ? state.result.trucks.filter(t=>state.placed.has(t.id)).map(t=>({
      id:t.id, kind:'Auto club', size:t.tierLabel, mt:t.totalMT,
      odc:t.odcMT<=.005?'Non-ODC':t.nonOdcMT<=.005?'ODC':'Mixed '+Math.round(t.odcMT/t.totalMT*100)+'% ODC',
      customers:[...new Set(t.lines.map(l=>l.customer))], cities:[...new Set(t.lines.map(l=>l.city))],
      items: t.lines.flatMap(l => l.soBreakdown.map(([so, v]) => so + ' (' + fmt(v.mt) + ')')),
    })) : [];
    const manual = mode === 'manual' ? state.manual.map(t => {
      const byIdx = new Map(state.result.rows.map(r => [r.rowIndex, r]));
      const rows = window.TruckManual.truckRows(t, byIdx);
      const summary = window.TruckManual.summarizeLines(rows);
      return {
        id: t.id, kind: 'Manual', size: summary.size, mt: summary.totalMT,
        odc: window.TruckManual.odcLabel(summary),
        customers: [...new Set(rows.map(r => r.shipTo))], cities: summary.cities,
        items: rows.map(r => r.so + '/' + r.soItm + ' (' + fmt(r.totalMT) + ')'),
      };
    }) : [];
    return manual.concat(auto);
  }

  function renderUnresolved() { return buildUnresolved(); }
  function buildUnresolved() {
    const rows=state.result.rows.filter(r=>!r.cityResolved&&r.totalMT>0), map=new Map();
    rows.forEach(r=>{const key=r.shipTo+'||'+r.cityRaw;if(!map.has(key))map.set(key,{key,customer:r.shipTo,city:r.cityRaw,mt:0});map.get(key).mt+=r.totalMT;});
    const list=[...map.values()];
    return '<section class="block"><div class="block-head"><h2>Unresolved destinations <span class="count-chip">'+list.length+'</span></h2><div class="block-desc">These are excluded from automatic clubbing.</div></div>'+(list.length?'<div class="table-scroll"><table><thead><tr><th>Customer</th><th>Destination</th><th class="num">Pending MT</th><th>Resolve</th></tr></thead><tbody>'+list.map(x=>'<tr><td>'+esc(x.customer)+'</td><td>'+esc(x.city)+'</td><td class="num">'+fmt(x.mt)+'</td><td><input class="search-input" data-resolve-input="'+attr(x.key)+'" placeholder="city or lat, lng" style="width:180px"><button class="btn" data-resolve="'+attr(x.key)+'">Resolve</button></td></tr>').join('')+'</tbody></table></div>':'<div class="empty-state">Every destination resolved to a known city.</div>')+(state.fuzzy.length?'<p class="block-desc">Autocorrected: '+state.fuzzy.map(x=>esc(x.from)+' → '+esc(x.to)).join(', ')+'</p>':'')+'</section>';
  }

  function buildManualTruck(rowIndexes, qty, overrides=[]) {
    const id='M'+String(state.manualSeq++).padStart(3,'0'); state.manual.push({id,rowIndexes,qty,overrides}); render();
  }
  function renderZonePlan() {
    return renderSummary()+'<section class="block"><div class="block-head"><h2>Manual FTL builder</h2><div class="block-desc">Select dispatch lines below; total must be ≤40 MT. Available tonnage already excludes quantities on prior manual FTLs.</div></div>'+renderManualPicker()+'</section>';
  }
  // SO/item -> id of the auto truck that already carries it ('' -> 'LTL').
  function soTruckIndex() {
    const key = 'soTruck|' + viewVer + '|' + state.placed.size + '|' + state.manual.length;
    let map = viewCache.get(key);
    if (map) return map;
    map = new Map();
    (state.result?.trucks || []).forEach(t => t.lines.forEach(l => l.soBreakdown.forEach(([so]) => { if (!map.has(so)) map.set(so, t.id); })));
    viewCache.set(key, map);
    return map;
  }
  function renderManualPicker() {
    const used=new Map();state.manual.forEach(t=>t.rowIndexes.forEach(i=>used.set(i,(used.get(i)||0)+(t.qty?.[i]||0))));
    // Which auto truck already carries each SO/item, resolved once for the whole plan.
    const soTruck=soTruckIndex();
    const manualPass=r=>L.matchesPlanFilter(state.planFilter,{group:L.htcGroup(r.htc),lcSoon:L.isLcSoon(r.lcTs),ageing:r.ageing});
    const rows=state.result.rows.filter(r=>r.totalMT-(used.get(r.rowIndex)||0)>.005&&manualPass(r)&&matchesSearch([[r.so+'/'+r.soItm]],[r.cityRaw]));
    const selected=new Set();
    const html='<div class="mf-bar"><span id="manualSummary" aria-live="polite">0 lines selected · 0.00 MT</span><button class="btn primary" id="makeManual" disabled>Create manual FTL (≤40 MT)</button></div><div class="table-scroll"><table class="mf-table"><thead><tr><th>Select</th><th>State</th><th>Destination</th><th>Customer</th><th>SO/item</th><th class="num">Available MT</th><th>ODC</th><th>Dimensions</th><th>Auto truck</th></tr></thead><tbody>'+rows.map(r=>'<tr><td><input type="checkbox" data-manual-row="'+r.rowIndex+'" aria-label="Select '+attr(r.so+'/'+r.soItm)+'"></td><td>'+esc(stateOfCity(r.cityRaw)||'Unknown')+'</td><td>'+esc(r.cityRaw)+'</td><td>'+esc(r.shipTo)+'</td><td class="mono">'+esc(r.so+'/'+r.soItm)+'</td><td class="num">'+fmt(r.totalMT-(used.get(r.rowIndex)||0))+'</td><td>'+(r.isODC?'<span class="pill odc">ODC</span>':'<span class="pill nonodc">NON ODC</span>')+'</td><td>'+fmt(r.widthMm/1000)+' × '+fmt(r.lengthM)+' m</td><td class="muted">'+esc(soTruck.get(r.so+'/'+r.soItm)||'LTL')+'</td></tr>').join('')+'</tbody></table></div>';
    setTimeout(()=>{
      const table=$('.mf-table'); if(!table)return;
      table.addEventListener('change',e=>{if(e.target.matches('[data-manual-row]')){const i=Number(e.target.dataset.manualRow);e.target.checked?selected.add(i):selected.delete(i);const selectedRows=rows.filter(r=>selected.has(r.rowIndex));const selectedMt=selectedRows.reduce((s,r)=>s+r.totalMT-(used.get(r.rowIndex)||0),0);$('#manualSummary').textContent=selected.size+' line(s) selected · '+fmt(selectedMt)+' MT';$('#makeManual').disabled=!selected.size;}});
      $('#makeManual')?.addEventListener('click',()=>{const selectedRows=rows.filter(r=>selected.has(r.rowIndex));const selectedQty=selectedRows.map(r=>({row:r,mt:r.totalMT-(used.get(r.rowIndex)||0)}));const total=selectedQty.reduce((s,x)=>s+x.mt,0);if(total>40){alert('Selected '+fmt(total)+' MT, over the 40 MT limit.');return;}const odc=selectedQty.filter(x=>x.row.isODC).reduce((s,x)=>s+x.mt,0), customers=new Set(selectedRows.map(r=>r.shipToKey));const overrides=[];if(odc>0&&odc<total&&odc/total<.6)overrides.push({code:'odc'});if(customers.size>2)overrides.push({code:'customers'});buildManualTruck(selectedRows.map(r=>r.rowIndex),Object.fromEntries(selectedQty.map(x=>[x.rowIndex,x.mt])),overrides);});
    },0);
    return html;
  }

  // Content bodies (below the tabs) are cached per tab/view so a tab switch only
  // writes markup that was already built. The toolbar and the Unresolved block sit
  // outside the cache: the toolbar holds the search box (never rebuild it while the
  // user is typing) and Unresolved holds inputs the user may be filling in.
  // Manual trucks (M001…) are built from this session's checked lines, so the
  // planner bodies are deliberately not cached — they stay cheap and live.
  function renderTabContent(view, active) {
    if (view === 'planner') return active === 'zone' ? renderZonePlan() : renderPlacement('manual');
    if (active === 'ltl') return cachedView('tab-ltl', renderLtl);
    if (active === 'club-place') return cachedView('tab-club-place', () => renderPlacement('auto'));
    const tier = active === '32' ? '32MT' : active === '28' ? '28_26MT' : '40MT';
    return cachedView('tab-' + active, () => renderTruckTable(tier));
  }

  function renderTabsAndContent() {
    const view=state.view, tabs=TABS[view], active=state.tab[view], tierCounts={};
    const countFor=id=>{tierCounts[id]??=filteredTruckRows(id==='40'?'40MT':id==='32'?'32MT':'28_26MT').length;return tierCounts[id];};
    // Only the Auto Club tabs carry a live truck count chip (nullish assignment:
    // a tier can legitimately hold zero trucks, so don't assign on falsiness).
    const buttons=tabs.map(([id,label])=>'<button class="tab-btn '+(active===id?'active':'')+'" data-tab="'+id+'"'+focusMark(id)+' role="tab" aria-selected="'+(active===id)+'">'+label+(view==='club'&&(id==='40'||id==='32'||id==='28')?'<span class="count-chip">'+countFor(id)+'</span>':'')+'</button>').join('');
    const content=renderTabContent(view, active);
    return '<div class="tabs" role="tablist">'+buttons+'</div>'+(view==='club'?renderTruckToolbar():'')+content+renderUnresolved();
  }

  function renderTruckToolbar() {
    return '<div class="truck-toolbar"><label class="sr-only" for="planSearch">Search plan rows</label><input class="search-input" id="planSearch" type="search" placeholder="Search SO, item, or destination…" value="'+attr(state.searchText)+'"><button class="btn primary" id="recompute" '+(state.placed.size&&!state.recomputing?'':'disabled')+'>'+(state.recomputing?'<i class="spin"></i> Recomputing…':'Recompute remaining (unplaced only)')+'</button><span class="toolbar-note">'+(state.placed.size?state.placed.size+' truck(s) locked as placed.':'Mark a truck as placed before recomputing.')+'</span></div>';
  }

  function renderResults() {
    const root=$('#results');
    trimSearchCache();
    if(!state.result&&(state.pendingBuild||state.building)&&!state.busy){
      root.innerHTML='<div class="empty-state">'+(state.building?'<style>@keyframes tdsp{to{transform:rotate(360deg)}}</style><div style="width:28px;height:28px;margin:0 auto 12px;border:3px solid rgba(var(--primary-rgb),.25);border-top-color:var(--primary);border-radius:50%;animation:tdsp .8s linear infinite"></div>Building truck plan from '+state.rawRows.length+' rows …<div style="max-width:360px;height:8px;margin:14px auto 6px;border-radius:99px;background:rgba(var(--primary-rgb),.15);overflow:hidden"><div id="planBar" style="height:100%;width:2%;background:var(--primary);transition:width .2s"></div></div><div class="muted" id="planPct">starting…</div>':'All files loaded ('+state.rawRows.length+' dispatch rows). Click <b>▶ Run</b> above to build the truck plan.')+'</div>';
      return;
    }
    if(!state.result){root.innerHTML=state.statusError?'<div class="status-line error">'+esc(state.status)+'</div>':'<div class="empty-state">Loading dispatch plan from Drive…</div>';return;}
    // Bring back the control that had focus (and its caret) after the markup is
    // rebuilt, so ticking a truck checkbox does not throw the user back to the top
    // of the page. Writing HTML this way, not via innerHTML, avoids replacing the
    // nodes the listeners are attached to a moment later.
    const act=document.activeElement, focusSel=act&&root.contains(act)&&act.dataset?focusSelFor(act):null;
    const caret=focusSel?{start:act.selectionStart,end:act.selectionEnd}:null;
    const html=renderKpis(state.result)+(state.view==='club'?renderPlanPills(state.result):'')+renderTabsAndContent();
    const doc=new DOMParser().parseFromString('<!doctype html><body>'+html+'</body>','text/html');
    root.replaceChildren(...Array.from(doc.body.childNodes));
    labelTableCells(root);
    if(focusSel){const n=root.querySelector(focusSel);if(n){n.focus();try{caret&&n.setSelectionRange&&n.setSelectionRange(caret.start,caret.end);}catch{}}}
    $$('[data-filter]').forEach(b=>{
      b.addEventListener('click',()=>{state.planFilter=b.dataset.filter;render();});
      // role="button" div, not a real <button>: Enter/Space activation isn't free.
      b.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();b.click();}});
    });
    $$('[data-tab]').forEach(b=>b.addEventListener('click',()=>{if(state.tab[state.view]===b.dataset.tab)return;state.tab[state.view]=b.dataset.tab;render();}));
    $$('[data-place]').forEach(box=>box.addEventListener('change',()=>{box.checked?state.placed.add(box.dataset.place):state.placed.delete(box.dataset.place);render();}));
    $$('[data-route]').forEach(button=>button.addEventListener('click',()=>{
      const truck=state.result.trucks.find(t=>t.id===button.dataset.route); if(!truck)return;
      const stops=truck.lines.filter(l=>Array.isArray(l.coords)).slice().sort((a,b)=>E.haversineKm([20.8404,85.1512],a.coords)-E.haversineKm([20.8404,85.1512],b.coords));
      const destination=stops[stops.length-1]?.coords; if(!destination){alert('No mapped destination coordinates for this truck.');return;}
      const waypoints=stops.slice(0,-1).map(l=>l.coords.join(',')).join('|');
      const url='https://www.google.com/maps/dir/?api=1&origin=20.8404,85.1512&destination='+encodeURIComponent(destination.join(','))+(waypoints?'&waypoints='+encodeURIComponent(waypoints):'')+'&travelmode=driving';
      window.open(url,'_blank','noopener');
    }));
    $$('[data-csv]').forEach(b=>b.addEventListener('click',()=>$('#csv-'+b.dataset.csv)?.classList.toggle('hidden')));
    $$('[data-sum]').forEach(row=>row.addEventListener('click',()=>{row.classList.toggle('sum-selected');}));
    $$('[data-unplace]').forEach(b=>b.addEventListener('click',()=>{if(b.dataset.unplace.startsWith('M'))state.manual=state.manual.filter(t=>t.id!==b.dataset.unplace);else state.placed.delete(b.dataset.unplace);render();}));
    $('#planSearch')?.addEventListener('input',e=>{state.searchText=e.target.value;renderResults();});
    $('#recompute')?.addEventListener('click',recomputeRemaining);
    $$('[data-resolve]').forEach(b=>b.addEventListener('click',()=>resolveUnresolved(b.dataset.resolve)));
  }

  // Stable selector for the control that had focus, so the same element can be
  // found again after the results markup is rebuilt.
  let focusSeq = 0, lastFocus = null;
  function focusMark(value) {
    const key = lastFocus && lastFocus.name === 'data-tab' && lastFocus.value === value ? lastFocus.key : null;
    return key ? ' data-focus="' + key + '"' : '';
  }
  function focusSelFor(el) {
    let name = '', value = '';
    if (el.id) return '#' + CSS.escape(el.id);
    if (el.dataset) {
      for (const n of ['place', 'manualRow', 'resolveInput', 'tab', 'filter']) {
        if (el.dataset[n] != null) { name = 'data-' + n.replace(/[A-Z]/g, c => '-' + c.toLowerCase()); value = el.dataset[n]; break; }
      }
    }
    if (!name) return null;
    if (!el.__focusKey) el.__focusKey = 'f' + (++focusSeq);
    lastFocus = { name, value, key: el.__focusKey };
    return '[' + name + '="' + CSS.escape(value) + '"][data-focus="' + el.__focusKey + '"]';
  }

  async function resolveUnresolved(key) {
    const item=key.split('||'), city=item[1], input=$('[data-resolve-input="'+CSS.escape(key)+'"]');
    const parsed=window.TruckCityOverrides.parseResolveInput(input?.value,E.resolveCity,cityTable);
    if(!parsed){alert('Enter a recognized Indian city or coordinates (lat, lng).');return;}
    if((state.placed.size||state.manual.length)&&!window.confirm('Resolving this destination rebuilds the plan and clears vehicle placement and manual trucks. Continue?'))return;
    cityTable[E.normalizeCityKey(city)]=parsed.coords;
    window.TruckCityOverrides.saveCityOverride(E.normalizeCityKey(city),parsed.coords);
    state.placed.clear();state.manual=[];state.manualSeq=1;
    state.result=await runAllocate(state.rawRows);invalidateViewCache();render();
  }

  async function recomputeRemaining(){
    if(!state.result||!state.placed.size||state.recomputing)return;
    const locked=state.result.trucks.filter(t=>state.placed.has(t.id)), used=new Map();
    locked.forEach(t=>t.lines.forEach(l=>l.soBreakdown.forEach(([so,v])=>used.set(so,(used.get(so)||0)+v.mt))));
    const remaining=state.rawRows.map(r=>{const key=r['SO No.']+'/'+r['SOItm'];const qty=Math.max(0,(Number(r['Dispatch Plan'])||0)-(Number(r['Under Loading'])||0)-(used.get(key)||0));return qty>.005?{...r,'Dispatch Plan':qty,'Under Loading':0}:null;}).filter(Boolean);
    state.recomputing=true;render();
    await new Promise(resolve=>setTimeout(resolve,30));
    try{
      const recomputed=await runAllocate(remaining);recomputed.trucks.forEach(t=>t.id='R-'+t.id);
      state.result={...state.result,trucks:locked.concat(recomputed.trucks),ltl:recomputed.ltl,ltlClusters:recomputed.ltlClusters,ltlUnresolved:recomputed.ltlUnresolved};
      state.placed=new Set(locked.map(t=>t.id));
      invalidateViewCache();
      setStatus('Recomputed remaining plan; '+locked.length+' truck(s) locked.');
    }catch(err){console.error(err);setStatus('Could not recompute remaining plan: '+err.message,true);}
    finally{state.recomputing=false;render();}
  }

  function render() {
    if(!state.result)invalidateViewCache();   // no plan -> nothing to keep hot
    renderDbStrip();renderViewSwitch();renderUploads();renderResults();
    $('#legend').style.display=state.result?'flex':'none';
  }

  function resetAll(){
    state.view='planner';state.result=null;state.rawRows=null;state.placed.clear();state.manual=[];state.searchText='';
    state.fileUploaded=false;invalidateViewCache();
    render();refreshDatabase();
  }
  window.__hub_handle_reset=resetAll;
  window.addEventListener('message', e => {
    if (e.source === window.parent && e.data?.type === 'refresh-truck-sheets') refreshDatabase();
  });
  window.__hub_handle_theme=function(value){ if(window.jsplTheme)window.jsplTheme.apply(value); };
  window.addEventListener('message',e=>{const m=e.data||{};if(m.type==='theme'&&window.__hub_handle_theme)window.__hub_handle_theme(m.value);if(m.type==='reset')resetAll();});
  if(window.parent&&window.parent!==window){try{window.parent.postMessage({type:'ready'},'*');}catch{}}

  function boot(){
    try{const raw=localStorage.getItem(F.SOB_STORAGE_KEY);if(raw){state.sob=JSON.parse(raw);state.sobMode='saved locally';state.sobStatus='Saved SOB loaded from this browser.';}}catch{}
    window.TruckManual={truckRows:(t,by)=>t.rowIndexes.map(i=>{const r=by.get(i);return r?{...r,totalMT:t.qty?.[i]??r.totalMT}:null;}).filter(Boolean),summarizeLines:rows=>{const totalMT=rows.reduce((s,r)=>s+r.totalMT,0),odcMT=rows.filter(r=>r.isODC).reduce((s,r)=>s+r.totalMT,0);return{size:totalMT<=28?'28/26 MT':totalMT<=32?'32 MT':totalMT<=40?'40 MT':'Over 40 MT',totalMT,odcMT,nonOdcMT:totalMT-odcMT,odcShare:totalMT?odcMT/totalMT*100:0,cities:[...new Set(rows.map(r=>r.cityRaw))]};},odcLabel:s=>s.odcMT<=.005?'Non-ODC':s.nonOdcMT<=.005?'ODC':'Mixed '+s.odcShare.toFixed(0)+'% ODC'};
    window.TruckCityOverrides=window.TruckCityOverrides||{};
    window.TruckCityOverrides.loadCityOverrides(cityTable);
    window.TruckFormat={fmt,money,toCsv,allDimensionEntries:allDims};
    window.TruckEngine=E;window.TruckFreight=F;window.TruckLc=L;
    window.TruckManual=window.TruckManual;
    window.TruckCityOverrides=window.TruckCityOverrides;
    render();
    refreshDatabase(true);   // quiet: no full-screen boot spinner on top of the shell
    window.TruckColumnResize?.installColumnResize?.();
    $('#boot-status').style.display='none';
  }

  // Hook uploads while maintaining the file input's normal override path.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
