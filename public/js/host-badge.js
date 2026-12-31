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
  var fullTitle = (platform === "amplify" ? "Hosted on AWS Amplify" : "Hosted on Vercel") + " · " + envLabel;

  var CSS = [
    ".host-badge{",
    "  display:inline-flex!important;align-items:center!important;justify-content:center!important;",
    "  flex:0 0 auto!important;gap:6px;height:26px;padding:0 10px 0 8px;",
    "  border-radius:999px;font-family:var(--font-body,'Segoe UI Variable Text','Segoe UI',system-ui,sans-serif);",
    "  font-size:11.5px;font-weight:800;line-height:1;letter-spacing:0.015em;",
    "  white-space:nowrap!important;text-decoration:none;cursor:default;user-select:none;",
    "  vertical-align:middle;box-sizing:border-box;margin-left:4px;",
    "  transition:transform .18s ease,box-shadow .18s ease,border-color .18s ease,filter .18s ease;",
    "}",
    ".host-badge[hidden]{display:none!important}",
    ".host-badge .hb-logo{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto}",
    ".host-badge .hb-logo svg{display:block;fill:currentColor}",
    ".host-badge[data-host='amplify'] .hb-logo svg{width:15px;height:15px}",
    ".host-badge[data-host='vercel'] .hb-logo svg{width:12px;height:12px}",
    ".host-badge .hb-label{display:inline-flex;align-items:baseline;line-height:1;color:inherit}",
    ".host-badge .hb-env{",
    "  display:inline-flex;align-items:center;height:15px;padding:0 5px;margin-left:2px;",
    "  border-radius:999px;font-size:9px;font-weight:800;letter-spacing:0.06em;",
    "  text-transform:uppercase;line-height:1;",
    "}",
    /* AWS Amplify — dark mode (default) */
    ".host-badge[data-host='amplify']{",
    "  color:#ffd18a;",
    "  background:linear-gradient(135deg,rgba(255,153,0,.22),rgba(255,153,0,.09));",
    "  border:1px solid rgba(255,153,0,.55);",
    "  box-shadow:0 0 0 1px rgba(255,153,0,.08) inset,0 2px 12px rgba(255,153,0,.18);",
    "}",
    ".host-badge[data-host='amplify'] .hb-logo{color:#ff9900}",
    ".host-badge[data-host='amplify'] .hb-env{background:rgba(255,153,0,.26);color:#ffe4b5;border:1px solid rgba(255,153,0,.45)}",
    ".host-badge[data-host='amplify']:hover{transform:translateY(-1px);border-color:rgba(255,179,64,.88);box-shadow:0 0 0 1px rgba(255,153,0,.14) inset,0 4px 16px rgba(255,153,0,.30)}",
    /* AWS Amplify — light mode */
    "html[data-theme='light'] .host-badge[data-host='amplify']{",
    "  color:#92400e;",
    "  background:linear-gradient(135deg,rgba(255,153,0,.20),rgba(245,158,11,.08));",
    "  border:1px solid rgba(217,119,6,.55);",
    "  box-shadow:0 1px 6px rgba(217,119,6,.16);",
    "}",
    "html[data-theme='light'] .host-badge[data-host='amplify'] .hb-logo{color:#d97706}",
    "html[data-theme='light'] .host-badge[data-host='amplify'] .hb-env{background:rgba(217,119,6,.16);color:#92400e;border:1px solid rgba(217,119,6,.38)}",
    /* Vercel — dark mode (default) */
    ".host-badge[data-host='vercel']{",
    "  color:#f8fafc;",
    "  background:linear-gradient(135deg,rgba(255,255,255,.17),rgba(255,255,255,.07));",
    "  border:1px solid rgba(255,255,255,.38);",
    "  box-shadow:0 0 0 1px rgba(255,255,255,.08) inset,0 2px 12px rgba(0,0,0,.24);",
    "}",
    ".host-badge[data-host='vercel'] .hb-logo{color:#ffffff}",
    ".host-badge[data-host='vercel'] .hb-env{background:rgba(255,255,255,.16);color:#ffffff;border:1px solid rgba(255,255,255,.32)}",
    ".host-badge[data-host='vercel']:hover{transform:translateY(-1px);border-color:rgba(255,255,255,.68);box-shadow:0 0 0 1px rgba(255,255,255,.14) inset,0 4px 16px rgba(255,255,255,.14)}",
    /* Vercel — light mode */
    "html[data-theme='light'] .host-badge[data-host='vercel']{",
    "  color:#0f172a;",
    "  background:linear-gradient(135deg,rgba(15,23,42,.11),rgba(15,23,42,.04));",
    "  border:1px solid rgba(15,23,42,.34);",
    "  box-shadow:0 1px 6px rgba(15,23,42,.10);",
    "}",
    "html[data-theme='light'] .host-badge[data-host='vercel'] .hb-logo{color:#000000}",
    "html[data-theme='light'] .host-badge[data-host='vercel'] .hb-env{background:rgba(15,23,42,.10);color:#0f172a;border:1px solid rgba(15,23,42,.26)}",
    /* Style overrides: Carbon (sharp) & Win11 Fluent (soft square) */
    "html[data-style='carbon'] .host-badge,html[data-theme-style='carbon'] .host-badge,html[data-style='carbon'] .host-badge .hb-env,html[data-theme-style='carbon'] .host-badge .hb-env{border-radius:2px!important}",
    "html[data-style='win11'] .host-badge,html[data-theme-style='win11'] .host-badge{border-radius:6px!important}",
    "html[data-style='win11'] .host-badge .hb-env,html[data-theme-style='win11'] .host-badge .hb-env{border-radius:4px!important}",
    /* Placement polish on 404 & admin */
    ".ep-brand .host-badge{margin-left:6px;height:22px;padding:0 8px 0 6px;font-size:10.5px;text-transform:none;letter-spacing:0.01em}",
    ".title-row .host-badge{margin-left:2px}",
    ".page-admin .hd .host-badge{margin-left:10px;align-self:center}",
    ".page-admin .hd>div:first-child{width:auto!important;flex:0 1 auto!important;min-width:0!important}",
    ".app-header .host-badge-wrap{display:inline-flex;align-items:center;flex:0 0 auto!important;min-width:0}",
    /* Responsive mobile header sizing */
    "@media (max-width:768px){",
    "  html body .mobile-header .host-badge{height:22px;padding:0 7px 0 6px;gap:4px;font-size:10.5px;margin-left:2px;flex:0 0 auto!important}",
    "  html body .mobile-header .host-badge[data-host='amplify'] .hb-logo svg{width:13px;height:13px}",
    "  html body .mobile-header .host-badge[data-host='vercel'] .hb-logo svg{width:10.5px;height:10.5px}",
    "  html body .mobile-header .host-badge .hb-env{height:13px;padding:0 4px;font-size:8px}",
    "}",
    "@media (max-width:520px){",
    "  html body .mobile-header .host-badge .hb-prefix{display:none}",
    "  html body .mobile-header .host-badge{height:21px;padding:0 6px 0 5px;font-size:10px}",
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

  function populateBadge(el) {
    el.classList.add("host-badge");
    el.setAttribute("data-host", platform);
    el.setAttribute("data-host-badge", "1");
    el.setAttribute("title", fullTitle);
    el.setAttribute("aria-label", fullTitle);
    var logo = platform === "amplify"
      ? '<span class="hb-logo" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5.2 19h10.2l-1.7-3H10l4.6-8-1.7-3L5.2 19zm9-14 7.6 14h-3.4L12.5 8l1.7-3z"/></svg></span>'
      : '<span class="hb-logo" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3.5L22.2 20.5H1.8L12 3.5z"/></svg></span>';
    var label = platform === "amplify"
      ? '<span class="hb-label"><span class="hb-prefix">AWS&nbsp;</span>Amplify</span>'
      : '<span class="hb-label">Vercel</span>';
    var env = isDev ? '<span class="hb-env">Dev</span>' : "";
    el.innerHTML = logo + label + env;
    el.hidden = false;
    el.removeAttribute("hidden");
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
