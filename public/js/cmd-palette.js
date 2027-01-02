// Global Ctrl+K / Cmd+K Command Palette & Cross-Page Deep Link Helper
(function () {
  'use strict';

  var TOOLS = [
    { label: 'Home Hub', page: 'home', desc: 'All Dashboard One tools' },
    { label: 'Order Status Report', page: 'Order-Status-Report.html', desc: 'Customer order progress & pending tonnage' },
    { label: 'Auto BTR / BTP', page: 'Auto-BTP.html', desc: 'SAP automation control center & PCs' },
    { label: 'PM Yard (3D)', page: 'PM-Yard.html', desc: 'Live 3D yard inventory & aging' },
    { label: 'Plate Tracker', page: 'Plate-Tracker.html', desc: 'Plate traceability & ticket lookup' },
    { label: 'Rake Planner', page: 'Rake-Planner.html', desc: 'Rail rake planning, map & freight' },
    { label: 'Plate Tagging Tool', page: 'Plate-Tagging-Tool.html', desc: 'Match free-stock plates to orders' },
    { label: 'Plate Mill TPH Studio', page: 'Plate-Mill-Orderbook-Studio.html', desc: 'Orderbook, mill TPH & slitting' },
    { label: 'VDO Generator', page: 'VDO-Generator.html', desc: 'Value of Delayed Orders calculator' },
    { label: 'SMS Heat Planner', page: 'SMS-Heat-Planner.html', desc: 'Daily & monthly SMS heat planning' },
    { label: 'Casting Sequencer', page: 'Casting-Sequencer.html', desc: 'Live slab caster sequencer synced with SMS Grade Plan' },
    { label: 'Truck Dashboard', page: 'Truck-Dashboard.html', desc: 'Road dispatch, freight & SOB' },
    { label: 'Grade Clubbing Matrix', page: 'Grade-Clubbing-Matrix.html', desc: 'Steel grade compatibility rules' },
    { label: 'Thickness Tolerance', page: 'Thickness-Tolerance.html', desc: 'ASME SA-20M / ASTM A6M calculator' },
    { label: 'Admin Console', page: 'admin.html', desc: 'Users, stats, AI usage & env drift' },
  ];

  // Expose universal deep-link helper for child dashboards & AI actions
  function deepLink(page, findQuery) {
    var target = page;
    if (findQuery) {
      target += (target.indexOf('?') === -1 ? '?' : '&') + 'find=' + encodeURIComponent(String(findQuery).trim());
    }
    if (page === 'home') {
      var hb = document.getElementById('homeBtn');
      if (hb) hb.click();
      return;
    }
    if (page === 'admin.html') {
      window.location.href = '/admin.html';
      return;
    }
    if (typeof window.__openInFrame === 'function') {
      var hit = TOOLS.find(function (t) { return t.page === page; });
      window.__openInFrame(target, hit ? hit.label : page, true);
      if (findQuery && page === 'PM-Yard.html' && typeof window.__runAiActions === 'function') {
        setTimeout(function () { window.__runAiActions([{ type: 'yard_find', value: String(findQuery).trim() }]); }, 900);
      }
      return;
    }
    window.location.href = '/#/' + encodeURIComponent(target);
  }
  window.__deepLink = deepLink;

  // Inject minimal theme-aware styles
  var style = document.createElement('style');
  style.textContent = [
    '#cmdPalBackdrop{position:fixed;inset:0;z-index:1400;display:none;align-items:flex-start;justify-content:center;padding:12vh 16px 16px;background:rgba(2,6,23,.52);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}',
    '#cmdPalBackdrop.open{display:flex}',
    '#cmdPal{width:min(580px,100%);border-radius:var(--radius-lg,16px);overflow:hidden;border:1px solid var(--glass-border,rgba(255,255,255,.16));background:var(--overlay-fill,rgba(15,23,42,.92));backdrop-filter:blur(24px) saturate(150%);-webkit-backdrop-filter:blur(24px) saturate(150%);box-shadow:0 28px 70px rgba(0,0,0,.48);color:var(--tx,#f8fafc);font-family:var(--font-body,system-ui,sans-serif)}',
    'html[data-theme="light"] #cmdPal{background:rgba(255,255,255,.94);color:#0f172a;border-color:rgba(15,23,42,.12)}',
    'html[data-theme-style="carbon"] #cmdPal,html[data-theme-style="classic"] #cmdPal{border-radius:0}',
    '#cmdPalTop{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid rgba(148,163,184,.22)}',
    '#cmdPalInput{flex:1;min-width:0;border:0;outline:0;background:transparent;color:inherit;font:500 15px/1.3 inherit}',
    '#cmdPalKbd{font:600 10.5px/1 ui-monospace,monospace;padding:4px 7px;border-radius:5px;border:1px solid rgba(148,163,184,.35);opacity:.72}',
    '#cmdPalList{max-height:min(380px,56vh);overflow-y:auto;padding:6px}',
    '.cmd-item{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;text-align:left;padding:9px 11px;border-radius:9px;border:0;background:transparent;color:inherit;cursor:pointer;font:500 13px/1.25 inherit}',
    'html[data-theme-style="carbon"] .cmd-item,html[data-theme-style="classic"] .cmd-item{border-radius:0}',
    '.cmd-item:hover,.cmd-item.sel{background:color-mix(in srgb,var(--primary,#3b82f6) 16%,transparent)}',
    '.cmd-l{display:flex;flex-direction:column;gap:2px;min-width:0}.cmd-t{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.cmd-d{font-size:11.5px;opacity:.68;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.cmd-tag{font:600 10px/1 ui-monospace,monospace;text-transform:uppercase;padding:3px 6px;border-radius:999px;background:rgba(148,163,184,.16);opacity:.85;flex-shrink:0}',
    '#cmdPalFoot{display:flex;justify-content:space-between;padding:7px 14px;border-top:1px solid rgba(148,163,184,.16);font-size:11px;opacity:.66}',
  ].join('');
  document.head.appendChild(style);

  var bd = document.createElement('div');
  bd.id = 'cmdPalBackdrop';
  bd.setAttribute('role', 'dialog');
  bd.setAttribute('aria-label', 'Quick command palette');
  bd.innerHTML =
    '<div id="cmdPal">' +
      '<div id="cmdPalTop">' +
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>' +
        '<input id="cmdPalInput" type="search" placeholder="Jump to dashboard, or paste SO / UID / Plate ID / customer…" autocomplete="off">' +
        '<span id="cmdPalKbd">ESC</span>' +
      '</div>' +
      '<div id="cmdPalList"></div>' +
      '<div id="cmdPalFoot"><span>↑↓ navigate · Enter run</span><span>Ctrl+K / ⌘K</span></div>' +
    '</div>';
  document.body.appendChild(bd);

  var input = document.getElementById('cmdPalInput');
  var list = document.getElementById('cmdPalList');
  var items = [];
  var selIdx = 0;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function buildItems(raw) {
    var q = String(raw || '').trim();
    var ql = q.toLowerCase();
    var out = [];

    if (q) {
      var looksId = /\b([A-Za-z]\d{6,8}[A-Za-z0-9]{1,3}|\d{8,13})\b/.test(q);
      if (looksId) {
        out.push({ tag: '3D Yard', title: 'Highlight “' + q + '” in PM Yard', desc: 'Open 3D yard and focus plate / SO / bin', run: function () { deepLink('PM-Yard.html', q); } });
        out.push({ tag: 'Trace', title: 'Trace “' + q + '” in Plate Tracker', desc: 'Open Plate Tracker and search immediately', run: function () { deepLink('Plate-Tracker.html', q); } });
      }
      out.push({ tag: 'Ask AI', title: 'Ask AI about “' + q + '”', desc: 'Checks EBTP, ZSTK, Slab Stock, Balance Heat & web', run: function () {
        var fab = document.getElementById('aiChatFab');
        var drawer = document.getElementById('aiChatDrawer');
        var aiIn = document.getElementById('aiInput');
        if (fab && drawer && !drawer.classList.contains('open')) fab.click();
        setTimeout(function () {
          if (aiIn) { aiIn.value = q; aiIn.dispatchEvent(new Event('input', { bubbles: true })); }
          var send = document.getElementById('aiSendBtn');
          if (send && !send.disabled) send.click();
        }, 260);
      } });
      if (!looksId) {
        out.push({ tag: '3D Yard', title: 'Search “' + q + '” in PM Yard', desc: 'Filter 3D yard by customer, grade or bin', run: function () { deepLink('PM-Yard.html', q); } });
      }
    }

    var actions = [
      { tag: 'AI', title: 'IST Shift Brief', desc: 'Morning PPC snapshot (BTR/BTC/BTP, Slab, ZSTK, Heats, Rakes)', run: function () {
        var b = document.getElementById('aiBriefBtn');
        if (b) b.click();
      } },
      { tag: 'AI', title: 'Open Ask AI Chat', desc: 'Multi-provider free AI assistant', run: function () {
        var fab = document.getElementById('aiChatFab');
        var drawer = document.getElementById('aiChatDrawer');
        if (fab && drawer && !drawer.classList.contains('open')) fab.click();
      } },
      { tag: 'Theme', title: 'Toggle Dark / Light Theme', desc: 'Switch display polarity', run: function () {
        var tb = document.getElementById('themeBtn') || document.querySelector('[data-theme-toggle], #themeToggle');
        if (tb) tb.click();
      } },
    ];
    actions.forEach(function (a) {
      if (!ql || (a.title + ' ' + a.desc).toLowerCase().indexOf(ql) !== -1) out.push(a);
    });

    TOOLS.forEach(function (t) {
      if (!ql || (t.label + ' ' + t.desc + ' ' + t.page).toLowerCase().indexOf(ql) !== -1) {
        out.push({ tag: 'Page', title: t.label, desc: t.desc, run: function () { deepLink(t.page, ''); } });
      }
    });
    return out.slice(0, 16);
  }

  function render() {
    items = buildItems(input.value);
    if (selIdx >= items.length) selIdx = 0;
    if (!items.length) {
      list.innerHTML = '<div style="padding:18px;text-align:center;opacity:.65;font-size:12.5px">No matching commands</div>';
      return;
    }
    list.innerHTML = items.map(function (it, i) {
      return '<button type="button" class="cmd-item' + (i === selIdx ? ' sel' : '') + '" data-ci="' + i + '">' +
        '<span class="cmd-l"><span class="cmd-t">' + esc(it.title) + '</span><span class="cmd-d">' + esc(it.desc) + '</span></span>' +
        '<span class="cmd-tag">' + esc(it.tag) + '</span></button>';
    }).join('');
    list.querySelectorAll('[data-ci]').forEach(function (b) {
      b.addEventListener('click', function () {
        var idx = Number(this.getAttribute('data-ci'));
        close();
        if (items[idx] && items[idx].run) items[idx].run();
      });
    });
  }

  function open() {
    bd.classList.add('open');
    selIdx = 0;
    input.value = '';
    render();
    setTimeout(function () { input.focus(); }, 20);
  }
  function close() { bd.classList.remove('open'); }
  window.__openCmdPalette = open;

  input.addEventListener('input', function () { selIdx = 0; render(); });
  input.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); selIdx = (selIdx + 1) % Math.max(1, items.length); render(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); selIdx = (selIdx - 1 + Math.max(1, items.length)) % Math.max(1, items.length); render(); }
    else if (e.key === 'Enter' && items[selIdx]) { e.preventDefault(); var fn = items[selIdx].run; close(); fn(); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  bd.addEventListener('click', function (e) { if (e.target === bd) close(); });

  function onKey(e) {
    if ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 'k') {
      e.preventDefault();
      if (bd.classList.contains('open')) close(); else open();
    }
  }
  document.addEventListener('keydown', onKey);
  var pf = document.getElementById('pageFrame');
  if (pf) pf.addEventListener('load', function () {
    try { if (pf.contentDocument) pf.contentDocument.addEventListener('keydown', onKey); } catch (e) {}
  });
})();
