(function () {
  var fab = document.getElementById('aiChatFab');
  var drawer = document.getElementById('aiChatDrawer');
  var msgsEl = document.getElementById('aiMsgs');
  var pendEl = document.getElementById('aiPending');
  var form = document.getElementById('aiForm');
  var input = document.getElementById('aiInput');
  var sendBtn = document.getElementById('aiSendBtn');
  var histBtn = document.getElementById('aiHistBtn');
  var histLabel = document.getElementById('aiHistLabel');
  var histMenu = document.getElementById('aiHistMenu');
  var histSearch = document.getElementById('aiHistSearch');
  var histList = document.getElementById('aiHistList');
  var histCount = document.getElementById('aiHistCount');
  var modelBtn = document.getElementById('aiModelBtn');
  var modelLabel = document.getElementById('aiModelLabel');
  var modelMenu = document.getElementById('aiModelMenu');
  var modelList = document.getElementById('aiModelList');
  var menuStatus = document.getElementById('aiMenuStatus');
  var statusDot = document.getElementById('aiStatusDot');
  var ctxBtn = document.getElementById('aiCtxBtn');
  var ctxLabel = document.getElementById('aiCtxLabel');
  var syncPill = document.getElementById('aiSyncPill');
  var fileInput = document.getElementById('aiFileInput');
  var lightbox = document.getElementById('aiLightbox');
  var lightboxImg = document.getElementById('aiLightboxImg');
  var lightboxName = document.getElementById('aiLightboxName');
  var lightboxDl = document.getElementById('aiLightboxDl');
  var lightboxClose = document.getElementById('aiLightboxClose');
  var lightboxBar = document.getElementById('aiLightboxBar');
  function openLightbox(src, name) {
    if (!src) return;
    lightboxImg.src = src;
    lightboxName.textContent = name || 'Image preview';
    lightboxDl.href = src;
    lightboxDl.setAttribute('download', (name || 'image.png').replace(/[^a-zA-Z0-9._-]/g, '_'));
    lightbox.classList.add('open');
  }
  function closeLightbox() { lightbox.classList.remove('open'); lightboxImg.src = ''; }
  if (!fab || !drawer || !msgsEl || !form) return;
  // Portal popovers to <body> so they escape #aiChatDrawer's backdrop-filter root and genuinely blur messages & dashboard behind them!
  if (histMenu && histMenu.parentNode !== document.body) document.body.appendChild(histMenu);
  if (modelMenu && modelMenu.parentNode !== document.body) document.body.appendChild(modelMenu);

  function positionMenu(menuEl, anchorEl, above) {
    if (!menuEl || !anchorEl) return;
    var r = anchorEl.getBoundingClientRect();
    var vv = window.visualViewport;
    var vw = vv ? vv.width : window.innerWidth;
    var vh = vv ? vv.height : window.innerHeight;
    var ox = vv ? vv.offsetLeft : 0;
    var oy = vv ? vv.offsetTop : 0;
    var mw = menuEl.offsetWidth || Math.min(300, vw - 32);
    var left = Math.max(ox + 16, Math.min(r.left, ox + vw - mw - 16));
    menuEl.style.left = Math.round(left) + 'px';
    menuEl.style.maxWidth = Math.max(200, Math.round(vw - 32)) + 'px';
    if (above) {
      menuEl.style.top = 'auto';
      menuEl.style.bottom = Math.max(12, Math.round(window.innerHeight - r.top + 8)) + 'px';
      menuEl.style.maxHeight = Math.max(140, Math.min(340, Math.round(r.top - oy - 24))) + 'px';
    } else {
      menuEl.style.bottom = 'auto';
      var topPos = Math.max(oy + 12, Math.round(r.bottom + 8));
      menuEl.style.top = topPos + 'px';
      menuEl.style.maxHeight = Math.max(160, Math.min(380, Math.round(oy + vh - topPos - 16))) + 'px';
    }
  }
  if (window.visualViewport) {
    var onVv = function () {
      updateChatTopBound();
      if (histMenu.classList.contains('open')) positionMenu(histMenu, histBtn, false);
      if (modelMenu.classList.contains('open')) positionMenu(modelMenu, modelBtn.closest('.ai-composer') || modelBtn, true);
    };
    window.visualViewport.addEventListener('resize', onVv);
    window.visualViewport.addEventListener('scroll', onVv);
  }

  var STORE_KEY = 'jspl-ai-threads-v2';
  var SPARK_SVG = '<img class="ai-jindal-mark" src="public/assets/jindal-mark-mono.png" alt="" aria-hidden="true">';
  var COPY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
  var ZOOM_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>';
  var FILE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>';
  var CHK_SVG = '<svg class="ai-opt-chk" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';

  var models = [
    { id: 'auto', label: 'Nemotron Auto', desc: 'Rotates 3 verified working models' },
    { id: 'nvidia/nemotron-3.5-super-vl-120b-a12b', label: 'Nemotron 3.5 Super 120B (Vision)', desc: 'Fastest & most reliable (95% OK) + images' },
    { id: 'qwen/qwen4-35b-a3b', label: 'Qwen 4 35B', desc: 'Strong data, code & math (78% OK)' },
    { id: 'nvidia/nemotron-3.5-lightning-30b-a3b', label: 'Nemotron 3.5 Lightning 30B', desc: 'Fast Nemotron no-think (73% OK)' },
  ];

  var selectedModel = 'auto';
  var includeDashboard = true;
  var threads = [];
  var activeThreadId = null;
  var history = [];
  var pendingMedia = [];
  var checkedStatus = false;
  var loadedCloud = false;
  var busy = false;
  var isAdminUser = false;
  var profileFirstName = '';
  function resolveFirstName() {
    if (profileFirstName) return profileFirstName;
    try {
      var un = document.getElementById('userName');
      var txt = un ? (un.textContent || '').trim() : '';
      if (txt && txt.indexOf('@') === -1) {
        profileFirstName = txt.split(/\s+/)[0];
        return profileFirstName;
      }
      if (txt && txt.indexOf('@') !== -1) {
        var pre = txt.split('@')[0].replace(/[._-]+/g, ' ').trim().split(/\s+/)[0];
        if (pre) {
          profileFirstName = pre.charAt(0).toUpperCase() + pre.slice(1).toLowerCase();
          return profileFirstName;
        }
      }
    } catch (e) {}
    return '';
  }
  var FRIENDLY_ERR = "I couldn't respond just now — please tap Retry and I'll give it another shot.";
  var THINK_USED_KEY = 'jspl-ai-used-think-v1';
  var THINK_BANK_KEY = 'jspl-ai-think-bank-v1';
  var usedThinkSet = new Set();
  var aiThinkBank = [];
  try {
    var savedUsed = JSON.parse(sessionStorage.getItem(THINK_USED_KEY) || '[]');
    if (Array.isArray(savedUsed)) savedUsed.slice(-300).forEach(function (s) { usedThinkSet.add(String(s)); });
  } catch (e) {}
  try {
    var savedBank = JSON.parse(localStorage.getItem(THINK_BANK_KEY) || '[]');
    if (Array.isArray(savedBank)) aiThinkBank = savedBank.map(function (s) { return String(s || '').trim(); }).filter(Boolean).slice(-500);
  } catch (e) {}
  function normThink(s) {
    return String(s || '').toLowerCase().replace(/[….!?\s]+$/g, '').replace(/\s+/g, ' ').trim();
  }
  function saveThinkBank(newVerbs) {
    if (!Array.isArray(newVerbs) || !newVerbs.length) return 0;
    var seen = new Set(aiThinkBank.map(normThink));
    var added = 0;
    newVerbs.forEach(function (v) {
      var s = String(v || '').trim();
      var n = normThink(s);
      if (!s || !n || seen.has(n)) return;
      seen.add(n);
      aiThinkBank.push(s);
      added++;
    });
    if (added > 0) {
      if (aiThinkBank.length > 500) aiThinkBank = aiThinkBank.slice(-500);
      try { localStorage.setItem(THINK_BANK_KEY, JSON.stringify(aiThinkBank)); } catch (e) {}
    }
    return added;
  }
  function hydrateThinkVerbBank() {
    fetch('/api/ai/chat?thinkVerbs=1', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { if (d && Array.isArray(d.verbs)) saveThinkBank(d.verbs); })
      .catch(function () {});
  }
  function markThinkUsed(s) {
    var n = normThink(s);
    if (!n) return;
    usedThinkSet.add(n);
    try {
      var arr = Array.from(usedThinkSet);
      if (arr.length > 300) { arr = arr.slice(-300); usedThinkSet = new Set(arr); }
      sessionStorage.setItem(THINK_USED_KEY, JSON.stringify(arr));
    } catch (e) {}
  }
  var thinkQueue = [];
  var thinkTimer = null;
  var thinkClockTimer = null;
  var thinkStartedAt = 0;
  var thinkElapsed = '0.0s';
  var thinkAbort = null;
  var thinkWord = 'Thinking…';

  function pickFromStoredAiBank() {
    if (!aiThinkBank.length) return 'Thinking…';
    var unused = aiThinkBank.filter(function (s) { return !usedThinkSet.has(normThink(s)); });
    if (unused.length) return unused[Math.floor(Math.random() * unused.length)];
    // Every AI-stored verb has been shown — clear cycle tracking so we reshuffle the AI-built bank
    usedThinkSet.clear();
    try { sessionStorage.removeItem(THINK_USED_KEY); } catch (e) {}
    return aiThinkBank[Math.floor(Math.random() * aiThinkBank.length)];
  }

  function nextUniqueThinkPhrase() {
    while (thinkQueue.length) {
      var cand = thinkQueue.shift();
      if (cand && !usedThinkSet.has(normThink(cand))) {
        markThinkUsed(cand);
        return cand;
      }
    }
    var fromBank = pickFromStoredAiBank();
    if (fromBank && fromBank !== 'Thinking…') markThinkUsed(fromBank);
    return fromBank;
  }

  function swapThinkWordEl(nextText) {
    var el = msgsEl.querySelector('.ai-think-word');
    if (!el) return;
    el.classList.add('is-out');
    setTimeout(function () {
      if (!busy) return;
      var cur = msgsEl.querySelector('.ai-think-word');
      if (!cur) return;
      cur.textContent = nextText;
      cur.classList.remove('is-out');
      cur.style.animation = 'none';
      void cur.offsetWidth;
      cur.style.animation = '';
    }, 180);
  }

  function fetchAiThinkPhrases(promptText, pageTitle) {
    if (thinkAbort) { try { thinkAbort.abort(); } catch (e) {} }
    thinkAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var exclude = Array.from(usedThinkSet).slice(-50);
    fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: thinkAbort ? thinkAbort.signal : undefined,
      body: JSON.stringify({
        mode: 'think_phrases',
        prompt: String(promptText || '').slice(0, 180),
        pageTitle: String(pageTitle || '').slice(0, 60),
        exclude: exclude,
        count: 8,
      }),
    }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !Array.isArray(d.phrases) || !d.phrases.length) return;
        // Persist EVERY AI-invented verb in localStorage so it is stored and reused later!
        saveThinkBank(d.phrases);
        if (!busy) return;
        var added = 0;
        d.phrases.forEach(function (ph) {
          var s = String(ph || '').trim();
          var n = normThink(s);
          if (!n || usedThinkSet.has(n)) return;
          if (thinkQueue.some(function (q) { return normThink(q) === n; })) return;
          thinkQueue.push(s);
          added++;
        });
        // As soon as the first fresh AI verb lands (or if we were showing bootstrap "Thinking…"), swap to it!
        if (added && (thinkWord === 'Thinking…' || Date.now() - thinkStartedAt < 2200)) {
          thinkWord = nextUniqueThinkPhrase();
          swapThinkWordEl(thinkWord);
        }
      }).catch(function () { /* silent non-fatal */ });
  }

  function startThinking(promptText, pageTitle) {
    stopThinking();
    thinkQueue = [];
    thinkStartedAt = Date.now();
    thinkElapsed = '0.0s';
    thinkWord = nextUniqueThinkPhrase(promptText);
    fetchAiThinkPhrases(promptText, pageTitle);
    thinkTimer = setInterval(function () {
      if (!busy) { stopThinking(); return; }
      thinkWord = nextUniqueThinkPhrase(promptText);
      swapThinkWordEl(thinkWord);
      if (thinkQueue.length === 0 && Date.now() - thinkStartedAt < 14000) {
        fetchAiThinkPhrases(promptText, pageTitle);
      }
    }, 2600);
    thinkClockTimer = setInterval(function () {
      if (!busy) { stopThinking(); return; }
      thinkElapsed = ((Date.now() - thinkStartedAt) / 1000).toFixed(1) + 's';
      var tEl = msgsEl.querySelector('.ai-think-time');
      if (tEl) tEl.textContent = thinkElapsed;
    }, 100);
  }
  function stopThinking() {
    if (thinkTimer) { clearInterval(thinkTimer); thinkTimer = null; }
    if (thinkClockTimer) { clearInterval(thinkClockTimer); thinkClockTimer = null; }
  }

  function genId() {
    return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : ('t-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7));
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtB(b) { b = Number(b) || 0; return b < 1024 ? b + 'B' : (b / 1024).toFixed(1) + 'KB'; }
  function fmtIst(ts) {
    var d = new Date(Number(ts) || Date.now());
    if (isNaN(d.getTime())) return '';
    try {
      var dp = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' }).format(d);
      var tp = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true }).format(d).toUpperCase();
      return dp + ', ' + tp + ' IST';
    } catch (e) { return d.toLocaleTimeString() + ' IST'; }
  }
  function relTime(ts) {
    var diff = Math.max(0, Math.floor((Date.now() - (Number(ts) || Date.now())) / 1000));
    if (diff < 60) return 'just now';
    if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
    if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
    return Math.floor(diff / 86400) + 'd ago';
  }
  function deriveTitle(msgs) {
    var first = (msgs || []).find(function (m) { return m.role === 'user' && (m.content || (m.media && m.media.length)); });
    if (!first) return 'New chat';
    if (first.content) return String(first.content).replace(/\s+/g, ' ').trim().slice(0, 44);
    return (first.media && first.media[0] && first.media[0].name) ? first.media[0].name.slice(0, 36) : 'Image chat';
  }

  try {
    var cached = JSON.parse(sessionStorage.getItem(STORE_KEY) || 'null');
    if (cached && Array.isArray(cached.threads)) {
      threads = cached.threads.slice(0, 25);
      activeThreadId = cached.activeThreadId || (threads[0] && threads[0].id) || genId();
      var cur = threads.find(function (t) { return t.id === activeThreadId; });
      if (cur) history = (cur.messages || []).slice(-36);
    } else {
      activeThreadId = genId();
    }
  } catch (e) { activeThreadId = genId(); }

  function saveLocal() {
    try {
      var compactThreads = threads.slice(0, 25).map(function (t) {
        return {
          id: t.id, title: t.title, updatedAt: t.updatedAt,
          messages: (t.messages || []).slice(-36).map(function (m) {
            return Object.assign({}, m, m.media ? { media: m.media.map(function (x) { return x.kind === 'image' ? { kind: 'image', name: x.name, thumb: x.thumb, size: x.size } : { kind: 'file', name: x.name, size: x.size, preview: x.preview }; }) } : {});
          }),
        };
      });
      sessionStorage.setItem(STORE_KEY, JSON.stringify({ activeThreadId: activeThreadId, threads: compactThreads }));
    } catch (e) {}
  }

  // ── Live Active Dashboard Page Reader (#pageFrame same-origin iframe) ──
  function getActiveFrameInfo() {
    var frame = document.getElementById('pageFrame');
    if (!frame || !frame.getAttribute('src')) return null;
    try {
      var doc = frame.contentDocument || (frame.contentWindow && frame.contentWindow.document);
      if (!doc || !doc.body) return null;
      var rawPath = frame.getAttribute('src') || '';
      var file = rawPath.split('?')[0].split('/').pop() || 'Page';
      var title = (doc.title || '').replace(/\s*[-|•·].*$/, '').trim() || file.replace(/\.html$/i, '').replace(/-/g, ' ');
      return { doc: doc, title: title, file: file };
    } catch (e) {
      return null;
    }
  }

  function updateCtxBadge() {
    var info = getActiveFrameInfo();
    if (!includeDashboard) {
      ctxBtn.classList.remove('on');
      ctxBtn.setAttribute('aria-pressed', 'false');
      ctxLabel.textContent = 'Page off';
      ctxBtn.title = 'Dashboard reading paused — click to enable';
      return;
    }
    ctxBtn.classList.add('on');
    ctxBtn.setAttribute('aria-pressed', 'true');
    ctxLabel.textContent = info ? info.title.slice(0, 18) : 'Live data';
    ctxBtn.title = info
      ? 'Reading live page: ' + info.title + ' + authorized datasets (click to toggle)'
      : 'Reading authorized live dashboard datasets (click to toggle)';
  }

  function getActiveDocs() {
    var info = getActiveFrameInfo();
    if (!info) return null;
    var docs = [{ doc: info.doc, label: info.title }];
    // Include nested sub-iframes (e.g. SMS-Heat-Planner.html -> Daily / Monthly planner)
    try {
      info.doc.querySelectorAll('iframe').forEach(function (sub) {
        if (!sub.getAttribute('src') || sub.offsetParent === null) return;
        try {
          var sd = sub.contentDocument || (sub.contentWindow && sub.contentWindow.document);
          if (sd && sd.body) docs.push({ doc: sd, label: (sd.title || sub.getAttribute('src') || 'Sub-view').slice(0, 40) });
        } catch (e) {}
      });
    } catch (e) {}
    return { info: info, docs: docs };
  }

  function readActivePageContext() {
    if (!includeDashboard) return null;
    var bundle = getActiveDocs();
    if (!bundle) return null;
    var info = bundle.info;
    var chunks = [];

    bundle.docs.forEach(function (entry) {
      var doc = entry.doc;
      var prefix = bundle.docs.length > 1 ? '[' + entry.label + '] ' : '';

      // 1. Available clickable tabs / nav controls (so AI can switch tabs!)
      var tabs = [];
      var activeTabs = [];
      doc.querySelectorAll('[role="tab"], .tab, .tab-btn, .view-tabs button, .tabs button, .seg button, .nav-btn, .subtab').forEach(function (el) {
        if (el.offsetParent === null || tabs.length >= 16) return;
        var t = (el.innerText || '').replace(/\s+/g, ' ').trim();
        if (!t || t.length > 42) return;
        if (tabs.indexOf(t) === -1) tabs.push(t);
        if (el.getAttribute('aria-selected') === 'true' || el.classList.contains('active') || el.classList.contains('on') || el.classList.contains('act')) {
          if (activeTabs.indexOf(t) === -1) activeTabs.push(t);
        }
      });
      if (activeTabs.length) chunks.push(prefix + 'Active tab: ' + activeTabs.join(', '));
      if (tabs.length) chunks.push(prefix + 'Available tabs: ' + tabs.join(' | '));

      // 2. Visible KPI / summary cards
      var kpis = [];
      doc.querySelectorAll('.kpi, .stat-card, .metric-card, .summary-card, .card-kpi, [class*="kpi"], [class*="stat-box"]').forEach(function (el) {
        if (kpis.length >= 16 || el.offsetParent === null) return;
        var t = (el.innerText || '').replace(/\s+/g, ' ').trim();
        if (t && t.length >= 3 && t.length <= 120 && kpis.indexOf(t) === -1) kpis.push(t);
      });
      if (kpis.length) chunks.push(prefix + 'KPIs / Stats:\n- ' + kpis.join('\n- '));

      // 3. Available filter inputs / dropdowns & current values
      var filters = [];
      doc.querySelectorAll('select, input[type="text"], input[type="search"], input[type="date"]').forEach(function (el) {
        if (filters.length >= 12 || el.offsetParent === null || el.type === 'password') return;
        var val = el.tagName === 'SELECT' ? (el.options[el.selectedIndex] ? el.options[el.selectedIndex].text : '') : el.value;
        var lbl = el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.name || el.id || el.tagName.toLowerCase();
        filters.push(lbl + '=' + (String(val || '').trim().slice(0, 40) || '(empty)'));
      });
      if (filters.length) chunks.push(prefix + 'Controls: ' + filters.join(', '));

      // 4. HTML tables + ARIA grids
      var tblCount = 0;
      doc.querySelectorAll('table, [role="table"], [role="grid"]').forEach(function (tbl) {
        if (tblCount >= 2 || tbl.offsetParent === null) return;
        var rows = [];
        tbl.querySelectorAll('tr, [role="row"]').forEach(function (tr) {
          if (rows.length >= 20 || tr.offsetParent === null) return;
          var cells = [];
          tr.querySelectorAll('th, td, [role="columnheader"], [role="cell"], [role="gridcell"]').forEach(function (c) {
            if (cells.length >= 11) return;
            cells.push((c.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 34));
          });
          if (cells.some(function (x) { return x; })) rows.push(cells.join(' | '));
        });
        if (rows.length >= 2) {
          tblCount++;
          var totalRows = tbl.querySelectorAll('tbody tr, [role="row"]').length;
          chunks.push(prefix + 'Table ' + tblCount + ' (' + totalRows + ' rows):\n' + rows.join('\n'));
        }
      });

      // 5. Fallback body text excerpt for React card/canvas/map pages
      if (tblCount === 0) {
        var bodyText = (doc.body.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 2600);
        if (bodyText) chunks.push(prefix + 'Visible text:\n' + bodyText);
      }
    });

    var text = chunks.join('\n\n').slice(0, 5000);
    return text ? { title: info.title, file: info.file, text: text } : null;
  }

  // ── Safe Universal AI Action Executor ──
  var BLOCKED_ACT_RE = /(delete|remove|drop|purge|wipe|reset|clear\s*all|logout|sign\s*out|overwrite|submit\s*ticket|block\s*user|unapprove)/i;

  function waitForFrameLoad(timeoutMs) {
    return new Promise(function (resolve) {
      var frame = document.getElementById('pageFrame');
      if (!frame) return resolve();
      var done = false;
      function finish() { if (done) return; done = true; setTimeout(resolve, 1100); }
      var t = setTimeout(finish, timeoutMs || 4500);
      frame.addEventListener('load', function onLoad() {
        frame.removeEventListener('load', onLoad);
        clearTimeout(t); finish();
      });
    });
  }

  function showAiNavToast(msg) {
    try {
      var old = document.getElementById('aiNavToast');
      if (old) old.remove();
      var el = document.createElement('div');
      el.id = 'aiNavToast';
      el.textContent = msg;
      el.style.cssText = 'position:fixed;top:18px;left:50%;transform:translateX(-50%);z-index:1300;padding:8px 16px;border-radius:999px;background:rgba(15,23,42,0.88);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border:1px solid rgba(255,255,255,0.18);color:#fff;font:600 12.5px/1.2 var(--font-sans,system-ui,sans-serif);box-shadow:0 10px 28px rgba(0,0,0,0.36);pointer-events:none;transition:opacity 0.25s ease;';
      document.body.appendChild(el);
      setTimeout(function () { el.style.opacity = '0'; setTimeout(function () { if (el.parentNode) el.remove(); }, 260); }, 3600);
    } catch (e) {}
  }

  async function runAiActions(actions) {
    var log = [];
    var needsReread = false;
    var revealedPage = false;
    var pFrame = document.getElementById('pageFrame');
    for (var i = 0; i < (actions || []).length; i++) {
      var a = actions[i];
      if (!a || !a.type) continue;
      if (a.type === 'open_page') {
        if (a.page === 'home') {
          var hb = document.getElementById('homeBtn');
          if (hb) hb.click();
          log.push('Opened Home');
          await new Promise(function (r) { setTimeout(r, 400); });
        } else {
          revealedPage = true;
          var curSrc = (pFrame && pFrame.getAttribute('src')) || '';
          var alreadyOpen = pFrame && curSrc && (curSrc.toLowerCase() === a.page.toLowerCase() || curSrc.toLowerCase().endsWith('/' + a.page.toLowerCase()));
          var fStage = document.getElementById('frameStage');
          var isVisible = fStage && fStage.style.display === 'block';
          if (alreadyOpen && isVisible) {
            log.push('Already on ' + (a.title || a.page));
          } else {
            // Attach load waiter BEFORE starting navigation so cached loads never race past!
            var loadWait = waitForFrameLoad(6500);
            var opener = window.__openInFrame || (typeof openInFrame === 'function' ? openInFrame : null);
            if (opener) {
              try { opener(a.page, a.title || a.page, true); } catch (e) { opener = null; }
            }
            if (!opener && pFrame && fStage) {
              fStage.style.display = 'block';
              var fBox = document.getElementById('frameBox');
              if (fBox) fBox.classList.add('on');
              var tw = document.querySelector('.top-wrapper');
              if (tw) tw.classList.add('hidden-in-frame');
              pFrame.src = a.page;
              try { history.pushState({ path: a.page, title: a.title || '' }, '', '/#/' + encodeURIComponent(a.page)); } catch (e) {}
            }
            log.push('Opened ' + (a.title || a.page));
            await loadWait;
            needsReread = true;
          }
        }
      } else if (a.type === 'click' && a.text && !BLOCKED_ACT_RE.test(a.text)) {
        var bundle = getActiveDocs();
        var clicked = false;
        if (bundle) {
          var needle = a.text.toLowerCase();
          for (var d = 0; d < bundle.docs.length && !clicked; d++) {
            var els = bundle.docs[d].doc.querySelectorAll('button, [role="tab"], a, .tab, .seg button, .view-tabs button');
            for (var k = 0; k < els.length; k++) {
              var el = els[k];
              if (el.offsetParent === null) continue;
              var txt = (el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
              if (!txt || txt.length > 64 || BLOCKED_ACT_RE.test(txt)) continue;
              if (txt.toLowerCase() === needle || txt.toLowerCase().indexOf(needle) !== -1) {
                el.click(); clicked = true; log.push('Clicked ' + txt.slice(0, 28)); needsReread = true;
                await new Promise(function (r) { setTimeout(r, 850); });
                break;
              }
            }
          }
        }
        if (!clicked) log.push('Tab/btn not found: ' + a.text);
      } else if (a.type === 'yard_find' && a.value) {
        // Use PM-Yard's native window.__pmYard bridge (stockData/binMap/binObjects are lexical let/const!)
        var queryVal = String(a.value).trim();
        var yardRes = null;
        for (var attempt = 0; attempt < 34; attempt++) {
          var ydoc = null;
          var ywin = null;
          try {
            if (pFrame && pFrame.contentWindow) {
              ywin = pFrame.contentWindow;
              ydoc = pFrame.contentDocument || ywin.document;
            }
          } catch (e) {}
          if (ywin && ywin.__pmYard && typeof ywin.__pmYard.hasStock === 'function' && ywin.__pmYard.hasStock()) {
            try { yardRes = ywin.__pmYard.findAndFocus(queryVal); } catch (e) {}
            break;
          }
          // Fallback if PM-Yard hasn't finished populating stock yet: keep polling up to ~12s
          if (attempt === 33 && ydoc && ydoc.getElementById('search-box')) {
            var sbox = ydoc.getElementById('search-box');
            sbox.value = queryVal;
            if (ywin && typeof ywin.doSearch === 'function') ywin.doSearch(queryVal);
            else { sbox.dispatchEvent(new Event('input', { bubbles: true })); sbox.dispatchEvent(new Event('change', { bubbles: true })); }
            yardRes = { ok: true, bin: null };
          }
          await new Promise(function (r) { setTimeout(r, 350); });
        }
        if (yardRes && yardRes.ok) {
          log.push(yardRes.bin ? 'Highlighted ' + yardRes.bin + ' · ' + queryVal : 'Filtered 3D Yard: ' + queryVal);
          needsReread = false;
        } else {
          log.push('3D Yard still loading — search ' + queryVal);
        }
      } else if (a.type === 'set_filter') {
        var setOk = false;
        var tgt = String(a.target || '').toLowerCase();
        var explicitId = String(a.id || '').trim();
        for (var fa = 0; fa < 10 && !setOk; fa++) {
          var fb = getActiveDocs();
          if (fb) {
            for (var d2 = 0; d2 < fb.docs.length && !setOk; d2++) {
              var fdoc = fb.docs[d2].doc;
              var fwin = fdoc.defaultView;
              var c = explicitId ? fdoc.getElementById(explicitId) : null;
              if (!c) {
                var ctrls = fdoc.querySelectorAll('input[type="text"], input[type="search"], select');
                for (var m = 0; m < ctrls.length; m++) {
                  var cand = ctrls[m];
                  if (cand.offsetParent === null && !explicitId) continue;
                  var meta = (cand.getAttribute('placeholder') || '') + ' ' + (cand.getAttribute('aria-label') || '') + ' ' + (cand.name || '') + ' ' + (cand.id || '');
                  if (tgt && meta.toLowerCase().indexOf(tgt) === -1 && ctrls.length > 1) continue;
                  c = cand; break;
                }
              }
              if (c) {
                if (c.tagName === 'SELECT') {
                  var opt = Array.prototype.slice.call(c.options).find(function (o) { return (o.text + ' ' + o.value).toLowerCase().indexOf(String(a.value).toLowerCase()) !== -1; });
                  if (opt) { c.value = opt.value; c.dispatchEvent(new Event('change', { bubbles: true })); setOk = true; }
                } else {
                  var setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
                  if (setter) setter.call(c, a.value); else c.value = a.value;
                  c.dispatchEvent(new Event('input', { bubbles: true }));
                  c.dispatchEvent(new Event('change', { bubbles: true }));
                  c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
                  if (c.id === 'search-box' && fwin && fwin.__pmYard && typeof fwin.__pmYard.findAndFocus === 'function') fwin.__pmYard.findAndFocus(a.value);
                  else if (c.id === 'search-box' && fwin && typeof fwin.doSearch === 'function') fwin.doSearch(a.value);
                  var sbtn = fdoc.getElementById('searchBtn');
                  if (sbtn && /tracker/i.test(fdoc.title || '')) { try { sbtn.click(); } catch (e) {} }
                  setOk = true;
                }
                if (setOk) { log.push('Filtered: ' + a.value); needsReread = true; await new Promise(function (r) { setTimeout(r, 700); }); break; }
              }
            }
          }
          if (!setOk) await new Promise(function (r) { setTimeout(r, 350); });
        }
        if (!setOk) log.push('Filter not found: ' + (explicitId || a.target || a.value));
      } else if (a.type === 'read_page') {
        needsReread = true;
      }
    }
    updateCtxBadge();
    if (revealedPage && log.length) {
      // Minimize chat drawer (and exit wide mode) so the opened dashboard + PM-Yard right-side inspector are immediately visible!
      if (drawer.classList.contains('wide')) { drawer.classList.remove('wide'); }
      if (drawer.classList.contains('open')) {
        setTimeout(function () { setOpen(false); }, 350);
      }
      showAiNavToast(log.join(' · '));
    }
    return { log: log, needsReread: needsReread };
  }
  window.__runAiActions = runAiActions;

  function updateHeaderTitle() {
    var cur = threads.find(function (t) { return t.id === activeThreadId; });
    histLabel.textContent = cur ? cur.title : (history.length ? deriveTitle(history) : 'Chats');
    updateCtxBadge();
  }

  function renderHistMenu() {
    var q = (histSearch.value || '').trim().toLowerCase();
    var filtered = threads.filter(function (t) {
      if (!q) return true;
      if ((t.title || '').toLowerCase().indexOf(q) !== -1) return true;
      return (t.messages || []).some(function (m) { return (m.content || '').toLowerCase().indexOf(q) !== -1; });
    });
    histCount.textContent = threads.length + (threads.length === 1 ? ' chat' : ' chats');
    if (!filtered.length) {
      histList.innerHTML = '<div class="ai-hist-empty">' + (q ? 'No matching chats' : 'No saved chats yet') + '</div>';
      return;
    }
    histList.innerHTML = filtered.map(function (t) {
      var active = t.id === activeThreadId;
      var msgCount = (t.messages || []).length;
      return '<div class="ai-hist-item' + (active ? ' active' : '') + '">' +
        '<button type="button" class="ai-hist-pick" data-tid="' + esc(t.id) + '" title="' + esc(fmtIst(t.updatedAt)) + '">' +
          '<span class="ai-hp-t">' + esc(t.title || 'Untitled chat') + '</span>' +
          '<span class="ai-hp-m">' + msgCount + ' msg · ' + esc(relTime(t.updatedAt)) + '</span>' +
        '</button>' +
        '<button type="button" class="ai-hist-del" data-del="' + esc(t.id) + '" aria-label="Delete chat" title="Delete chat">×</button>' +
      '</div>';
    }).join('');
    histList.querySelectorAll('[data-tid]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = this.getAttribute('data-tid');
        var hit = threads.find(function (t) { return t.id === id; });
        if (!hit) return;
        activeThreadId = hit.id;
        history = (hit.messages || []).slice(-36);
        pendingMedia = []; drawPending(); saveLocal(); draw(); updateHeaderTitle(); updateSendState();
        setHistOpen(false);
      });
    });
    histList.querySelectorAll('[data-del]').forEach(function (b) {
      b.addEventListener('click', async function (e) {
        e.stopPropagation();
        var id = this.getAttribute('data-del');
        threads = threads.filter(function (t) { return t.id !== id; });
        if (activeThreadId === id) {
          activeThreadId = genId();
          history = [];
          draw();
        }
        saveLocal(); renderHistMenu(); updateHeaderTitle();
        try { await fetch('/api/ai/chat?threadId=' + encodeURIComponent(id), { method: 'DELETE' }); } catch (err) {}
      });
    });
  }

  function setHistOpen(open) {
    histMenu.classList.toggle('open', open);
    histBtn.setAttribute('aria-expanded', String(open));
    if (open) {
      setModelOpen(false);
      renderHistMenu();
      positionMenu(histMenu, histBtn, false);
      setTimeout(function () { histSearch.focus(); }, 30);
    }
  }
  function setModelOpen(open) {
    modelMenu.classList.toggle('open', open);
    modelBtn.setAttribute('aria-expanded', String(open));
    if (open) {
      setHistOpen(false);
      var composerEl = modelBtn.closest('.ai-composer') || modelBtn;
      positionMenu(modelMenu, composerEl, true);
    }
  }

  function startNewChat() {
    activeThreadId = genId();
    history = [];
    pendingMedia = [];
    drawPending(); saveLocal(); draw(); updateHeaderTitle(); updateSendState();
    setHistOpen(false);
    input.focus();
  }

  function renderModelMenu() {
    modelList.innerHTML = models.map(function (m) {
      var sel = m.id === selectedModel;
      return '<button type="button" class="ai-menu-opt' + (sel ? ' sel' : '') + '" role="option" aria-selected="' + sel + '" data-mid="' + esc(m.id) + '">' +
        '<span class="ai-opt-txt"><span class="ai-opt-t">' + esc(m.label) + '</span>' +
        (m.desc ? '<span class="ai-opt-d">' + esc(m.desc) + '</span>' : '') + '</span>' + CHK_SVG + '</button>';
    }).join('');
    var cur = models.find(function (m) { return m.id === selectedModel; }) || models[0];
    modelLabel.textContent = cur.id === 'auto' ? (cur.label || 'Auto (All Free)') : cur.label;
    modelList.querySelectorAll('[data-mid]').forEach(function (b) {
      b.addEventListener('click', function () {
        selectedModel = this.getAttribute('data-mid') || 'auto';
        renderModelMenu();
        setModelOpen(false);
      });
    });
  }
  renderModelMenu();
  updateHeaderTitle();

  function updateSendState() {
    sendBtn.disabled = busy || !(((input.value || '').trim().length > 0) || pendingMedia.length > 0);
  }

  var ARROW_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
  var DL_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5M5 21h14"/></svg>';

  function isSafeUrl(u) {
    var s = String(u || '').trim();
    if (/^https?:\/\//i.test(s)) return true;
    if (/^\/(?!\/)/.test(s)) return true;
    return false;
  }

  function parseNum(val) {
    var t = String(val || '').replace(/<[^>]*>/g, '').replace(/,/g, '').replace(/₹|rs\.?/ig, '').replace(/%/g, '').trim();
    var m = t.match(/^([+-]?\d+(?:\.\d+)?)/);
    return m ? Number(m[1]) : NaN;
  }

  function statusTone(raw) {
    var s = String(raw || '').replace(/<[^>]*>/g, '').trim().toLowerCase();
    if (/^(ready|released|sbu\s*released|fi\s*released(\(2\))?|captive|approved|completed|complete|dispatched|delivered|ok|on[\s-]?time|active|done|live|healthy|passed|yes|matched|executable)$/.test(s)) return 'ok';
    if (/^(unreleased|fi\s*released\s*\(1\)|short\s*close\s*pending|open|pending|in[\s-]?progress|medium|queued|partial|waiting|review|low|wip)$/.test(s)) return 'warn';
    if (/^(hold|hold-mktg|delayed|overdue|blocked|rejected|dect|defective|urgent|critical|high|error|failed|late|missed|expired|no)$/.test(s)) return 'err';
    if (/^(planned|scheduled|info|new|draft|tagged|processing)$/.test(s)) return 'info';
    return '';
  }

  function isIdOrDimHeader(h) {
    var s = String(h || '').replace(/<[^>]*>/g, '').trim().toLowerCase();
    return /\b(rank|sr\.?|s\.?no\.?|id|so(\s*no\.?)?|soitm|item|uid|batch|heat|line\s*no|code|year|pin|phone|thick|width|len|length|dims?)\b/.test(s) || /^#$/.test(s);
  }
  function isBarEligibleHeader(h) {
    if (isIdOrDimHeader(h)) return false;
    return /\b(mt|qty|ton|wt|weight|btr|btc|btp|bts|fg|wip|order|deliver|bal|rows?|count|lines?|plates?|slabs?|heats?|uids?|released|age|aging|days?|cr|rs|total|%)\b|₹/i.test(String(h || ''));
  }
  function buildDataTableHtml(tbl) {
    if (!tbl || !Array.isArray(tbl.columns) || !Array.isArray(tbl.rows)) return '';
    var headers = tbl.columns;
    var rows = tbl.rows;
    var exportName = String(tbl.exportName || 'dashboard-ai-table').replace(/[^a-zA-Z0-9_-]+/g, '-');
    var pageSize = Number(tbl.pageSize) > 0 ? Number(tbl.pageSize) : 25;
    var statusCol = Number.isInteger(tbl.statusCol) ? tbl.statusCol : headers.findIndex(function (h) { return /^(osr|status)$/i.test(String(h || '').trim()); });

    var isNum = headers.map(function (h, ci) {
      if (isIdOrDimHeader(h)) return false;
      var vals = rows.slice(0, 40).map(function (r) { return String(r[ci] ?? '').trim(); }).filter(Boolean);
      return vals.length > 0 && vals.filter(isNumCell).length >= Math.ceil(vals.length * 0.7);
    });
    var colMax = headers.map(function (h, ci) {
      if (!isNum[ci] || !isBarEligibleHeader(h)) return 0;
      var nums = rows.map(function (r) { return parseNum(r[ci]); }).filter(function (n) { return !isNaN(n) && n > 0; });
      return nums.length >= 2 ? Math.max.apply(null, nums) : 0;
    });
    var sumEligible = headers.map(function (h, ci) {
      return isNum[ci] && isBarEligibleHeader(h) && !/\b(age|aging|days?|%|rate)\b/i.test(String(h || ''));
    });

    var thead = '<thead><tr>' + headers.map(function (h, ci) {
      return '<th class="sortable' + (isNum[ci] ? ' num' : '') + (isIdOrDimHeader(h) ? ' id-col' : '') + '" data-col="' + ci + '" data-type="' + (isNum[ci] ? 'num' : 'str') + '">' + esc(String(h)) + '<span class="ai-sort-ind">⇅</span></th>';
    }).join('') + '</tr></thead>';

    var tbody = '<tbody>' + rows.map(function (r, ri) {
      var rk = (Array.isArray(tbl.rowKinds) && tbl.rowKinds[ri]) || '';
      var stVal = statusCol >= 0 ? String(r[statusCol] ?? '').trim().toLowerCase() : '';
      return '<tr' + (rk ? ' class="ai-row-' + esc(rk) + '" data-kind="' + esc(rk) + '"' : '') + ' data-st="' + esc(stVal) + '">' + headers.map(function (h, ci) {
        var rawCell = String(r[ci] ?? '');
        var escCell = esc(rawCell);
        var tone = !isNum[ci] && !rk ? statusTone(rawCell) : '';
        var cellHtml = tone
          ? '<span class="ai-pill tone-' + tone + '">' + escCell + '</span>'
          : (isIdOrDimHeader(h) ? '<span class="ai-id-val">' + escCell + '</span>' : escCell);
        var maxC = colMax[ci];
        if (maxC > 0 && !rk) {
          var nv = parseNum(rawCell);
          if (!isNaN(nv) && nv >= 0) {
            var pct = Math.max(3, Math.round((nv / maxC) * 100));
            cellHtml = '<div class="ai-num-wrap"><span>' + escCell + '</span><span class="ai-num-track"><span class="ai-num-fill" style="width:' + pct + '%"></span></span></div>';
          }
        }
        return '<td' + (isNum[ci] ? ' class="num"' : (isIdOrDimHeader(h) ? ' class="id-col"' : '')) + ' data-sort="' + escCell + '" data-sum="' + (sumEligible[ci] && !rk ? '1' : '0') + '">' + cellHtml + '</td>';
      }).join('') + '</tr>';
    }).join('') + '</tbody>';

    var tfoot = '';
    if (!tbl.noAutoTotal && sumEligible.some(Boolean) && rows.length >= 2) {
      tfoot = '<tfoot><tr class="ai-tbl-totals">' + headers.map(function (_, ci) {
        if (ci === 0 && !sumEligible[ci]) return '<td><b>Total</b></td>';
        if (!sumEligible[ci]) return '<td></td>';
        var s = rows.reduce(function (a, r) { var n = parseNum(r[ci]); return a + (isNaN(n) ? 0 : n); }, 0);
        var isInt = /^(lines|released|rows|count|plates|slabs|heats|uids)$/i.test(String(headers[ci] || '').trim());
        return '<td class="num" data-tot-col="' + ci + '"><b>' + s.toLocaleString('en-IN', { maximumFractionDigits: isInt ? 0 : 2, minimumFractionDigits: isInt ? 0 : 2 }) + '</b></td>';
      }).join('') + '</tr></tfoot>';
    }

    var titleHtml = (tbl.title || tbl.subtitle)
      ? '<div class="ai-tbl-titlebar"><div class="ai-tbl-title">' + esc(tbl.title || '') + '</div>' + (tbl.subtitle ? '<div class="ai-tbl-sub">' + esc(tbl.subtitle) + '</div>' : '') + '</div>'
      : '';
    var hasRelFilter = statusCol >= 0 && rows.some(function (r) { return /^(released|unreleased)$/i.test(String(r[statusCol] ?? '').trim()); });
    var pillsHtml = hasRelFilter
      ? '<div class="ai-tbl-filters"><button type="button" class="ai-tbl-pill on" data-fval="all">All</button><button type="button" class="ai-tbl-pill" data-fval="released">Released</button><button type="button" class="ai-tbl-pill" data-fval="unreleased">Unreleased</button></div>'
      : '';
    var barHtml = '<div class="ai-tbl-bar">' +
      '<div class="ai-tbl-meta"><span class="ai-tbl-badge">' + rows.length + ' row' + (rows.length === 1 ? '' : 's') + '</span>' +
      (rows.length >= 4 ? '<input type="search" class="ai-tbl-search" placeholder="Filter SO, customer, grade…" aria-label="Filter table">' : '') +
      pillsHtml + '</div>' +
      '<div class="ai-tbl-acts">' +
      '<button type="button" class="ai-tbl-btn ai-tbl-cp" title="Copy ALL matching rows as CSV">' + COPY_SVG + '<span>CSV</span></button>' +
      '<button type="button" class="ai-tbl-btn ai-tbl-dl" title="Export ALL matching rows as CSV">' + DL_SVG + '<span>Export</span></button>' +
      '</div></div>';
    var pageBtns = rows.length > pageSize
      ? '<div class="ai-tbl-pages"><button type="button" class="ai-tbl-pg on" data-pg="' + pageSize + '">' + pageSize + '</button>' + (rows.length > 100 ? '<button type="button" class="ai-tbl-pg" data-pg="100">100</button>' : '') + '<button type="button" class="ai-tbl-pg" data-pg="all">All (' + rows.length + ')</button></div>'
      : '<span>Click column to sort</span>';
    var footHtml = rows.length >= 4 ? '<div class="ai-tbl-foot"><span class="ai-tbl-shown">Showing ' + Math.min(pageSize, rows.length) + ' of ' + rows.length + '</span>' + pageBtns + '</div>' : '';

    return '<div class="ai-tbl-card" data-export="' + esc(exportName) + '" data-pagesize="' + pageSize + '">' + titleHtml + barHtml + '<div class="ai-tbl-wrap"><table class="ai-tbl">' + thead + tbody + tfoot + '</table></div>' + footHtml + '</div>';
  }

  function inlineFmt(s, tick) {
    return s
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (_, label, url) {
        var clean = url.replace(/&amp;/g, '&');
        return isSafeUrl(clean)
          ? '<a class="ai-link" href="' + clean.replace(/"/g, '&quot;') + '" target="_blank" rel="noopener noreferrer">' + label + '</a>'
          : label;
      })
      .replace(new RegExp(tick + '([^' + tick + '\\n]+)' + tick, 'g'), '<code>$1</code>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|\s)\*([^*\n]+)\*(?=$|[\s.,;:!?)])/g, '$1<em>$2</em>');
  }

  function isNumCell(val) {
    var t = String(val || '').replace(/,/g, '').replace(/%/g, '').trim();
    return /^[+-]?(?:₹|rs\.?\s*)?\d+(\.\d+)?(\s*(mt|mm|cm|m|kg|t|rs|₹|s|ms|tok|days?|d|hrs?|h|plates?|rakes?|heats?|orders?|%))?$/i.test(t);
  }

  function kpiTone(label, val, sub, explicit) {
    var ex = String(explicit || '').trim().toLowerCase();
    if (/^(ok|good|green|success)$/.test(ex)) return 'ok';
    if (/^(warn|amber|yellow|warning)$/.test(ex)) return 'warn';
    if (/^(err|red|bad|danger|critical)$/.test(ex)) return 'err';
    if (/^(info|blue|neutral)$/.test(ex)) return 'info';
    var comb = (label + ' ' + sub).toLowerCase();
    if (/(delay|overdue|blocked|urgent|error|fail|critical|down)/.test(comb)) return 'err';
    if (/(pending|aging|aged|hold|wait|queue)/.test(comb)) return 'warn';
    if (/(ready|dispatch|deliver|complet|approv|healthy|matched|live)/.test(comb)) return 'ok';
    return '';
  }

  function extractDelta(sub) {
    var m = String(sub || '').match(/^([+-]?\d+(?:\.\d+)?%\s*|[▲▼↑↓]\s*\d+(?:\.\d+)?%?)/);
    return m ? { badge: m[1].trim(), rest: String(sub).slice(m[0].length).replace(/^[\s·—-]+/, '').trim() } : { badge: '', rest: sub || '' };
  }

  function fileExt(name) {
    var m = String(name || '').match(/\.([a-z0-9]{1,5})$/i);
    return m ? m[1].toUpperCase() : 'FILE';
  }

  function renderMd(raw) {
    var result = renderMdRich(raw);
    return result.html;
  }

  function renderMdRich(raw) {
    var blocks = [];
    var metaTips = [];
    var metaNotes = [];
    var metaActions = [];
    var metaActionBtns = [];
    var fence = String.fromCharCode(96, 96, 96);
    var tick = String.fromCharCode(96);
    var stash = function (html) { var i = blocks.length; blocks.push(html); return '\n%%BLOCK' + i + '%%\n'; };

    // 1. Fenced blocks: ```kpi, ```chart/```bars, ```actions (moved to footer Tip!), or code blocks
    var text = esc(raw).replace(new RegExp(fence + '([a-z0-9_-]*)\\n?([\\s\\S]*?)' + fence, 'gi'), function (_, lang, body) {
      var l = (lang || 'code').toLowerCase();
      var trimmed = body.trim();
      if (l === 'kpi') {
        var cards = trimmed.split('\n').map(function (line) {
          var parts = line.split('|').map(function (p) { return p.trim(); });
          if (parts.length < 2 || !parts[0]) return '';
          var tone = kpiTone(parts[0], parts[1], parts[2] || '', parts[3] || '');
          var delta = extractDelta(parts[2] || '');
          var subHtml = delta.rest ? '<span class="ai-kpi-s" title="' + delta.rest.replace(/"/g, '&quot;') + '">' + delta.rest + '</span>' : '';
          var dHtml = delta.badge ? '<span class="ai-kpi-delta">' + delta.badge + '</span>' : '';
          return '<div class="ai-kpi-card' + (tone ? ' tone-' + tone : '') + '">' +
            '<div class="ai-kpi-top"><span class="ai-kpi-l">' + parts[0] + '</span>' + dHtml + '</div>' +
            '<span class="ai-kpi-v">' + parts[1] + '</span>' + subHtml + '</div>';
        }).filter(Boolean).join('');
        return cards ? stash('<div class="ai-kpi-grid">' + cards + '</div>') : '';
      }
      if (l === 'chart' || l === 'bars' || l === 'bar') {
        var clines = trimmed.split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
        if (!clines.length) return '';
        var title = 'Breakdown', unit = '';
        var dataStart = 0;
        var firstParts = clines[0].split('|').map(function (p) { return p.trim(); });
        if (firstParts.length === 1 || isNaN(parseNum(firstParts[1]))) {
          title = firstParts[0] || 'Breakdown';
          unit = firstParts[1] || '';
          dataStart = 1;
        }
        var items = [];
        for (var ci = dataStart; ci < clines.length; ci++) {
          var cp = clines[ci].split('|').map(function (p) { return p.trim(); });
          var num = parseNum(cp[1]);
          if (cp.length >= 2 && cp[0] && !isNaN(num) && num >= 0) {
            var dispVal = /^\d{4,}$/.test(cp[1]) ? Number(cp[1]).toLocaleString('en-US') : cp[1];
            items.push({ label: cp[0], valText: dispVal, num: num, color: cp[2] || '' });
          }
        }
        if (!items.length) return '';
        var maxV = Math.max.apply(null, items.map(function (x) { return x.num; })) || 1;
        var sumV = items.reduce(function (a, b) { return a + b.num; }, 0) || 1;
        var palette = ['var(--cg-accent)', 'var(--cg-ok)', 'var(--cg-info)', 'var(--cg-warn)', '#a78bfa', '#f472b6'];
        var rowsHtml = items.map(function (it, idx) {
          var w = Math.max(2, Math.round((it.num / maxV) * 100));
          var pct = Math.round((it.num / sumV) * 100);
          var barCol = palette[idx % palette.length];
          return '<div class="ai-chart-row" style="--cg-bar-a:' + barCol + '">' +
            '<div class="ai-chart-meta"><span class="ai-chart-lbl" title="' + it.label.replace(/"/g, '&quot;') + '">' + it.label + '</span>' +
            '<span class="ai-chart-nums"><span class="ai-chart-val">' + it.valText + '</span>' + (items.length > 1 ? '<span class="ai-chart-pct">' + pct + '%</span>' : '') + '</span></div>' +
            '<div class="ai-chart-track"><div class="ai-chart-fill" style="width:' + w + '%"></div></div></div>';
        }).join('');
        return stash('<div class="ai-chart-card"><div class="ai-chart-hd"><span>' + title + '</span>' + (unit ? '<span class="ai-chart-unit">' + unit + '</span>' : '') + '</div><div class="ai-chart-rows">' + rowsHtml + '</div></div>');
      }
      if (l === 'actions' || l === 'actionables') {
        trimmed.split('\n').forEach(function (line) {
          var parts = line.split('|').map(function (p) { return p.trim(); });
          var label = parts[0];
          var prompt = parts[1] || parts[0];
          if (label) metaActionBtns.push({ label: label, prompt: prompt });
        });
        return '';
      }
      return stash('<div class="ai-codewrap"><div class="ai-code-hdr"><span>' + esc(l) + '</span><button type="button" class="ai-code-cp">' + COPY_SVG + '<span>Copy</span></button></div><pre><code>' + trimmed + '</code></pre></div>');
    });

    // Helper: route [!TIP] / [!NOTE] / [!WARNING] / [!IMPORTANT] / [!CAUTION] / [!ACTION] blocks to collapsed footer drawers
    var routeCallout = function (rawType, bodyLines) {
      var cType = String(rawType || '').toLowerCase();
      var cleanLines = (bodyLines || []).filter(Boolean);
      var joinedHtml = cleanLines.map(function (bl) { return inlineFmt(bl, tick); }).join('<br>');
      if (cType === 'tip') {
        if (joinedHtml) metaTips.push(joinedHtml);
      } else if (cType === 'action' || cType === 'actions') {
        cleanLines.forEach(function (bl) {
          if (bl.indexOf('|') !== -1) {
            bl.split('|').map(function (p) { return p.trim(); }).filter(Boolean).forEach(function (p) {
              metaActionBtns.push({ label: p, prompt: p });
            });
          } else {
            metaActions.push(inlineFmt(bl, tick));
          }
        });
      } else {
        var labelPrefix = (cType === 'warning' || cType === 'caution' || cType === 'important') ? (cType.toUpperCase() + ': ') : '';
        if (joinedHtml) metaNotes.push(labelPrefix + joinedHtml);
      }
    };

    // 2. Line-by-line block parser: headings, images, callouts (blockquote & bare [!TYPE]), interactive tables, task lists, lists, hr, paragraphs
    var lines = text.split('\n');
    var out = [];
    var i = 0;
    while (i < lines.length) {
      var line = lines[i].trim();
      if (!line) { i++; continue; }
      if (/^%%BLOCK\d+%%$/.test(line)) { out.push(line); i++; continue; }
      if (/^-{3,}$/.test(line)) { out.push('<hr>'); i++; continue; }

      // Bare [!TIP|NOTE|IMPORTANT|WARNING|CAUTION|ACTION] line (LLM sometimes omits leading `> `)
      var bareCm = line.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|ACTION|ACTIONS)\]\s*(.*)$/i);
      if (bareCm) {
        var bLines = bareCm[2] ? [bareCm[2]] : [];
        i++;
        while (i < lines.length) {
          var bl = lines[i].trim();
          if (!bl || /^%%BLOCK\d+%%$/.test(bl) || /^#{1,4}\s+/.test(bl) || /^&gt;\s?/.test(bl) || /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|ACTION|ACTIONS)\]/i.test(bl) || /^-{3,}$/.test(bl)) break;
          if (bl.indexOf('|') !== -1 && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1])) break;
          bLines.push(bl);
          i++;
        }
        routeCallout(bareCm[1], bLines);
        continue;
      }

      // Standalone safe Markdown image ![alt](url)
      var imgM = line.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
      if (imgM) {
        var imgUrl = imgM[2].replace(/&amp;/g, '&');
        if (isSafeUrl(imgUrl)) {
          var alt = imgM[1] || 'Image';
          out.push('<figure class="ai-img-card"><button type="button" class="ai-img-btn" data-lb="' + imgUrl.replace(/"/g, '&quot;') + '" data-lb-name="' + alt.replace(/"/g, '&quot;') + '"><img src="' + imgUrl.replace(/"/g, '&quot;') + '" alt="' + alt.replace(/"/g, '&quot;') + '" loading="lazy"><span class="ai-thumb-zoom">' + ZOOM_SVG + '</span></button>' + (imgM[1] ? '<figcaption class="ai-img-cap"><span>' + alt + '</span><span>Click to enlarge</span></figcaption>' : '') + '</figure>');
          i++; continue;
        }
      }

      // Markdown heading (# .. ####)
      var hm = line.match(/^#{1,4}\s+(.+)$/);
      if (hm) { out.push('<h4>' + inlineFmt(hm[1], tick) + '</h4>'); i++; continue; }

      // Blockquote / GitHub-style Callout (> [!NOTE|TIP|WARNING|IMPORTANT|CAUTION|ACTION])
      if (/^&gt;\s?/.test(line)) {
        var bq = [];
        while (i < lines.length && /^&gt;\s?/.test(lines[i].trim())) {
          bq.push(lines[i].trim().replace(/^&gt;\s?/, ''));
          i++;
        }
        var cm = bq[0] ? bq[0].match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|ACTION|ACTIONS)\]\s*(.*)$/i) : null;
        if (cm) {
          routeCallout(cm[1], (cm[2] ? [cm[2]] : []).concat(bq.slice(1)));
        } else {
          out.push('<blockquote class="ai-quote">' + bq.map(function (bl) { return inlineFmt(bl, tick); }).join('<br>') + '</blockquote>');
        }
        continue;
      }

      // Pipe table detection -> Interactive sortable, searchable, CSV-exportable table card!
      if (line.indexOf('|') !== -1 && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1])) {
        var splitRow = function (r) {
          var s = r.trim().replace(/^\|/, '').replace(/\|$/, '');
          return s.split('|').map(function (c) { return c.trim(); });
        };
        var headers = splitRow(lines[i]);
        i += 2;
        var rows = [];
        while (i < lines.length && lines[i].trim().indexOf('|') !== -1 && !/^%%BLOCK\d+%%$/.test(lines[i].trim())) {
          rows.push(splitRow(lines[i]));
          i++;
        }
        var isNum = headers.map(function (h, ci) {
          if (isIdOrDimHeader(h)) return false;
          var vals = rows.map(function (r) { return r[ci]; }).filter(Boolean);
          return vals.length > 0 && vals.filter(isNumCell).length >= Math.ceil(vals.length * 0.7);
        });
        var colMax = headers.map(function (h, ci) {
          if (!isNum[ci] || !isBarEligibleHeader(h)) return 0;
          var nums = rows.map(function (r) { return parseNum(r[ci]); }).filter(function (n) { return !isNaN(n) && n > 0; });
          return nums.length >= 2 ? Math.max.apply(null, nums) : 0;
        });
        var thead = '<thead><tr>' + headers.map(function (h, ci) {
          return '<th class="sortable' + (isNum[ci] ? ' num' : '') + (isIdOrDimHeader(h) ? ' id-col' : '') + '" data-col="' + ci + '" data-type="' + (isNum[ci] ? 'num' : 'str') + '">' + inlineFmt(h, tick) + '<span class="ai-sort-ind">⇅</span></th>';
        }).join('') + '</tr></thead>';
        var tbody = '<tbody>' + rows.map(function (r) {
          return '<tr>' + headers.map(function (h, ci) {
            var rawCell = r[ci] || '';
            var tone = !isNum[ci] ? statusTone(rawCell) : '';
            var cellHtml = tone
              ? '<span class="ai-pill tone-' + tone + '">' + rawCell + '</span>'
              : (isIdOrDimHeader(h) ? '<span class="ai-id-val">' + inlineFmt(rawCell, tick) + '</span>' : inlineFmt(rawCell, tick));
            var maxC = colMax[ci];
            if (maxC > 0) {
              var nv = parseNum(rawCell);
              if (!isNaN(nv) && nv >= 0) {
                var pct = Math.max(3, Math.round((nv / maxC) * 100));
                cellHtml = '<div class="ai-num-wrap"><span>' + cellHtml + '</span><span class="ai-num-track"><span class="ai-num-fill" style="width:' + pct + '%"></span></span></div>';
              }
            }
            return '<td' + (isNum[ci] ? ' class="num"' : (isIdOrDimHeader(h) ? ' class="id-col"' : '')) + ' data-sort="' + rawCell.replace(/<[^>]*>/g, '').replace(/"/g, '&quot;') + '">' + cellHtml + '</td>';
          }).join('') + '</tr>';
        }).join('') + '</tbody>';
        var searchable = rows.length >= 5;
        var barHtml = '<div class="ai-tbl-bar">' +
          '<div class="ai-tbl-meta"><span class="ai-tbl-badge">' + rows.length + ' row' + (rows.length === 1 ? '' : 's') + '</span>' +
          (searchable ? '<input type="search" class="ai-tbl-search" placeholder="Filter table…" aria-label="Filter table">' : '') +
          '</div>' +
          '<div class="ai-tbl-acts">' +
          '<button type="button" class="ai-tbl-btn ai-tbl-cp" title="Copy as CSV">' + COPY_SVG + '<span>CSV</span></button>' +
          '<button type="button" class="ai-tbl-btn ai-tbl-dl" title="Download CSV">' + DL_SVG + '<span>Export</span></button>' +
          '</div></div>';
        var footHtml = rows.length >= 4 ? '<div class="ai-tbl-foot"><span class="ai-tbl-shown">Showing ' + rows.length + ' of ' + rows.length + '</span><span>Click column to sort</span></div>' : '';
        out.push('<div class="ai-tbl-card">' + barHtml + '<div class="ai-tbl-wrap"><table class="ai-tbl">' + thead + tbody + '</table></div>' + footHtml + '</div>');
        continue;
      }

      // Task checklist (- [ ] / - [x])
      if (/^[-*•]\s+\[[\sxX]\]\s+/.test(line)) {
        var tl = [];
        while (i < lines.length && /^[-*•]\s+\[[\sxX]\]\s+/.test(lines[i].trim())) {
          var tm = lines[i].trim().match(/^[-*•]\s+\[([\sxX])\]\s+(.*)$/);
          var done = tm && /x/i.test(tm[1]);
          tl.push('<li class="ai-task-item' + (done ? ' done' : '') + '"><span class="ai-task-box">' + (done ? '✓' : '') + '</span><span class="ai-task-txt">' + inlineFmt(tm ? tm[2] : '', tick) + '</span></li>');
          i++;
        }
        out.push('<ul class="ai-task-list">' + tl.join('') + '</ul>');
        continue;
      }

      // Unordered list (auto-convert raw "Label | Prompt" bullets into clickable action chips!)
      if (/^(?:[-*•])\s+/.test(line)) {
        var ul = [];
        var rawItems = [];
        while (i < lines.length && /^(?:[-*•])\s+/.test(lines[i].trim()) && !/^[-*•]\s+\[[\sxX]\]\s+/.test(lines[i].trim())) {
          var itemTxt = lines[i].trim().replace(/^(?:[-*•])\s+/, '');
          rawItems.push(itemTxt);
          ul.push('<li>' + inlineFmt(itemTxt, tick) + '</li>');
          i++;
        }
        var pipeCount = rawItems.filter(function (x) { return /^[^|]{2,48}\s\|\s+.{4,}$/.test(x); }).length;
        if (rawItems.length && pipeCount === rawItems.length && rawItems.length <= 5) {
          out.push('<div class="ai-drawer-acts ai-inline-acts">' + rawItems.map(function (x) {
            var sp = x.split('|');
            var lbl = sp[0].replace(/\*\*/g, '').trim();
            var prm = sp.slice(1).join('|').replace(/\*\*/g, '').trim();
            metaActionBtns.push({ label: lbl, prompt: prm });
            return '<button type="button" class="ai-act-btn" data-ap="' + prm.replace(/"/g, '&quot;') + '">' + ARROW_SVG + '<span>' + lbl + '</span></button>';
          }).join('') + '</div>');
        } else {
          out.push('<ul>' + ul.join('') + '</ul>');
        }
        continue;
      }

      // Ordered list
      if (/^\d+\.\s+/.test(line)) {
        var ol = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          ol.push('<li>' + inlineFmt(lines[i].trim().replace(/^\d+\.\s+/, ''), tick) + '</li>');
          i++;
        }
        out.push('<ol>' + ol.join('') + '</ol>');
        continue;
      }

      // Normal paragraph (group consecutive plain lines)
      var para = [inlineFmt(line, tick)];
      i++;
      while (i < lines.length) {
        var nl = lines[i].trim();
        if (!nl || /^%%BLOCK\d+%%$/.test(nl) || /^#{1,4}\s+/.test(nl) || /^&gt;\s?/.test(nl) || /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|ACTION|ACTIONS)\]/i.test(nl) || /^!\[[^\]]*\]\([^)\s]+\)$/.test(nl) || /^(?:[-*•]|\d+\.)\s+/.test(nl) || /^-{3,}$/.test(nl) || (nl.indexOf('|') !== -1 && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1]))) break;
        para.push(inlineFmt(nl, tick));
        i++;
      }
      out.push('<p>' + para.join('<br>') + '</p>');
    }
    return {
      html: out.join('').replace(/%%BLOCK(\d+)%%/g, function (_, idx) { return blocks[Number(idx)] || ''; }),
      tips: metaTips,
      notes: metaNotes,
      actions: metaActions,
      actionBtns: metaActionBtns,
    };
  }

  function compressImage(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('Could not read image')); };
      reader.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error('Invalid image file')); };
        img.onload = function () {
          function snap(maxDim, quality) {
            var scale = Math.min(1, maxDim / Math.max(img.width, img.height));
            var c = document.createElement('canvas');
            c.width = Math.max(1, Math.round(img.width * scale));
            c.height = Math.max(1, Math.round(img.height * scale));
            var ctx = c.getContext('2d');
            ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height);
            ctx.drawImage(img, 0, 0, c.width, c.height);
            return c.toDataURL('image/jpeg', quality);
          }
          var full = snap(1024, 0.78);
          var thumb = snap(360, 0.74);
          if (thumb.length > 35000) thumb = snap(300, 0.62);
          if (thumb.length > 35000) thumb = snap(240, 0.50);
          resolve({ kind: 'image', name: file.name || 'image.jpg', dataUrl: full, thumb: thumb, size: Math.round(full.length * 0.75) });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function addFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    for (var i = 0; i < files.length; i++) {
      if (pendingMedia.length >= 3) break;
      var f = files[i];
      try {
        if (f.type && f.type.startsWith('image/')) pendingMedia.push(await compressImage(f));
        else {
          var txt = (await f.text()).slice(0, 20000);
          pendingMedia.push({ kind: 'file', name: f.name || 'file.txt', size: f.size || txt.length, preview: txt.slice(0, 120), textContent: txt });
        }
      } catch (e) { menuStatus.textContent = e.message || 'Upload failed'; }
    }
    drawPending(); updateSendState();
  }

  function drawPending() {
    pendEl.classList.toggle('has', pendingMedia.length > 0);
    pendEl.innerHTML = pendingMedia.map(function (m, i) {
      var isFile = m.kind !== 'image';
      var body = !isFile
        ? '<img src="' + m.thumb + '" alt="' + esc(m.name) + '">'
        : FILE_SVG + '<span style="max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(m.name) + '</span>';
      return '<div class="ai-pend-item' + (isFile ? ' is-file' : '') + '" title="' + esc(m.name + ' (' + fmtB(m.size) + ')') + '">' + body +
        '<button type="button" class="ai-pend-rm" data-rm="' + i + '" aria-label="Remove attachment">×</button></div>';
    }).join('');
    pendEl.querySelectorAll('[data-rm]').forEach(function (b) {
      b.addEventListener('click', function () {
        pendingMedia.splice(Number(this.getAttribute('data-rm')), 1);
        drawPending(); updateSendState();
      });
    });
  }

  var HOME_STARTERS = [
    'What is the released BTR and BTC right now?',
    'What rakes do we have planned in the Actual Plan?',
    'Give me a live summary of ZSTK plate stock & slab stock',
    'How many balance heats are pending in SMS?',
    'Top 10 customers by open order lines in EBTP',
    'Show the DECT (defective) plate stock breakdown',
    'Which customers have the highest released BTR?',
    'Check slab stock split between PRI1 (Plate Mill) and SRLA (SMS)',
    'Show me the Aging Watchlist (oldest heats, plates & EXECUTABLE slabs)',
    'What is the latest SBU/FI release date in EBTP?',
    'Compare road dispatch files vs live rail rake plan',
    'Calculate weight of a 25mm × 2500mm × 12000mm steel plate',
    'Which grades appear most in pending Balance Heats?',
    'Show aging bucket breakdown of ZSTK plate stock',
    'What is the weather in Angul and top India news today?',
  ];

  var PAGE_STARTERS = {
    'rake-planner.html': [
      'What rakes do we have planned in the Actual Plan?',
      'Which customers have the highest tonnage in planned rakes?',
      'How many unmatched or closed UIDs are in Plan UID Bot?',
      'Check freight ratelist status in Rake Planner',
      'Show released BTR split by MODE (rail vs road)',
      'Exclude Captive and summarize commercial rake tonnage',
      'Which destinations have the most assigned UIDs?',
      'Compare wagon capacity needed (67 MT/wagon) for planned rakes',
    ],
    'sms-heat-planner.html': [
      'How many balance heats are pending in SMS?',
      'Summarize balance heats by grade and status',
      'Check slab stock readiness against SMS heats',
      'Summarize what is visible in the heat planner',
      'Top Casting Grades in open Balance Heats',
      'How many standard heats (230 MT/heat) is open balance qty?',
      'Show priority vs LAS/LAST balance heats',
      'Check slab stock split between PRI1 (Plate Mill) and SRLA (SMS)',
    'Show me the Aging Watchlist (oldest heats, plates & EXECUTABLE slabs)',
    ],
    'casting-sequencer.html': [
      'Summarize the visible Slab Caster plan (Casted, Under VD, Tapping, Planned)',
      'Explain the >215 mm width jump and SEC change sequence alerts',
      'Which Balance Heat groups are still unscheduled or oldest?',
      'How do I paste heats from Excel or roll over rows after row 24?',
      'Explain the HTC Order Type, AB BAY / SHEARLINE, and 22:00 timing rules',
      'Compare open Balance Heat groups against heats currently in sequence',
    ],
    'sms heat planner daily.html': [
      'How many balance heats are pending for daily planning?',
      'Summarize the visible daily heat plan table',
      'Top grades in Balance Heat (SAP)',
      'How many 230 MT heats remain open in Balance Heat?',
      'Compare open slab qty against pending Balance Heats',
      'Check which grades are priority vs last priority',
    ],
    'sms heat planner monthly.html': [
      'Summarize the monthly SMS & Mills simulation view',
      'Compare slab stock with pending balance heats',
      'Key KPIs visible on this page',
      'Top Casting Grades driving monthly heat demand',
      'Show slab stock split between PM and SMS buckets',
      'Summarize open Balance Heat plate MT vs slab MT',
    ],
    'pm-yard.html': [
      'Give me a live summary of Slab Stock & ZSTK plate stock',
      'Which grades or locations have the most stock?',
      'Summarize the KPIs visible in PM Yard',
      'Show ZSTK stock split across FG, WIP and DECT',
      'Which plates are the oldest in ZSTK right now?',
      'Show Slab Stock split by Rollable Status (SRLA/HLDS/RWIS/NPLN)',
      'Which customers hold the most plate tonnage in ZSTK?',
      'Check Mandatory vs Non-Mandatory pile cooling slabs',
    ],
    'order-status-report.html': [
      'Summarize pending tonnage by customer from ZSTK & EBTP',
      'Which orders or statuses dominate the visible report?',
      'Top 10 customers by open order lines in EBTP',
      'Show released vs unreleased BTR breakdown by Remarks',
      'Top customers by Bal To deliver MT',
      'Show EBTP aging buckets and finance status summary',
      'Which orders are stamped with the latest release date?',
      'Show FG vs WIP vs DECT counts in ZSTK',
    ],
    'auto-btp.html': [
      'What is the released BTR, BTC and BTP right now?',
      'Top pending grades and customers in EBTP',
      'Summarize the visible Auto BTR/BTP metrics',
      'Break down released vs unreleased orders by Remarks',
      'What was released on the latest SBU/FI release date?',
      'Show Slab Stock in mill stages vs slab yard',
      'Compare BTR split by MODE (rail vs road)',
      'Which customers have the highest unreleased BTR?',
    ],
    'plate-tracker.html': [
      'Summarize ZSTK plate stock traceability data',
      'Explain the visible plate details on this page',
      'How does ticket submission work in Plate Tracker?',
      'Show ZSTK SLocation counts (FG, WIP, TEST, TRAL, DECT)',
      'Which grades have the oldest plates in ZSTK?',
      'Check thickness distribution across ZSTK plate stock',
    ],
    'truck-dashboard.html': [
      'What workbooks are in the Truck Dashboard database?',
      'Summarize visible dispatch, freight & delay metrics',
      'Compare road vs live rail rake plan',
      'Show EBTP released BTR for ROAD and ROAD-ODC orders',
      'Which customers have pending ROAD dispatch tonnage?',
      'What dimensions qualify as ROAD-ODC?',
    ],
    'grade-clubbing-matrix.html': [
      'Show the live customer/grade segment mapping summary',
      'Explain the grade clubbing rules visible here',
      'Which grades appear most in EBTP orders?',
      'Top Casting Grades in open Balance Heats',
      'Compare Repeater, Runner and Stranger slab counts',
      'Show Mulpic vs Non-Mulpic slab breakdown',
    ],
    'plate-tagging-tool.html': [
      'Summarize free-stock ZSTK plates available for tagging',
      'Compare ZSTK stock with open EBTP orders',
      'Calculate plate weight for 25mm × 2500mm × 12000mm',
      'Show FG unrestricted stock vs DECT stock separately',
      'Which customers have the largest open Balance to Deliver?',
      'Find the oldest unrestricted FG plates in ZSTK',
    ],
    'plate-mill-orderbook-studio.html': [
      'Summarize the live EBTP orderbook & slab stock',
      'What key KPIs are visible in TPH Studio?',
      'Top grades in the current orderbook',
      'Explain the TPH bands and 2-wide slitting rule',
      'Compare Slab Stock in mill stages vs slab yard',
      'Show released BTR by customer and mode',
    ],
    'vdo-generator.html': [
      'Summarize delayed order metrics visible in VDO Generator',
      'Top customers with pending tonnage in EBTP',
      'Draft a concise delayed-orders update email',
      'Explain how VDO is calculated from Ass Rate and Bal to bill',
      'Show top 10 customers by open order lines',
      'Check aging buckets across open EBTP orders',
    ],
    'thickness-tolerance.html': [
      'Explain the thickness tolerance table visible here',
      'Calculate weight of a 25mm × 2500mm × 12000mm steel plate',
      'Write an Excel formula for tolerance check',
      'Compare ASME SA-20M and ASTM A6M tolerance rules',
      'How does plate weight affect rail wagon loading (67 MT)?',
      'Check thickest plates currently sitting in ZSTK',
    ],
  };

  var lastStartersSig = '';
  var currentStarters = [];
  var currentStartersKey = '__none__';

  function pickRandomStarters(pool, count, avoidSig) {
    var src = (pool || []).slice();
    if (src.length <= count) return src;
    for (var attempt = 0; attempt < 4; attempt++) {
      var arr = src.slice();
      for (var i = arr.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1));
        var tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
      }
      var picked = arr.slice(0, count);
      var sig = picked.join('|');
      if (sig !== avoidSig) return picked;
    }
    return src.slice(0, count);
  }

  function getStartersForPage(info, forceRefresh) {
    var fileKey = info ? String(info.file || '').toLowerCase() : '__home__';
    try { fileKey = decodeURIComponent(fileKey); } catch (e) {}
    if (!forceRefresh && currentStartersKey === fileKey && currentStarters.length) return currentStarters;
    var pool = (!info)
      ? HOME_STARTERS
      : (PAGE_STARTERS[fileKey] || [
          'Summarize everything visible on ' + info.title,
          'What are the key totals or insights on this page?',
          'Check ZSTK & Slab Stock live summary',
          'What is the released BTR and BTC right now?',
          'Top 10 customers by open order lines',
          'How many balance heats are pending in SMS?',
        ]);
    var picked = pickRandomStarters(pool, 4, lastStartersSig);
    lastStartersSig = picked.join('|');
    currentStarters = picked;
    currentStartersKey = fileKey;
    return picked;
  }

  function draw() {
    updateCtxBadge();
    if (!history.length && !busy) {
      var info = getActiveFrameInfo();
      var starters = getStartersForPage(info, false);
      var fname = resolveFirstName();
      var greeting = fname ? ('Hey ' + esc(fname) + ', what can I help with?') : 'What can I help with?';
      msgsEl.innerHTML = '<div class="ai-empty"><span class="ai-empty-mark">' + SPARK_SVG + '</span><strong>' + greeting + '</strong><p>' +
        (info ? 'Connected to <b>' + esc(info.title) + '</b> and authorized live datasets.' : 'Ask about any Dashboard One page, live stock/heat data, Excel, or upload screenshots.') +
        '</p><div class="ai-chips">' +
        starters.map(function (q) { return '<button type="button" class="ai-chip" data-q="' + esc(q) + '">' + esc(q) + '</button>'; }).join('') +
        '</div></div>';
      msgsEl.querySelectorAll('[data-q]').forEach(function (b) {
        b.addEventListener('click', function () { input.value = this.getAttribute('data-q') || ''; updateSendState(); sendMessage(); });
      });
      return;
    }
    msgsEl.innerHTML = history.map(function (m, i) {
      var thumbs = '';
      if (Array.isArray(m.media) && m.media.length) {
        var imgCount = m.media.filter(function (x) { return x.kind === 'image' && x.thumb; }).length;
        var gridCls = imgCount >= 3 ? ' grid-3' : (imgCount === 2 ? ' grid-2' : '');
        thumbs = '<div class="ai-thumbs' + gridCls + '">' + m.media.map(function (x) {
          if (x.kind === 'image' && x.thumb) {
            var nm = x.name || 'image.jpg';
            return '<button type="button" class="ai-thumb-card" data-lb="' + esc(x.dataUrl || x.thumb) + '" data-lb-name="' + esc(nm) + '" title="' + esc(nm) + ' — click to enlarge"><img src="' + x.thumb + '" alt="' + esc(nm) + '"><span class="ai-thumb-cap">' + esc(nm) + (x.size ? ' · ' + fmtB(x.size) : '') + '</span><span class="ai-thumb-zoom">' + ZOOM_SVG + '</span></button>';
          }
          var fn = x.name || 'file';
          return '<span class="ai-file-chip" title="' + esc(fn) + '"><span class="ai-file-ext">' + esc(fileExt(fn)) + '</span><span class="ai-file-info"><span class="ai-file-name">' + esc(fn) + '</span>' + (x.size ? '<span class="ai-file-sz">' + fmtB(x.size) + '</span>' : '') + '</span></span>';
        }).join('') + '</div>';
      }
      if (m.role === 'user') return '<div class="ai-row user">' + thumbs + (m.content ? '<div class="ai-msg-user">' + esc(m.content).replace(/\n/g, '<br>') + '</div>' : '') + '</div>';
      if (m.error) return '<div class="ai-row bot"><span class="ai-bot-mark">' + SPARK_SVG + '</span><div class="ai-msg-err"><span>' + esc(m.content) + '</span><button type="button" class="ai-retry-btn" data-retry="' + i + '">↻ Retry</button></div></div>';
      var meta = [];
      if (m.modelLabel) meta.push(m.modelLabel);
      if (m.latencyMs) meta.push((m.latencyMs / 1000).toFixed(1) + 's');
      if (m.tokens) meta.push(m.tokens + ' tok');
      if (m.fallbackUsed) meta.push('rotated');
      var metaIst = m.ts ? fmtIst(m.ts) : '';
      var parsed = renderMdRich(m.content);
      var dataTblHtml = (Array.isArray(m.dataTables) && m.dataTables.length)
        ? m.dataTables.map(buildDataTableHtml).join('')
        : '';
      var fChev = '<svg class="ai-ftab-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
      var tipParts = [];
      if (parsed.tips.length) tipParts.push('<div class="ai-drawer-item"><span class="ai-drawer-k">Suggestion</span><div>' + parsed.tips.join('<br>') + '</div></div>');
      if (parsed.actionBtns.length) {
        tipParts.push('<div class="ai-drawer-acts">' + parsed.actionBtns.map(function (ab) {
          return '<button type="button" class="ai-act-btn" data-ap="' + ab.prompt.replace(/"/g, '&quot;') + '">' + ARROW_SVG + '<span>' + ab.label + '</span></button>';
        }).join('') + '</div>');
      }
      var noteParts = [];
      if (parsed.notes.length) noteParts.push('<div class="ai-drawer-item"><span class="ai-drawer-k">Remarks</span><div>' + parsed.notes.join('<br>') + '</div></div>');
      var actParts = [];
      if (Array.isArray(m.sources) && m.sources.length) {
        var metaMap = {};
        if (Array.isArray(m.sourceMeta)) {
          m.sourceMeta.forEach(function (sm) { if (sm && sm.name) metaMap[sm.name] = sm; });
        }
        actParts.push('<div class="ai-drawer-item"><span class="ai-drawer-k">Data Sources</span><div class="ai-drawer-src">' + m.sources.map(function (s) {
          var sm = metaMap[s];
          var label = sm && sm.istTime ? (s + ' · ' + sm.istTime) : s;
          var cls = 'ai-src-tag' + (sm && sm.stale ? ' stale' : (sm && sm.istTime ? ' fresh' : ''));
          var tip = sm && sm.istTime ? ('Last synced ' + sm.istTime + (sm.ageHours != null ? ' (' + sm.ageHours + 'h ago)' : '') + (sm.stale ? ' — snapshot is older than 12h' : '')) : '';
          return '<span class="' + cls + '"' + (tip ? ' title="' + esc(tip) + '"' : '') + '>' + esc(label) + (sm && sm.stale ? ' ⚠' : '') + '</span>';
        }).join('') + '</div></div>');
      }
      if (m.memoryUsed) actParts.push('<div class="ai-drawer-item"><span class="ai-drawer-k">Memory Applied</span><div>Used ' + m.memoryUsed + ' saved correction' + (m.memoryUsed === 1 ? '' : 's') + ' from Cloudflare D1.</div></div>');
      if (m.learned) actParts.push('<div class="ai-drawer-item"><span class="ai-drawer-k">Learned</span><div>Saved your correction to persistent memory.</div></div>');
      if (Array.isArray(m.actionLog) && m.actionLog.length) actParts.push('<div class="ai-drawer-item"><span class="ai-drawer-k">UI Actions</span><div>' + m.actionLog.map(function (s) { return '✓ ' + esc(s); }).join(' · ') + '</div></div>');
      if (parsed.actions.length) actParts.push('<div class="ai-drawer-item"><span class="ai-drawer-k">Steps</span><div>' + parsed.actions.join('<br>') + '</div></div>');
      if (!actParts.length && m.modelLabel) actParts.push('<div class="ai-drawer-item"><span class="ai-drawer-k">Source</span><div>Answered directly using ' + esc(m.modelLabel) + ' (no external sheet read needed).</div></div>');

      var tabBtns = '';
      var panelHtml = '';
      var panelsObj = {};
      if (tipParts.length) { panelsObj.tip = tipParts.join(''); tabBtns += '<button type="button" class="ai-ftab" data-ftab="tip" aria-expanded="false"><span>Tip</span>' + fChev + '</button>'; }
      if (noteParts.length) { panelsObj.note = noteParts.join(''); tabBtns += '<button type="button" class="ai-ftab" data-ftab="note" aria-expanded="false"><span>Note</span>' + fChev + '</button>'; }
      if (actParts.length) { panelsObj.action = actParts.join(''); tabBtns += '<button type="button" class="ai-ftab" data-ftab="action" aria-expanded="false"><span>Action</span>' + fChev + '</button>'; }
      if (tabBtns) {
        panelHtml = '<div class="ai-drawer-panel" data-panels="' + esc(JSON.stringify(panelsObj)) + '"><div class="ai-drawer-inner"><div class="ai-drawer-card"></div></div></div>';
      }

      return '<div class="ai-row bot"><span class="ai-bot-mark">' + SPARK_SVG + '</span><div class="ai-msg-bot"><div class="ai-bot-body">' + parsed.html + dataTblHtml + '</div>' +
        '<div class="ai-msg-meta"><button type="button" class="ai-copy" data-ci="' + i + '" title="Copy response">' + COPY_SVG + '<span>Copy</span></button>' +
        '<button type="button" class="ai-copy ai-export-rpt" data-ei="' + i + '" title="Print / Save as PDF report">' + DL_SVG + '<span>Report</span></button>' +
        (tabBtns ? '<span class="ai-foot-tabs">' + tabBtns + '</span>' : '') +
        '<span' + (metaIst ? ' title="' + esc(metaIst) + '"' : '') + '>' + esc(meta.join(' · ') || 'Auto') + '</span></div>' + panelHtml + '</div></div>';
    }).join('') + (busy ? '<div class="ai-row bot is-thinking"><span class="ai-bot-mark">' + SPARK_SVG + '</span><div class="ai-thinking" aria-live="polite"><div class="ai-think-row"><span class="ai-think-word">' + esc(thinkWord) + '</span><span class="ai-think-time">' + esc(thinkElapsed) + '</span></div><div class="ai-think-track" aria-hidden="true"><div class="ai-think-bar"></div></div></div></div>' : '');

    msgsEl.querySelectorAll('[data-lb]').forEach(function (b) {
      b.addEventListener('click', function () {
        openLightbox(this.getAttribute('data-lb') || '', this.getAttribute('data-lb-name') || 'Preview');
      });
    });
    // Interactive data tables: search filter, click-to-sort, Copy CSV & Download CSV
    function tableToCsv(tbl) {
      var csvEsc = function (v) { var s = String(v || '').replace(/\s+/g, ' ').trim(); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
      var lines = [];
      var hcells = Array.prototype.slice.call(tbl.querySelectorAll('thead th')).map(function (th) { return csvEsc(th.textContent.replace(/[⇅▲▼]/g, '').trim()); });
      lines.push(hcells.join(','));
      tbl.querySelectorAll('tbody tr').forEach(function (tr) {
        if (tr.getAttribute('data-match') === '0' || tr.querySelector('.ai-tbl-empty')) return;
        if (!tr.hasAttribute('data-match') && tr.style.display === 'none') return;
        var cells = Array.prototype.slice.call(tr.querySelectorAll('td')).map(function (td) { return csvEsc(td.getAttribute('data-sort') || td.textContent); });
        lines.push(cells.join(','));
      });
      return lines.join('\n');
    }
    msgsEl.querySelectorAll('.ai-tbl-card').forEach(function (card) {
      var tbl = card.querySelector('.ai-tbl');
      if (!tbl) return;
      var tbody = tbl.querySelector('tbody');
      var allRows = Array.prototype.slice.call(tbody.querySelectorAll('tr'));
      var shownEl = card.querySelector('.ai-tbl-shown');
      var badgeEl = card.querySelector('.ai-tbl-badge');
      var searchEl = card.querySelector('.ai-tbl-search');
      var limit = Number(card.getAttribute('data-pagesize')) || allRows.length || 9999;
      var activeStatus = 'all';
      var activeTerm = '';

      function applyTableState() {
        var emptyRow = tbody.querySelector('.ai-tbl-empty-row');
        if (emptyRow) emptyRow.remove();
        var matched = 0, visible = 0;
        var sums = {};
        allRows.forEach(function (tr) {
          var st = (tr.getAttribute('data-st') || '').toLowerCase();
          var stOk = activeStatus === 'all' || st === activeStatus;
          var tOk = !activeTerm || (tr.textContent || '').toLowerCase().indexOf(activeTerm) !== -1;
          var hit = stOk && tOk;
          tr.setAttribute('data-match', hit ? '1' : '0');
          if (hit) {
            matched++;
            Array.prototype.forEach.call(tr.children, function (td, ci) {
              if (td.getAttribute('data-sum') === '1') {
                var n = parseNum(td.getAttribute('data-sort') || td.textContent);
                if (!isNaN(n)) sums[ci] = (sums[ci] || 0) + n;
              }
            });
            if (visible < limit) { tr.style.display = ''; visible++; }
            else { tr.style.display = 'none'; }
          } else {
            tr.style.display = 'none';
          }
        });
        tbl.querySelectorAll('tfoot td[data-tot-col]').forEach(function (td) {
          var ci = Number(td.getAttribute('data-tot-col'));
          var hdrTxt = (tbl.querySelectorAll('thead th')[ci] || {}).textContent || '';
          var isInt = /^(lines|released|rows|count|plates|slabs|heats|uids)/i.test(hdrTxt.trim());
          td.innerHTML = '<b>' + (sums[ci] || 0).toLocaleString('en-IN', { maximumFractionDigits: isInt ? 0 : 2, minimumFractionDigits: isInt ? 0 : 2 }) + '</b>';
        });
        if (matched === 0) {
          var er = document.createElement('tr');
          er.className = 'ai-tbl-empty-row';
          var cols = tbl.querySelectorAll('thead th').length || 1;
          er.innerHTML = '<td colspan="' + cols + '" class="ai-tbl-empty">No matching rows</td>';
          tbody.appendChild(er);
        }
        if (shownEl) shownEl.textContent = 'Showing ' + visible + (matched !== visible ? ' of ' + matched : ' of ' + allRows.length) + (matched !== allRows.length ? ' (filtered from ' + allRows.length + ')' : '');
        if (badgeEl) badgeEl.textContent = (matched !== allRows.length ? matched + '/' : '') + allRows.length + ' row' + (allRows.length === 1 ? '' : 's');
      }

      if (card.hasAttribute('data-pagesize')) applyTableState();
      if (searchEl) {
        searchEl.addEventListener('input', function () {
          activeTerm = (this.value || '').trim().toLowerCase();
          applyTableState();
        });
      }
      card.querySelectorAll('.ai-tbl-pill').forEach(function (pb) {
        pb.addEventListener('click', function () {
          card.querySelectorAll('.ai-tbl-pill').forEach(function (x) { x.classList.remove('on'); });
          this.classList.add('on');
          activeStatus = this.getAttribute('data-fval') || 'all';
          applyTableState();
        });
      });
      card.querySelectorAll('.ai-tbl-pg').forEach(function (pg) {
        pg.addEventListener('click', function () {
          card.querySelectorAll('.ai-tbl-pg').forEach(function (x) { x.classList.remove('on'); });
          this.classList.add('on');
          var v = this.getAttribute('data-pg');
          limit = v === 'all' ? 99999 : (Number(v) || 25);
          applyTableState();
        });
      });
      if (allRows.some(function (r) { return r.getAttribute('data-kind'); })) {
        tbl.querySelectorAll('thead th.sortable').forEach(function (th) {
          th.classList.remove('sortable');
          var sp = th.querySelector('.ai-sort-ind');
          if (sp) sp.remove();
        });
      }
      tbl.querySelectorAll('thead th.sortable').forEach(function (th) {
        th.addEventListener('click', function () {
          var col = Number(th.getAttribute('data-col'));
          var isNumeric = th.getAttribute('data-type') === 'num';
          var dir = th.getAttribute('data-dir') === 'desc' ? 'asc' : 'desc';
          tbl.querySelectorAll('thead th').forEach(function (h) {
            h.removeAttribute('data-dir');
            var sp = h.querySelector('.ai-sort-ind');
            if (sp) sp.textContent = '⇅';
          });
          th.setAttribute('data-dir', dir);
          var ind = th.querySelector('.ai-sort-ind');
          if (ind) ind.textContent = dir === 'asc' ? '▲' : '▼';
          allRows.sort(function (a, b) {
            var av = (a.children[col] && a.children[col].getAttribute('data-sort')) || '';
            var bv = (b.children[col] && b.children[col].getAttribute('data-sort')) || '';
            if (isNumeric) {
              var an = parseNum(av), bn = parseNum(bv);
              if (!isNaN(an) && !isNaN(bn)) return dir === 'asc' ? an - bn : bn - an;
            }
            return dir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
          });
          allRows.forEach(function (tr) { tbody.appendChild(tr); });
          applyTableState();
        });
      });
      var cpBtn = card.querySelector('.ai-tbl-cp');
      if (cpBtn) cpBtn.addEventListener('click', function () {
        var sp = this.querySelector('span');
        navigator.clipboard.writeText(tableToCsv(tbl)).then(function () {
          if (sp) { sp.textContent = 'Copied'; setTimeout(function () { sp.textContent = 'CSV'; }, 1200); }
        }).catch(function () {});
      });
      var dlBtn = card.querySelector('.ai-tbl-dl');
      if (dlBtn) dlBtn.addEventListener('click', function () {
        var exp = card.getAttribute('data-export') || 'dashboard-ai-table';
        var blob = new Blob([tableToCsv(tbl)], { type: 'text/csv;charset=utf-8;' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url; a.download = exp + '.csv';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      });
    });
    msgsEl.querySelectorAll('.ai-copy:not(.ai-export-rpt)').forEach(function (b) {
      b.addEventListener('click', function () {
        var txt = history[Number(this.getAttribute('data-ci'))]?.content;
        var sp = b.querySelector('span');
        if (!txt) return;
        navigator.clipboard.writeText(txt).then(function () { if (sp) { sp.textContent = 'Copied'; setTimeout(function () { sp.textContent = 'Copy'; }, 1200); } }).catch(function () {});
      });
    });
    msgsEl.querySelectorAll('.ai-export-rpt').forEach(function (b) {
      b.addEventListener('click', function () {
        var msg = history[Number(this.getAttribute('data-ei'))];
        if (!msg || !msg.content) return;
        var rowBody = this.closest('.ai-msg-bot')?.querySelector('.ai-bot-body');
        var contentHtml = rowBody ? rowBody.innerHTML : '<pre>' + esc(msg.content) + '</pre>';
        var w = window.open('', '_blank', 'width=920,height=720');
        if (!w) return;
        var srcs = Array.isArray(msg.sources) && msg.sources.length ? msg.sources.map(esc).join(' · ') : 'Dashboard One';
        w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>Dashboard One — PPC Report</title>' +
          '<style>body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#111827;margin:28px 34px;line-height:1.45}' +
          'header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #0f172a;padding-bottom:10px;margin-bottom:18px}' +
          'h1{font-size:18px;margin:0}h4{font-size:14px;margin:14px 0 6px}.meta{font-size:11px;color:#475569;text-align:right}' +
          'table{width:100%;border-collapse:collapse;margin:10px 0;font-size:11.5px}th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left}th{background:#f1f5f9}' +
          '.ai-tbl-bar,.ai-tbl-foot,.ai-sort-ind,.ai-num-track,.ai-code-cp{display:none!important}' +
          '.ai-kpi-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px;margin:10px 0}' +
          '.ai-kpi-card{border:1px solid #cbd5e1;border-radius:6px;padding:8px 10px}.ai-kpi-v{font-size:18px;font-weight:700;display:block}.ai-kpi-l{font-size:11px;color:#475569}' +
          '.ai-chart-row{margin:4px 0}.ai-chart-track{height:6px;background:#e2e8f0;border-radius:4px}.ai-chart-fill{height:6px;background:#2563eb;border-radius:4px}' +
          'footer{margin-top:22px;padding-top:8px;border-top:1px solid #e2e8f0;font-size:10.5px;color:#64748b}@media print{body{margin:12mm}button{display:none}}</style></head>' +
          '<body><header><div><h1>Jindal Steel Angul · Plate Mill PPC</h1><div style="font-size:12px;color:#475569">Dashboard One AI Report</div></div>' +
          '<div class="meta">' + esc(fmtIst(msg.ts || Date.now())) + '<br>Sources: ' + srcs + '</div></header>' +
          '<main>' + contentHtml + '</main>' +
          '<footer>Generated by Dashboard One AI (' + esc(msg.modelLabel || 'Auto') + ') · <button onclick="window.print()" style="padding:3px 10px;cursor:pointer">Print / Save PDF</button></footer></body></html>');
        w.document.close();
        setTimeout(function () { try { w.focus(); w.print(); } catch (e) {} }, 250);
      });
    });
    msgsEl.querySelectorAll('.ai-code-cp').forEach(function (b) {
      b.addEventListener('click', function () {
        var wrap = this.closest('.ai-codewrap');
        var code = wrap && wrap.querySelector('pre') ? wrap.querySelector('pre').textContent : '';
        var sp = b.querySelector('span');
        if (!code) return;
        navigator.clipboard.writeText(code).then(function () { if (sp) { sp.textContent = 'Copied'; setTimeout(function () { sp.textContent = 'Copy'; }, 1200); } }).catch(function () {});
      });
    });
    msgsEl.querySelectorAll('.ai-ftab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var botEl = this.closest('.ai-msg-bot');
        var panel = botEl && botEl.querySelector('.ai-drawer-panel');
        var card = panel && panel.querySelector('.ai-drawer-card');
        if (!panel || !card) return;
        var key = this.getAttribute('data-ftab');
        var wasOpen = this.getAttribute('aria-expanded') === 'true';
        botEl.querySelectorAll('.ai-ftab').forEach(function (b) { b.setAttribute('aria-expanded', 'false'); });
        if (wasOpen) {
          panel.classList.remove('open');
          return;
        }
        var data = {};
        try { data = JSON.parse(panel.getAttribute('data-panels') || '{}'); } catch (e) {}
        card.innerHTML = data[key] || '';
        card.querySelectorAll('.ai-act-btn').forEach(function (ab) {
          ab.addEventListener('click', function () {
            var pr = this.getAttribute('data-ap') || '';
            if (!pr || busy) return;
            input.value = pr;
            updateSendState();
            sendMessage();
          });
        });
        this.setAttribute('aria-expanded', 'true');
        panel.classList.add('open');
      });
    });
    msgsEl.querySelectorAll('.ai-act-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        var prompt = this.getAttribute('data-ap') || '';
        if (!prompt || busy) return;
        input.value = prompt;
        updateSendState();
        sendMessage();
      });
    });
    msgsEl.querySelectorAll('.ai-retry-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        if (busy) return;
        var errIdx = Number(this.getAttribute('data-retry'));
        var userIdx = errIdx - 1;
        while (userIdx >= 0 && history[userIdx] && history[userIdx].role !== 'user') userIdx--;
        if (userIdx < 0 || !history[userIdx]) return;
        var retryMsg = history[userIdx];
        history.splice(errIdx, 1);
        history.splice(userIdx, 1);
        sendMessage(retryMsg);
      });
    });
    msgsEl.scrollTop = msgsEl.scrollHeight;
  }

  function showSync(cloud) {
    if (!cloud || !cloud.storedBytes) return;
    var ratio = cloud.rawBytes ? Math.round((1 - cloud.storedBytes / cloud.rawBytes) * 100) : 0;
    syncPill.className = 'ai-sync-ok';
    syncPill.textContent = 'D1 · ' + fmtB(cloud.storedBytes) + ' (−' + Math.max(0, ratio) + '%)';
  }

  async function loadCloudHistory() {
    if (loadedCloud) return;
    loadedCloud = true;
    try {
      var r = await fetch('/api/ai/chat?history=1', { cache: 'no-store' });
      if (!r.ok) return;
      var d = await r.json();
      if (Array.isArray(d.threads) && d.threads.length) {
        threads = d.threads.slice(0, 25);
        if (!history.length) {
          activeThreadId = threads[0].id;
          history = (threads[0].messages || []).slice(-36);
        }
        saveLocal(); draw(); updateHeaderTitle(); renderHistMenu();
      }
      if (d.storedBytes) showSync(d);
      else { syncPill.className = 'ai-sync-ok'; syncPill.textContent = 'D1 ready'; }
    } catch (e) {}
  }

  async function checkStatus() {
    checkedStatus = true;
    try {
      var r = await fetch('/api/ai/chat', { cache: 'no-store' });
      var d = await r.json();
      if (r.status === 401) { statusDot.className = 'ai-dot warn'; menuStatus.textContent = 'Sign in to chat'; return; }
      isAdminUser = Boolean(d.isAdmin);
      if (d.userName) {
        profileFirstName = String(d.userName).trim().split(/\s+/)[0] || '';
        if (!history.length && !busy) draw();
      }
      if (Array.isArray(d.models) && d.models.length) { models = d.models; renderModelMenu(); }
      if (d.configured) {
        statusDot.className = 'ai-dot ok';
        menuStatus.textContent = isAdminUser ? ((d.healthyModels || 8) + '/' + (d.totalModels || 8) + ' free models ready') : 'Ready to help';
        loadCloudHistory();
        hydrateThinkVerbBank();
      } else { statusDot.className = 'ai-dot warn'; menuStatus.textContent = isAdminUser ? 'Waiting for NVIDIA_API_KEY' : 'Temporarily unavailable'; }
    } catch (e) { statusDot.className = 'ai-dot warn'; menuStatus.textContent = 'Status unavailable'; }
  }

  // ── Dynamic Header Clearance: keeps chat drawer strictly BELOW whichever header bar is visible ──
  var hdrObserver = null;
  function measureActiveHeaderBottom() {
    var topBottom = 0;
    try {
      var frame = document.getElementById('pageFrame');
      var fs = document.getElementById('frameStage');
      var frameOpen = frame && frame.getAttribute('src') && fs && fs.style.display !== 'none';
      if (frameOpen) {
        var fRect = frame.getBoundingClientRect();
        var doc = frame.contentDocument || (frame.contentWindow && frame.contentWindow.document);
        if (doc && doc.body) {
          var cands = doc.querySelectorAll('.app-header-shell, .app-header, header, .top-bar, .top-wrapper, .topbar, .hdr');
          for (var i = 0; i < cands.length; i++) {
            var el = cands[i];
            var cs = el.ownerDocument.defaultView ? el.ownerDocument.defaultView.getComputedStyle(el) : null;
            if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0)) continue;
            var r = el.getBoundingClientRect();
            if (r.width < 80 || r.height < 28 || r.height > 240 || r.top > 120) continue;
            var b = fRect.top + r.bottom;
            if (b > topBottom) topBottom = b;
          }
          // Observe header resize (wrapping bars on tablet/mobile)
          if (typeof ResizeObserver === 'function' && cands.length) {
            if (hdrObserver) hdrObserver.disconnect();
            hdrObserver = new ResizeObserver(function () { updateChatTopBound(); });
            hdrObserver.observe(cands[0]);
          }
        }
      } else {
        var tw = document.querySelector('.top-wrapper');
        if (tw && !tw.classList.contains('hidden-in-frame')) {
          topBottom = tw.getBoundingClientRect().bottom;
        }
      }
    } catch (e) {}
    return topBottom;
  }

  function updateChatTopBound() {
    var vh = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
    var hdrBottom = measureActiveHeaderBottom();
    var fabRect = fab.getBoundingClientRect();
    var bottomGap = Math.max(68, Math.round(window.innerHeight - fabRect.top + 12));
    var topClear = hdrBottom > 24 ? Math.round(hdrBottom + 12) : 20;
    var avail = Math.max(220, Math.round(vh - topClear - bottomGap));
    drawer.style.maxHeight = avail + 'px';
  }

  var closeTimer = null;
  function setOpen(open) {
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
    fab.setAttribute('aria-expanded', String(open));
    if (open) clearFabUnread();
    if (!open) {
      setHistOpen(false); setModelOpen(false);
      if (!drawer.classList.contains('open')) return;
      drawer.classList.remove('open');
      drawer.classList.add('closing');
      var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      closeTimer = setTimeout(function () {
        drawer.classList.remove('closing', 'mounted');
        closeTimer = null;
      }, reduce ? 0 : 210);
      fab.focus();
      return;
    }
    if (!checkedStatus) checkStatus();
    updateChatTopBound();
    getStartersForPage(getActiveFrameInfo(), true);
    draw(); updateHeaderTitle(); updateSendState();
    drawer.classList.remove('closing');
    drawer.classList.add('mounted');
    // Force reflow so the grow-up transition always plays smoothly from the button origin!
    void drawer.offsetWidth;
    drawer.classList.add('open');
    setTimeout(function () { updateChatTopBound(); input.focus(); }, 220);
  }

  async function safeJson(res) {
    var txt = await res.text();
    try { return JSON.parse(txt); }
    catch (e) {
      var clean = String(txt || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
      return { error: isAdminUser ? (res.status === 504 ? 'Server timed out (504).' : (clean || ('HTTP ' + res.status))) : FRIENDLY_ERR, _nonJson: true };
    }
  }

  async function postChat(payload) {
    var r = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    var d = await safeJson(r);
    // Automatic single retry on gateway 502/504 across all healthy configured providers!
    if ((r.status === 502 || r.status === 504 || d._nonJson) && payload.model === 'auto') {
      r = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      d = await safeJson(r);
    }
    return { r: r, d: d };
  }

  async function sendMessage(retryUserMsg) {
    if (busy) return;
    var userMsg;
    if (retryUserMsg) {
      userMsg = { role: 'user', content: retryUserMsg.content || '', media: Array.isArray(retryUserMsg.media) ? retryUserMsg.media.slice() : [], ts: Date.now() };
    } else {
      var text = (input.value || '').trim();
      if (!text && !pendingMedia.length) return;
      var attached = pendingMedia.slice();
      pendingMedia = []; drawPending();
      input.value = ''; input.style.height = 'auto';
      userMsg = { role: 'user', content: text, media: attached, ts: Date.now() };
    }
    var prevHistory = history.filter(function (m) { return !m.error; });
    var pageContext = readActivePageContext();
    history.push(userMsg);
    busy = true; startThinking(userMsg.content || '', (pageContext && pageContext.title) || ''); updateSendState(); draw();
    var succeeded = false;
    try {
      var resp = await postChat({
        threadId: activeThreadId,
        model: selectedModel,
        includeDashboard: includeDashboard,
        pageContext: pageContext,
        messages: prevHistory.slice(-12).concat([userMsg]),
        allHistory: prevHistory.slice(-34),
      });
      var r = resp.r, d = resp.d;
      if (!r.ok) throw new Error(d.error || ('HTTP ' + r.status));
      if (d.threadId) activeThreadId = d.threadId;
      var actRes = Array.isArray(d.actions) && d.actions.length ? await runAiActions(d.actions) : { log: [], needsReread: false };
      history.push({
        role: 'assistant',
        content: d.reply,
        modelLabel: d.modelLabel || '',
        sources: Array.isArray(d.sources) ? d.sources : [],
        sourceMeta: Array.isArray(d.sourceMeta) ? d.sourceMeta : [],
        dataTables: Array.isArray(d.dataTables) ? d.dataTables : [],
        actionLog: actRes.log,
        learned: !!d.learned,
        memoryUsed: Number(d.memoryUsed) || 0,
        fallbackUsed: !!d.fallbackUsed,
        latencyMs: d.latencyMs,
        tokens: d.usage && d.usage.total_tokens ? d.usage.total_tokens : null,
        ts: Date.now(),
      });
      // One automatic follow-up read after navigating / switching tabs / filtering so user gets the live answer in one prompt!
      if (actRes.needsReread && includeDashboard) {
        draw();
        var freshCtx = readActivePageContext();
        if (freshCtx) {
          var followUser = { role: 'user', content: 'I executed those actions (' + actRes.log.join(', ') + '). Now summarize the relevant information directly from the freshly loaded page.', ts: Date.now() };
          var resp2 = await postChat({
            threadId: activeThreadId,
            model: selectedModel,
            includeDashboard: true,
            pageContext: freshCtx,
            messages: history.filter(function (m) { return !m.error; }).slice(-10).concat([followUser]),
            allHistory: history.filter(function (m) { return !m.error; }).slice(-34),
          });
          var r2 = resp2.r, d2 = resp2.d;
          if (r2.ok && d2.reply) {
            history.push({
              role: 'assistant',
              content: d2.reply,
              modelLabel: d2.modelLabel || '',
              sources: Array.isArray(d2.sources) ? d2.sources : [],
              sourceMeta: Array.isArray(d2.sourceMeta) ? d2.sourceMeta : [],
              dataTables: Array.isArray(d2.dataTables) ? d2.dataTables : [],
              fallbackUsed: !!d2.fallbackUsed,
              latencyMs: d2.latencyMs,
              tokens: d2.usage && d2.usage.total_tokens ? d2.usage.total_tokens : null,
              ts: Date.now(),
            });
            d = d2;
          }
        }
      }
      var existing = threads.find(function (t) { return t.id === activeThreadId; });
      var tObj = {
        id: activeThreadId,
        title: (existing && existing.title) || d.threadTitle || deriveTitle(history),
        updatedAt: Date.now(),
        messages: history.filter(function (m) { return !m.error; }).slice(-36),
      };
      threads = [tObj].concat(threads.filter(function (t) { return t.id !== activeThreadId; })).slice(0, 25);
      statusDot.className = 'ai-dot ok';
      menuStatus.textContent = isAdminUser
        ? ((d.visionUsed ? 'Vision · ' : '') + (d.healthyModels || 8) + '/' + (d.totalModels || 8) + ' ready · ' + (d.remaining ?? '') + ' left/min')
        : 'Ready to help';
      if (d.cloud && d.cloud.synced) showSync(d.cloud);
      succeeded = true;
      // If user closed the drawer while waiting for a reply, breathe-glow the Ask AI button
      if (!drawer.classList.contains('open')) markFabUnread();
    } catch (e) {
      history.push({ role: 'assistant', error: true, content: isAdminUser ? (e.message || 'Request failed.') : FRIENDLY_ERR });
      if (!drawer.classList.contains('open')) markFabUnread();
    } finally {
      if (succeeded && userMsg.media) userMsg.media = userMsg.media.map(function (x) { return x.kind === 'image' ? { kind: 'image', name: x.name, thumb: x.thumb, size: x.size } : { kind: 'file', name: x.name, size: x.size, preview: x.preview }; });
      busy = false; stopThinking(); saveLocal(); updateHeaderTitle(); renderHistMenu(); draw(); updateSendState();
      if (drawer.classList.contains('open')) input.focus();
    }
  }

  // ── Unread Backlit Breathing Glow (for real replies arriving while drawer is closed) ──
  function markFabUnread() {
    if (drawer.classList.contains('open')) return;
    fab.classList.add('has-unread');
    fab.setAttribute('aria-label', 'Open AI Assistant — new message');
  }
  function clearFabUnread() {
    fab.classList.remove('has-unread');
    fab.setAttribute('aria-label', 'Open AI Assistant');
  }
  window.__aiNotify = { markUnread: markFabUnread, clearUnread: clearFabUnread };

  // Refresh dashboard context chip & dynamic header clearance whenever iframe navigates
  var frameEl = document.getElementById('pageFrame');
  if (frameEl) frameEl.addEventListener('load', function () {
    updateCtxBadge();
    updateChatTopBound();
    setTimeout(updateChatTopBound, 450);
    setTimeout(updateChatTopBound, 1200);
    try {
      var fd = frameEl.contentDocument;
      if (fd) fd.addEventListener('click', function () { setTimeout(updateChatTopBound, 180); });
    } catch (e) {}
    if (drawer.classList.contains('open') && !history.length) {
      getStartersForPage(getActiveFrameInfo(), true);
      draw();
    }
  });
  var homeBtnEl = document.getElementById('homeBtn');
  if (homeBtnEl) homeBtnEl.addEventListener('click', function () {
    if (hdrObserver) { hdrObserver.disconnect(); hdrObserver = null; }
    setTimeout(function () {
      updateChatTopBound();
      updateCtxBadge();
      if (drawer.classList.contains('open') && !history.length) draw();
    }, 220);
  });

  fab.addEventListener('click', function () { setOpen(!drawer.classList.contains('open')); });
  histBtn.addEventListener('click', function (e) { e.stopPropagation(); setHistOpen(!histMenu.classList.contains('open')); });
  histSearch.addEventListener('input', renderHistMenu);
  histSearch.addEventListener('click', function (e) { e.stopPropagation(); });
  document.getElementById('aiHistNewBtn').addEventListener('click', startNewChat);
  document.getElementById('aiNewBtn').addEventListener('click', startNewChat);
  var briefBtn = document.getElementById('aiBriefBtn');
  if (briefBtn) briefBtn.addEventListener('click', function () {
    if (busy) return;
    if (!drawer.classList.contains('open')) setOpen(true);
    input.value = 'Give me a crisp IST PPC Shift Brief using live sheets: released vs unreleased BTR/BTC/BTP, latest SBU/FI release date, top 5 customers by open order lines, Slab Stock ONLY from sheets/slab-stock.json (NOT EBTP — PRI1=Plate Mill, SRLA=SMS), Plate Stock from ZSTK as 3 cards (FG, WIP & Other, DECT) plus oldest aging plate, 4. Oldest Open Balance Heats in the exact PIVOT format (Slab Thk x Slab Width x Casting Grade vs Balance Qty (MT) & No of Heats, SAP only, ignore MES), and live planned rakes. Use KPI cards and compact tables.';
    updateSendState();
    sendMessage();
  });
  modelBtn.addEventListener('click', function (e) { e.stopPropagation(); setModelOpen(!modelMenu.classList.contains('open')); });
  ctxBtn.addEventListener('click', function () { includeDashboard = !includeDashboard; updateCtxBadge(); });
  document.addEventListener('click', function (e) {
    if (!histMenu.contains(e.target) && !histBtn.contains(e.target)) setHistOpen(false);
    if (!modelMenu.contains(e.target) && !modelBtn.contains(e.target)) setModelOpen(false);
  });
  window.addEventListener('resize', function () {
    updateChatTopBound();
    if (histMenu.classList.contains('open')) positionMenu(histMenu, histBtn, false);
    if (modelMenu.classList.contains('open')) positionMenu(modelMenu, modelBtn.closest('.ai-composer') || modelBtn, true);
  });
  document.getElementById('aiCloseBtn').addEventListener('click', function () { setOpen(false); });
  document.getElementById('aiExpandBtn').addEventListener('click', function () {
    drawer.classList.toggle('wide');
    setTimeout(function () {
      if (histMenu.classList.contains('open')) positionMenu(histMenu, histBtn, false);
      if (modelMenu.classList.contains('open')) positionMenu(modelMenu, modelBtn.closest('.ai-composer') || modelBtn, true);
    }, 220);
  });
  document.getElementById('aiUploadBtn').addEventListener('click', function () { fileInput.click(); });
  fileInput.addEventListener('change', function () { addFiles(this.files); this.value = ''; });
  form.addEventListener('submit', function (e) { e.preventDefault(); sendMessage(); });
  input.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); } });
  input.addEventListener('input', function () { this.style.height = 'auto'; this.style.height = Math.min(120, this.scrollHeight) + 'px'; updateSendState(); });
  input.addEventListener('paste', function (e) { var items = e.clipboardData && e.clipboardData.files; if (items && items.length) { e.preventDefault(); addFiles(items); } });
  drawer.addEventListener('dragover', function (e) { e.preventDefault(); drawer.classList.add('dragover'); });
  drawer.addEventListener('dragleave', function (e) { if (!drawer.contains(e.relatedTarget)) drawer.classList.remove('dragover'); });
  drawer.addEventListener('drop', function (e) { e.preventDefault(); drawer.classList.remove('dragover'); if (e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files); });
  lightbox.addEventListener('click', function (e) { if (e.target === lightbox) closeLightbox(); });
  if (lightboxClose) lightboxClose.addEventListener('click', closeLightbox);
  if (lightboxBar) lightboxBar.addEventListener('click', function (e) { e.stopPropagation(); });
  lightboxImg.addEventListener('click', function (e) { e.stopPropagation(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (lightbox.classList.contains('open')) closeLightbox();
      else if (histMenu.classList.contains('open')) setHistOpen(false);
      else if (modelMenu.classList.contains('open')) setModelOpen(false);
      else if (drawer.classList.contains('open')) setOpen(false);
    }
  });
})();
