// Shared cross-dashboard deep-link bar (PM Yard 3D, Plate Tracker, Ask AI) + compact PPC rule hint.
// Zero-regression: never alters table layouts, React DOM, or existing page logic.
(function () {
  'use strict';

  var page = (location.pathname.split('/').pop() || '').toLowerCase();
  var HINTS = {
    'order-status-report.html': 'Released = Captive / SBU Released / FI Released / FI Released(2) · FI Released (1) = Unreleased',
    'plate-tagging-tool.html': 'Match using Unrestr. only · Exclude DECT (report separately)',
    'plate-mill-orderbook-studio.html': 'TPH: Super ≥200 · High 170–200 · Mid 130–170 · Low <130 · 2-wide slit: (T≤12 & W≤1700) ‖ (T≤80 & W≤2200)',
    'grade-clubbing-matrix.html': 'Repeater = Repeated Special · Runner = Regular · Stranger = New Special · Use Casting Grade',
  };

  var style = document.createElement('style');
  style.textContent = [
    '#d1QuickBar{position:fixed;left:14px;bottom:14px;z-index:960;display:none;align-items:center;gap:6px;padding:6px 10px;border-radius:999px;background:rgba(15,23,42,.88);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border:1px solid rgba(255,255,255,.16);color:#f8fafc;font:600 11.5px/1.2 system-ui,-apple-system,Segoe UI,sans-serif;box-shadow:0 10px 28px rgba(0,0,0,.34);max-width:calc(100vw - 140px);flex-wrap:wrap}',
    'html[data-theme="light"] #d1QuickBar{background:rgba(255,255,255,.92);color:#0f172a;border-color:rgba(15,23,42,.14)}',
    '#d1QuickBar.on{display:inline-flex}',
    '#d1QuickBar button{border:1px solid rgba(148,163,184,.32);background:transparent;color:inherit;border-radius:999px;padding:4px 9px;font:600 11px/1 inherit;cursor:pointer;white-space:nowrap}',
    '#d1QuickBar button:hover{background:rgba(59,130,246,.22);border-color:rgba(59,130,246,.55)}',
    '#d1QuickBar .d1-qid{font-family:ui-monospace,monospace;opacity:.88;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '#d1PpcHint{position:fixed;left:14px;bottom:14px;z-index:940;padding:4px 10px;border-radius:999px;background:rgba(15,23,42,.62);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);border:1px solid rgba(255,255,255,.10);color:rgba(241,245,249,.82);font:500 10.5px/1.2 system-ui,-apple-system,Segoe UI,sans-serif;max-width:calc(100vw - 160px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;pointer-events:none}',
    'html[data-theme="light"] #d1PpcHint{background:rgba(255,255,255,.78);color:#334155;border-color:rgba(15,23,42,.10)}',
    '@media(max-width:720px){#d1PpcHint{display:none}}',
  ].join('');
  document.head.appendChild(style);

  var bar = document.createElement('div');
  bar.id = 'd1QuickBar';
  bar.innerHTML = '<span class="d1-qid" id="d1QuickId"></span>' +
    '<button type="button" id="d1qYard">3D Yard</button>' +
    '<button type="button" id="d1qTrack">Tracker</button>' +
    '<button type="button" id="d1qAi">Ask AI</button>' +
    '<button type="button" id="d1qClose" aria-label="Dismiss">×</button>';
  document.body.appendChild(bar);

  var hintText = HINTS[page];
  var hint = null;
  if (hintText) {
    hint = document.createElement('div');
    hint.id = 'd1PpcHint';
    hint.textContent = hintText;
    hint.title = hintText;
    document.body.appendChild(hint);
  }

  var activeId = '';
  var ID_RE = /\b([A-Za-z]\d{6,8}[A-Za-z0-9]{1,3}|\d{8,13})\b/;

  function showFor(id) {
    activeId = String(id || '').trim().toUpperCase();
    if (!activeId) return;
    document.getElementById('d1QuickId').textContent = activeId;
    bar.classList.add('on');
    if (hint) hint.style.display = 'none';
  }
  function hideBar() {
    bar.classList.remove('on');
    if (hint) hint.style.display = '';
    activeId = '';
  }

  function jump(target, q) {
    try {
      if (window.parent && typeof window.parent.__deepLink === 'function') {
        window.parent.__deepLink(target, q);
        return;
      }
    } catch (e) {}
    window.open(target + '?find=' + encodeURIComponent(q), '_blank');
  }

  document.getElementById('d1qYard').addEventListener('click', function () { if (activeId) jump('PM-Yard.html', activeId); });
  document.getElementById('d1qTrack').addEventListener('click', function () { if (activeId) jump('Plate-Tracker.html', activeId); });
  document.getElementById('d1qAi').addEventListener('click', function () {
    if (!activeId) return;
    try {
      var p = window.parent && window.parent.document;
      if (p) {
        var fab = p.getElementById('aiChatFab');
        var drawer = p.getElementById('aiChatDrawer');
        var inp = p.getElementById('aiInput');
        if (fab && drawer && !drawer.classList.contains('open')) fab.click();
        setTimeout(function () {
          if (inp) { inp.value = 'Check complete status of ' + activeId; inp.dispatchEvent(new Event('input', { bubbles: true })); }
          var send = p.getElementById('aiSendBtn');
          if (send && !send.disabled) send.click();
        }, 260);
      }
    } catch (e) {}
  });
  document.getElementById('d1qClose').addEventListener('click', hideBar);

  // Detect text selection of any SO / UID / Batch / Plate ID
  document.addEventListener('mouseup', function () {
    var sel = String(window.getSelection ? window.getSelection() : '').trim();
    if (!sel || sel.length > 26) return;
    var m = sel.match(ID_RE);
    if (m) showFor(m[1]);
  });

  // Double-clicking a table cell containing an SO / UID / Batch / Plate ID opens quick actions too
  document.addEventListener('dblclick', function (e) {
    var td = e.target && e.target.closest ? e.target.closest('td, code, .batch, .so') : null;
    if (!td) return;
    var m = String(td.textContent || '').trim().match(ID_RE);
    if (m) showFor(m[1]);
  });

  // Forward Ctrl+K / Cmd+K to Hub Command Palette
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 'k') {
      try {
        if (window.parent && typeof window.parent.__openCmdPalette === 'function') {
          e.preventDefault();
          window.parent.__openCmdPalette();
        }
      } catch (err) {}
    }
  });
})();
