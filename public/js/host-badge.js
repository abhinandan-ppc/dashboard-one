/* ════════════════════════════════════════════════════════════════════════════
   HOST BADGE — Prominent dynamic hosting branding (AWS Amplify / Vercel)
   Shown in every page's header across Dashboard One (static, React, and 404).
   Loaded automatically by theme-boot.js on all sub-pages, and directly by
   index.html. Hidden on localhost/non-hosted environments.
   ════════════════════════════════════════════════════════════════════════════ */
(function () {
  "use strict";
  if (window.__jsplHostBadgeInit) return;
  window.__jsplHostBadgeInit = true;

  var host = (location.hostname || "").toLowerCase();
  var platform = "";
  if (/(?:^|\.)amplifyapp\.com$|(?:^|\.)amplify\.app$/i.test(host)) {
    platform = "amplify";
  } else if (/(?:^|\.)vercel\.app$/i.test(host)) {
    platform = "vercel";
  }
  if (!platform) return;

  var isDev = /pmppc-dev|(?:^|[.-])dev(?:[.-]|$)|^preview-/i.test(host);
  var envLabel = isDev ? "Dev" : "Production";
  var platformName = platform === "amplify" ? "AWS Amplify" : "Vercel";
  var targetPlatform = platform === "amplify" ? "vercel" : "amplify";
  var targetPlatformName = targetPlatform === "amplify" ? "AWS Amplify" : "Vercel";
  var targetHost = targetPlatform === "amplify"
    ? (isDev ? "pmppc-dev.amplify.app" : "pmppc.amplify.app")
    : (isDev ? "pmppc-dev.vercel.app" : "pmppc.vercel.app");
  var isHub = location.pathname === "/" || /\/index\.html$/i.test(location.pathname);
  var fullTitle = "Hosted on " + platformName + " · " + envLabel + (isHub ? " (click to switch to " + targetPlatformName + ")" : "");

  var CSS = [
    ".host-badge{",
    "  display:inline-flex!important;align-items:center!important;justify-content:center!important;",
    "  flex:0 0 auto!important;gap:4px;height:20px;padding:0 7px 0 6px;",
    "  border-radius:999px;font-family:var(--font-body,'Segoe UI Variable Text','Segoe UI',system-ui,sans-serif);",
    "  font-size:10px;font-weight:700;line-height:1;letter-spacing:0.01em;",
    "  white-space:nowrap!important;text-decoration:none;cursor:default;user-select:none;",
    "  vertical-align:middle;box-sizing:border-box;margin-left:4px;",
    "  transition:transform .16s ease,box-shadow .16s ease,border-color .16s ease,filter .16s ease;",
    "}",
    ".host-badge.hb-switchable{cursor:pointer!important}",
    ".host-badge.hb-switchable:focus-visible{outline:2px solid var(--primary,#0ea5e9);outline-offset:2px}",
    ".host-badge[hidden]{display:none!important}",
    ".host-badge .hb-logo{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto}",
    ".host-badge .hb-logo svg{display:block;fill:currentColor}",
    ".host-badge[data-host='amplify'] .hb-logo svg{width:11px;height:11px}",
    ".host-badge[data-host='vercel'] .hb-logo svg{width:9px;height:9px}",
    ".host-badge .hb-label{display:inline-flex;align-items:baseline;line-height:1;color:inherit}",
    ".host-badge .hb-env{",
    "  display:inline-flex;align-items:center;height:13px;padding:0 4px;margin-left:2px;",
    "  border-radius:999px;font-size:7.5px;font-weight:800;letter-spacing:0.05em;",
    "  text-transform:uppercase;line-height:1;",
    "}",
    /* AWS Amplify — dark mode (default) */
    ".host-badge[data-host='amplify']{",
    "  color:#ffd18a;",
    "  background:linear-gradient(135deg,rgba(255,153,0,.18),rgba(255,153,0,.07));",
    "  border:1px solid rgba(255,153,0,.45);",
    "  box-shadow:none;",
    "}",
    ".host-badge[data-host='amplify'] .hb-logo{color:#ff9900}",
    ".host-badge[data-host='amplify'] .hb-env{background:rgba(255,153,0,.22);color:#ffe4b5;border:1px solid rgba(255,153,0,.4)}",
    ".host-badge[data-host='amplify']:hover{transform:translateY(-1px);border-color:rgba(255,179,64,.8);box-shadow:0 2px 10px rgba(255,153,0,.22)}",
    /* AWS Amplify — light mode */
    "html[data-theme='light'] .host-badge[data-host='amplify']{",
    "  color:#92400e;",
    "  background:linear-gradient(135deg,rgba(255,153,0,.16),rgba(245,158,11,.06));",
    "  border:1px solid rgba(217,119,6,.42);",
    "  box-shadow:none;",
    "}",
    "html[data-theme='light'] .host-badge[data-host='amplify'] .hb-logo{color:#d97706}",
    "html[data-theme='light'] .host-badge[data-host='amplify'] .hb-env{background:rgba(217,119,6,.14);color:#92400e;border:1px solid rgba(217,119,6,.32)}",
    /* Vercel — dark mode (default) */
    ".host-badge[data-host='vercel']{",
    "  color:#e2e8f0;",
    "  background:linear-gradient(135deg,rgba(255,255,255,.12),rgba(255,255,255,.05));",
    "  border:1px solid rgba(255,255,255,.26);",
    "  box-shadow:none;",
    "}",
    ".host-badge[data-host='vercel'] .hb-logo{color:#ffffff}",
    ".host-badge[data-host='vercel'] .hb-env{background:rgba(255,255,255,.14);color:#ffffff;border:1px solid rgba(255,255,255,.26)}",
    ".host-badge[data-host='vercel']:hover{transform:translateY(-1px);border-color:rgba(255,255,255,.52);box-shadow:0 2px 10px rgba(255,255,255,.1)}",
    /* Vercel — light mode */
    "html[data-theme='light'] .host-badge[data-host='vercel']{",
    "  color:#1e293b;",
    "  background:linear-gradient(135deg,rgba(15,23,42,.07),rgba(15,23,42,.03));",
    "  border:1px solid rgba(15,23,42,.22);",
    "  box-shadow:none;",
    "}",
    "html[data-theme='light'] .host-badge[data-host='vercel'] .hb-logo{color:#0f172a}",
    "html[data-theme='light'] .host-badge[data-host='vercel'] .hb-env{background:rgba(15,23,42,.08);color:#0f172a;border:1px solid rgba(15,23,42,.2)}",
    /* Style overrides: Carbon (sharp) & Win11 Fluent (soft square) */
    "html[data-style='carbon'] .host-badge,html[data-theme-style='carbon'] .host-badge,html[data-style='carbon'] .host-badge .hb-env,html[data-theme-style='carbon'] .host-badge .hb-env{border-radius:2px!important}",
    "html[data-style='win11'] .host-badge,html[data-theme-style='win11'] .host-badge{border-radius:5px!important}",
    "html[data-style='win11'] .host-badge .hb-env,html[data-theme-style='win11'] .host-badge .hb-env{border-radius:3px!important}",
    /* Placement polish on 404 & admin */
    ".ep-brand .host-badge{margin-left:6px;height:19px;padding:0 6px 0 5px;font-size:9.5px;text-transform:none;letter-spacing:0.01em}",
    ".title-row .host-badge{margin-left:3px}",
    ".page-admin .hd .host-badge{margin-left:8px;align-self:center}",
    ".page-admin .hd>div:first-child{width:auto!important;flex:0 1 auto!important;min-width:0!important}",
    ".app-header .host-badge-wrap{display:inline-flex;align-items:center;flex:0 0 auto!important;min-width:0}",
    /* In-page host-switch confirmation dialog */
    ".hb-switch-dialog{",
    "  width:min(400px,calc(100vw - 32px));margin:auto;padding:22px;",
    "  border-radius:16px;border:1px solid var(--glass-border,rgba(148,163,184,.28));",
    "  background:var(--s0,#0f172a);color:var(--tx,var(--text,#f8fafc));",
    "  box-shadow:0 24px 60px rgba(2,6,23,.45);font-family:var(--font-body,'Poppins',system-ui,sans-serif);",
    "  box-sizing:border-box;",
    "}",
    "html[data-theme='light'] .hb-switch-dialog{background:var(--s0,#ffffff);color:var(--tx,var(--text,#0f172a));border-color:rgba(15,23,42,.16);box-shadow:0 20px 50px rgba(15,23,42,.2)}",
    ".hb-switch-dialog::backdrop{background:rgba(2,6,23,.52);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}",
    "html[data-theme='light'] .hb-switch-dialog::backdrop{background:rgba(15,23,42,.28)}",
    ".hb-switch-route{display:inline-flex;align-items:center;gap:8px;margin-bottom:14px;flex-wrap:wrap}",
    ".hb-switch-chip{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 9px;border-radius:999px;font-size:11px;font-weight:700;border:1px solid rgba(148,163,184,.3)}",
    ".hb-switch-chip svg{width:11px;height:11px;fill:currentColor;display:block}",
    ".hb-switch-chip[data-p='amplify']{color:#d97706;background:rgba(255,153,0,.14);border-color:rgba(217,119,6,.4)}",
    "html:not([data-theme='light']) .hb-switch-chip[data-p='amplify']{color:#ffd18a;background:rgba(255,153,0,.18);border-color:rgba(255,153,0,.45)}",
    ".hb-switch-chip[data-p='vercel']{color:#0f172a;background:rgba(15,23,42,.08);border-color:rgba(15,23,42,.22)}",
    "html:not([data-theme='light']) .hb-switch-chip[data-p='vercel']{color:#f8fafc;background:rgba(255,255,255,.12);border-color:rgba(255,255,255,.28)}",
    ".hb-switch-arrow{font-size:13px;color:var(--tm,var(--dim,#94a3b8));font-weight:700}",
    ".hb-switch-title{margin:0 0 8px;font-size:17px;font-weight:800;line-height:1.25;color:inherit}",
    ".hb-switch-desc{margin:0 0 6px;font-size:13px;line-height:1.5;color:inherit;opacity:.88}",
    ".hb-switch-host{font-family:var(--font-data,ui-monospace,SFMono-Regular,Consolas,monospace);font-weight:700}",
    ".hb-switch-note{margin:0 0 18px;font-size:12px;line-height:1.45;color:var(--tm,var(--dim,#94a3b8))}",
    ".hb-switch-actions{display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap}",
    ".hb-switch-btn{min-height:36px;padding:0 14px;border-radius:999px;font-size:12.5px;font-weight:700;cursor:pointer;border:1px solid rgba(148,163,184,.32);background:transparent;color:inherit;font-family:inherit;transition:background .15s ease,border-color .15s ease,transform .15s ease}",
    ".hb-switch-btn:hover{background:rgba(148,163,184,.12)}",
    ".hb-switch-btn:focus-visible{outline:2px solid var(--primary,#0ea5e9);outline-offset:2px}",
    ".hb-switch-confirm[data-p='amplify']{background:#d97706;border-color:#d97706;color:#ffffff}",
    ".hb-switch-confirm[data-p='amplify']:hover{background:#b45309;border-color:#b45309}",
    ".hb-switch-confirm[data-p='vercel']{background:var(--primary,#0f172a);border-color:var(--primary,#0f172a);color:var(--on-primary,#ffffff)}",
    ".hb-switch-confirm[data-p='vercel']:hover{filter:brightness(1.08)}",
    "html[data-theme-style='carbon'] .hb-switch-dialog,html[data-theme-style='carbon'] .hb-switch-btn{border-radius:2px!important}",
    "html[data-theme-style='win11'] .hb-switch-dialog{border-radius:8px!important}",
    "html[data-theme-style='win11'] .hb-switch-btn{border-radius:4px!important}",
    /* Responsive mobile header sizing */
    "@media (max-width:768px){",
    "  html body .mobile-header .host-badge{height:19px;padding:0 6px 0 5px;gap:3.5px;font-size:9.5px;margin-left:2px;flex:0 0 auto!important}",
    "  html body .mobile-header .host-badge[data-host='amplify'] .hb-logo svg{width:10px;height:10px}",
    "  html body .mobile-header .host-badge[data-host='vercel'] .hb-logo svg{width:8.5px;height:8.5px}",
    "  html body .mobile-header .host-badge .hb-env{height:12px;padding:0 3.5px;font-size:7px}",
    "}",
    "@media (max-width:520px){",
    "  html body .mobile-header .host-badge .hb-prefix{display:none}",
    "  html body .mobile-header .host-badge{height:18px;padding:0 5px 0 4.5px;font-size:9px}",
    "}",
    "@media (max-width:390px){",
    "  html body .mobile-header .host-badge .hb-env{display:none}",
    "}"
  ].join("\n");

  function injectStyle() {
    if (document.getElementById("host-badge-style")) return;
    var st = document.createElement("style");
    st.id = "host-badge-style";
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  function platformSvg(kind) {
    return kind === "amplify"
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.2 19h10.2l-1.7-3H10l4.6-8-1.7-3L5.2 19zm9-14 7.6 14h-3.4L12.5 8l1.7-3z"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5L22.2 20.5H1.8L12 3.5z"/></svg>';
  }

  function openSwitchDialog(triggerEl) {
    var existing = document.getElementById("hbSwitchDialog");
    if (existing) existing.remove();
    var dlg = document.createElement("dialog");
    dlg.id = "hbSwitchDialog";
    dlg.className = "hb-switch-dialog";
    dlg.setAttribute("aria-labelledby", "hbSwitchTitle");
    dlg.setAttribute("aria-describedby", "hbSwitchDesc");
    dlg.innerHTML =
      '<div class="hb-switch-route" aria-hidden="true">' +
        '<span class="hb-switch-chip" data-p="' + platform + '">' + platformSvg(platform) + '<span>' + platformName + '</span></span>' +
        '<span class="hb-switch-arrow">→</span>' +
        '<span class="hb-switch-chip" data-p="' + targetPlatform + '">' + platformSvg(targetPlatform) + '<span>' + targetPlatformName + '</span></span>' +
      '</div>' +
      '<h2 class="hb-switch-title" id="hbSwitchTitle">Switch to ' + targetPlatformName + '?</h2>' +
      '<p class="hb-switch-desc" id="hbSwitchDesc">You will be redirected to <span class="hb-switch-host">' + targetHost + '</span> (' + envLabel + ').</p>' +
      '<p class="hb-switch-note">You may be asked to sign in again on ' + targetPlatformName + '.</p>' +
      '<div class="hb-switch-actions">' +
        '<button type="button" class="hb-switch-btn" data-hb-cancel>Cancel</button>' +
        '<button type="button" class="hb-switch-btn hb-switch-confirm" data-p="' + targetPlatform + '" data-hb-confirm>Switch to ' + targetPlatformName + '</button>' +
      '</div>';
    document.body.appendChild(dlg);
    var cancelBtn = dlg.querySelector("[data-hb-cancel]");
    var confirmBtn = dlg.querySelector("[data-hb-confirm]");
    function cleanup() {
      if (dlg.open) dlg.close();
      dlg.remove();
      if (triggerEl && triggerEl.focus) triggerEl.focus();
    }
    cancelBtn.addEventListener("click", cleanup);
    dlg.addEventListener("cancel", function (ev) {
      ev.preventDefault();
      cleanup();
    });
    dlg.addEventListener("click", function (ev) {
      if (ev.target === dlg) cleanup();
    });
    confirmBtn.addEventListener("click", function () {
      confirmBtn.disabled = true;
      confirmBtn.textContent = "Switching…";
      var nextUrl = "https://" + targetHost + location.pathname + location.search + location.hash;
      location.href = nextUrl;
    });
    if (typeof dlg.showModal === "function") dlg.showModal();
    else dlg.setAttribute("open", "");
    confirmBtn.focus();
  }

  function wireSwitch(el) {
    if (!isHub || el.getAttribute("data-hb-wired") === "1") return;
    el.setAttribute("data-hb-wired", "1");
    el.classList.add("hb-switchable");
    el.setAttribute("role", "button");
    el.setAttribute("tabindex", "0");
    el.setAttribute("aria-haspopup", "dialog");
    el.addEventListener("click", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      openSwitchDialog(el);
    });
    el.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        openSwitchDialog(el);
      }
    });
  }

  function populateBadge(el) {
    el.classList.add("host-badge");
    el.setAttribute("data-host", platform);
    el.setAttribute("data-host-badge", "1");
    el.setAttribute("title", fullTitle);
    el.setAttribute("aria-label", fullTitle);
    var logo = '<span class="hb-logo" aria-hidden="true">' + platformSvg(platform) + '</span>';
    var label = platform === "amplify"
      ? '<span class="hb-label"><span class="hb-prefix">AWS&nbsp;</span>Amplify</span>'
      : '<span class="hb-label">Vercel</span>';
    var env = isDev ? '<span class="hb-env">Dev</span>' : "";
    el.innerHTML = logo + label + env;
    el.hidden = false;
    el.removeAttribute("hidden");
    wireSwitch(el);
  }

  function mount() {
    injectStyle();
    // 1. Existing placeholder (index.html)
    var existing = document.getElementById("hostBadge") || document.querySelector("[data-host-badge='1']");
    if (existing) {
      if (existing.getAttribute("data-host") !== platform || !existing.querySelector(".hb-label")) {
        populateBadge(existing);
      }
      return true;
    }

    // 2. Error page (404.html)
    var epBrand = document.querySelector(".ep-brand");
    if (epBrand) {
      var epBadge = document.createElement("span");
      populateBadge(epBadge);
      epBrand.appendChild(epBadge);
      return true;
    }

    // 3. Every dashboard page header (.app-header .mobile-header-identity)
    var header = document.querySelector(".app-header");
    if (!header) return false;

    var identity = header.querySelector(".mobile-header-identity") || header;
    var badge = document.createElement("span");
    populateBadge(badge);

    // admin.html sets `.page-admin .mobile-header-identity { display: contents }`,
    // so place the badge inside `.hd` beside the title wrapper.
    if (document.body && document.body.classList.contains("page-admin")) {
      var hd = header.querySelector(".hd");
      if (hd) {
        hd.style.display = "flex";
        hd.style.alignItems = "center";
        hd.style.gap = "8px";
        hd.style.flexWrap = "nowrap";
        var inner = hd.firstElementChild;
        if (inner) {
          inner.style.minWidth = "0";
          inner.style.width = "auto";
          inner.style.flex = "0 1 auto";
          if (inner.nextSibling) hd.insertBefore(badge, inner.nextSibling);
          else hd.appendChild(badge);
        } else {
          hd.appendChild(badge);
        }
        return true;
      }
    }

    // On standard headers (including React-rendered Order Status Report & Rake Planner),
    // append directly inside .mobile-header-identity so React-owned heading nodes are never moved.
    identity.appendChild(badge);
    return true;
  }

  function start() {
    if (mount()) return;
    if (!window.MutationObserver || !document.documentElement) return;
    var obs = new window.MutationObserver(function () {
      if (mount()) obs.disconnect();
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    // Safety stop for pages without an app header (e.g. embedded SMS child frames)
    setTimeout(function () {
      try { obs.disconnect(); } catch (e) {}
    }, 15000);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
