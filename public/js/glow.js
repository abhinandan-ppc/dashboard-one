/**
 * glow.js — High-precision edge-detecting border & surface glow + interactive ripple
 * Built with zero layout side effects, no ::before/::after conflicts, no CSS position overrides.
 * Features corner radius synchronization and specialized row smoothing for tables.
 */
(function() {
  'use strict';

  var SELECTORS = [
    '.app-header',
    '.auto-btp .panel',
    '.auto-btp .machine-card',
    '.top-bar',
    '.top-wrapper > div',
    '.kpi',
    '.stat',
    '.kpi-card',
    '.stat-card',
    '.kcard',
    '.card',
    '.glass-card',
    '.m3-surface',
    '.card-lift',
    'button:not(.sw):not(.knob)',
    '.m3-button',
    '.btn',
    '.action-btn',
    '.tbtn',
    '.panel'
  ].join(', ');

  /* ── Card cursor tilt selectors (KPI cards + index dashboard cards only) ── */
  var TILT_SELECTORS = [
    '.kpi', '.stat', '.kpi-card', '.stat-card', '.kcard',
    '.card-lift',
    'a.card'
  ].join(', ');

  /* ── Elements that must never tilt (page header bars / shells) ──
     A header can carry a card class (e.g. .app-header.glass-card on
     Plate-Tracker.html) and can contain tiltable children (PM-Yard's
     KPI pills), so exclude the whole header subtree rather than
     relying on class names alone. */
  var TILT_EXCLUDE_SELECTORS = [
    '.app-header', '.app-header-shell', '.top-bar', '.top-wrapper',
    '.header-fixed', '.header-enter'
  ].join(', ');

  function isInExcludedTilt(el) {
    if (!el.matches) return false;
    if (el.matches(TILT_EXCLUDE_SELECTORS)) return true;
    // Any descendant of a header container is excluded too.
    return !!el.closest(TILT_EXCLUDE_SELECTORS);
  }

  var activeElements = [];
  var motionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  function prefersReducedMotion() { return !!(motionQuery && motionQuery.matches); }

  /* ── Tilt state ── */
  var tiltElements = [];
  var tiltTicking = false;
  var tiltMouseX = 0;
  var tiltMouseY = 0;
  var TILT_MAX = 6; // degrees

  function clearPointerEffects() {
    activeElements.forEach(function(el) {
      el.style.setProperty('--glow-edge-opacity', '0');
      el.style.setProperty('--glow-sheen-opacity', '0');
    });
    tiltElements.forEach(function(el) {
      el.style.setProperty('--tilt-x', '0deg');
      el.style.setProperty('--tilt-y', '0deg');
    });
  }

  function clearMotionEffects() {
    clearPointerEffects();
    Array.prototype.slice.call(document.querySelectorAll('.glow-ripple')).forEach(function(el) {
      el.remove();
    });
  }
  window.addEventListener('blur', clearPointerEffects);
  document.addEventListener('pointerleave', clearPointerEffects);
  window.addEventListener('scroll', clearPointerEffects, { passive: true, capture: true });

  if (motionQuery) {
    var onMotionPreferenceChange = function(e) {
      if (e.matches) clearMotionEffects();
    };
    if (motionQuery.addEventListener) motionQuery.addEventListener('change', onMotionPreferenceChange);
    else if (motionQuery.addListener) motionQuery.addListener(onMotionPreferenceChange);
  }
  window.addEventListener('pointerup', function(e) {
    if (e.pointerType === 'touch') clearPointerEffects();
  }, { passive: true });
  window.addEventListener('pointercancel', function(e) {
    if (e.pointerType === 'touch') clearPointerEffects();
  }, { passive: true });

  function updateActiveList() {
    activeElements = Array.prototype.slice.call(document.querySelectorAll('.has-glow-fx'));
  }

  function initGlow(el) {
    // Keep the header's perimeter feedback; its controls share that surface.
    if (el.closest('.app-header') && !el.matches('.app-header')) return;
    // Never inject stray border/edge glow overlays onto AI chat controls or popovers.
    if (el.closest('#aiChatDrawer, #aiHistMenu, #aiModelMenu, #aiLightbox')) return;
    if (el.dataset.glowReady) return;
    el.dataset.glowReady = 'true';

    // Ensure element has stacking context if static
    var comp = window.getComputedStyle(el);
    if (comp.position === 'static') {
      el.style.position = 'relative';
    }

    // Sync border-radius so edge overlays never look blocky/square on rounded cards
    var br = comp.borderRadius;
    if (br && br !== '0px') {
      el.style.setProperty('--glow-radius', br);
    } else if (el.tagName.toLowerCase() === 'tr') {
      el.style.setProperty('--glow-radius', '6px');
    }

    el.classList.add('has-glow-fx');

    // Create isolated overlay elements
    var edge = document.createElement('span');
    edge.className = 'glow-edge';
    edge.setAttribute('aria-hidden', 'true');

    var sheen = document.createElement('span');
    sheen.className = 'glow-sheen';
    sheen.setAttribute('aria-hidden', 'true');

    el.appendChild(sheen);
    el.appendChild(edge);

    // Ripple click interaction
    el.addEventListener('pointerdown', function(e) {
      if (prefersReducedMotion() || e.pointerType === 'touch' || e.target.closest('.has-glow-fx') !== el) return;
      // Don't intercept clicks on inputs, toggles or select boxes
      var targetTag = e.target.tagName ? e.target.tagName.toLowerCase() : '';
      if (targetTag === 'input' || targetTag === 'select' || targetTag === 'textarea') return;

      var rect = el.getBoundingClientRect();
      var x = e.clientX - rect.left;
      var y = e.clientY - rect.top;
      var size = Math.max(rect.width, rect.height) * 1.6;

      var ripple = document.createElement('span');
      ripple.className = 'glow-ripple';
      ripple.style.width = size + 'px';
      ripple.style.height = size + 'px';
      ripple.style.left = x + 'px';
      ripple.style.top = y + 'px';

      el.appendChild(ripple);
      ripple.addEventListener('animationend', function() {
        ripple.remove();
      });
    });
  }

  function initTilt(el) {
    if (el.dataset.tiltReady) return;
    if (el.hasAttribute('data-card-tilt')) return;

    // Never tilt page header bars / shells (or anything inside them),
    // even if they carry a card class
    if (isInExcludedTilt(el)) return;

    el.dataset.tiltReady = 'true';
    tiltElements.push(el);
  }

  function updateTilt() {
    if (tiltTicking) return;
    tiltTicking = true;

    window.requestAnimationFrame(function() {
      var mx = tiltMouseX;
      var my = tiltMouseY;
      var len = tiltElements.length;
      var next = new Array(len);

      // Read pass first, write pass second: interleaving them forced a layout per element.
      for (var i = 0; i < len; i++) {
        var rect = tiltElements[i].getBoundingClientRect();
        if (mx >= rect.left && mx <= rect.right && my >= rect.top && my <= rect.bottom) {
          var cx = rect.width / 2, cy = rect.height / 2;
          var rotateX = Math.max(-TILT_MAX, Math.min(TILT_MAX, ((cy - (my - rect.top)) / cy) * TILT_MAX));
          var rotateY = Math.max(-TILT_MAX, Math.min(TILT_MAX, (((mx - rect.left) - cx) / cx) * TILT_MAX));
          next[i] = rotateX.toFixed(2) + 'deg|' + rotateY.toFixed(2) + 'deg';
        } else {
          next[i] = '0deg|0deg';
        }
      }
      for (var j = 0; j < len; j++) {
        var el = tiltElements[j];
        if (el._tiltKey === next[j]) continue; // unchanged: no style write, no invalidation
        el._tiltKey = next[j];
        var parts = next[j].split('|');
        el.style.setProperty('--tilt-x', parts[0]);
        el.style.setProperty('--tilt-y', parts[1]);
      }
      tiltTicking = false;
    });
  }

  // Pointer effects are pointless (and costly) while dragging or while over a Leaflet map.
  function skipPointerFx(e) {
    return e.buttons > 0 || !!(e.target && e.target.closest && e.target.closest('.leaflet-container'));
  }

  // Global mouse tracker with edge detection and proximity falloff
  var ticking = false;
  window.addEventListener('pointermove', function(e) {
    if (prefersReducedMotion() || e.pointerType === 'touch') { clearPointerEffects(); return; }
    if (skipPointerFx(e)) return;
    if (ticking) return;
    ticking = true;

    window.requestAnimationFrame(function() {
      var mouseX = e.clientX;
      var mouseY = e.clientY;
      var len = activeElements.length;
      var rects = new Array(len);
      for (var r = 0; r < len; r++) rects[r] = activeElements[r].getBoundingClientRect(); // all reads before any write

      for (var i = 0; i < len; i++) {
        var el = activeElements[i];
        var rect = rects[i];

        // Edge detection threshold (pixels from perimeter)
        var prox = 45;
        if (
          mouseX >= rect.left - prox &&
          mouseX <= rect.right + prox &&
          mouseY >= rect.top - prox &&
          mouseY <= rect.bottom + prox
        ) {
          var relX = mouseX - rect.left;
          var relY = mouseY - rect.top;
          el.style.setProperty('--glow-x', relX + 'px');
          el.style.setProperty('--glow-y', relY + 'px');

          var isInside = (
            mouseX >= rect.left &&
            mouseX <= rect.right &&
            mouseY >= rect.top &&
            mouseY <= rect.bottom
          );

          if (isInside) {
            el.style.setProperty('--glow-edge-opacity', '1');
            el.style.setProperty('--glow-sheen-opacity', '1');
          } else {
            // Distance-based edge falloff: illuminates nearest boundary
            var dx = Math.max(rect.left - mouseX, 0, mouseX - rect.right);
            var dy = Math.max(rect.top - mouseY, 0, mouseY - rect.bottom);
            var dist = Math.sqrt(dx * dx + dy * dy);
            var edgeAlpha = Math.max(0, 1 - (dist / prox));
            el.style.setProperty('--glow-edge-opacity', (edgeAlpha * 0.75).toFixed(2));
            el.style.setProperty('--glow-sheen-opacity', '0');
          }
        } else {
          // If not near the element, turn off glow
          if (el.style.getPropertyValue('--glow-edge-opacity') !== '0') {
            el.style.setProperty('--glow-edge-opacity', '0');
            el.style.setProperty('--glow-sheen-opacity', '0');
          }
        }
      }
      ticking = false;
    });
  }, { passive: true });

  // Separate pointermove listener for tilt (shares the same event, lighter weight)
  window.addEventListener('pointermove', function(e) {
    if (prefersReducedMotion() || e.pointerType === 'touch' || skipPointerFx(e)) return;
    tiltMouseX = e.clientX;
    tiltMouseY = e.clientY;
    updateTilt();
  }, { passive: true });

  function scan(root) {
    if (root && root.matches && root.matches(SELECTORS)) initGlow(root);
    var targets = (root || document).querySelectorAll(SELECTORS);
    for (var i = 0; i < targets.length; i++) {
      initGlow(targets[i]);
    }
    updateActiveList();

    var tiltTargets = (root || document).querySelectorAll(TILT_SELECTORS);
    for (var i = 0; i < tiltTargets.length; i++) {
      initTilt(tiltTargets[i]);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() { scan(); });
  } else {
    scan();
  }

  if (window.MutationObserver) {
    var pending = [], scheduled = false;
    var observer = new MutationObserver(function(mutations) {
      for (var i = 0; i < mutations.length; i++) {
        var added = mutations[i].addedNodes;
        for (var k = 0; k < added.length; k++) {
          var node = added[k];
          if (node.nodeType !== 1 || node.matches('.glow-edge,.glow-sheen,.glow-ripple')) continue;
          // Map tiles / markers churn on every pan; they never need glow or tilt.
          if (node.closest && node.closest('.leaflet-container')) continue;
          pending.push(node);
        }
      }
      if (!pending.length || scheduled) return;
      scheduled = true;
      window.requestAnimationFrame(function() {
        scheduled = false;
        var batch = pending; pending = [];
        batch.forEach(function(node) { if (node.isConnected) scan(node); });
      });
    });
    observer.observe(document.body || document.documentElement, { childList: true, subtree: true });
  }
})();

/* ── Shared Page Overview Modal (triggered by clicking header logo or title) ── */
(function() {
  'use strict';
  var PAGES = {
    'page-hub': {
      title: 'Production Hub',
      sub: 'Angul Plate Mill · Jindal Steel & Power',
      summary: 'Central launchpad for every Angul Plate Mill planning, yard, and dispatch tool. Shows live Google Sheet sync status, role-based tool access, and shared theme controls.',
      footer: 'Theme, accent, and sync preferences propagate across all dashboards',
      sections: [
        { icon: '🧭', title: 'Tool Launcher', desc: 'Open any authorized planning, tracking, or dispatch dashboard in a single click or embedded frame.' },
        { icon: '🔄', title: 'Live Sheet Sync', desc: 'Check last-updated timestamps for Casting, Rolling, Finishing, and EBTP data sources.' },
        { icon: '🎨', title: 'Theme & Accent', desc: 'Switch between light/dark modes, surface styles, and accent colors across the entire suite.' },
        { icon: '👤', title: 'Account & Access', desc: 'View signed-in identity, role permissions, and quick sign-out from the user menu.' }
      ]
    },
    'page-admin': {
      title: 'Access Control & Admin',
      sub: 'Angul Plate Mill · Jindal Steel & Power',
      summary: 'Manage dashboard user approvals, per-page ACL permissions, and bulk invitations from Excel or your Google Workspace directory.',
      footer: 'Changes take effect immediately on the user registry',
      sections: [
        { icon: '✅', title: 'User Approvals', desc: 'Approve, block, or remove pending and active users with instant status filtering.' },
        { icon: '🔐', title: 'Page Permissions', desc: 'Grant or revoke access to individual dashboards and admin tools per user.' },
        { icon: '📊', title: 'Bulk Excel Invite', desc: 'Upload an .xlsx list of Name and Email columns to pre-approve and invite teams at once.' },
        { icon: '✉️', title: 'Manual Add & Directory', desc: 'Add users directly with Workspace directory autocomplete before their first sign-in.' }
      ]
    },
    'page-auto-btp': {
      title: 'Auto-BTP',
      sub: 'Angul Plate Mill · Jindal Steel & Power',
      summary: 'Automated Build-to-Plan execution console. Run BTP jobs on your connected relay host, monitor live logs, schedule recurring runs, and download generated outputs.',
      footer: 'Runs via local/remote relay agent · Outputs are saved per execution',
      sections: [
        { icon: '⚙️', title: 'Run Configuration', desc: 'Select target year, relay host, and execution parameters before triggering a BTP run.' },
        { icon: '📜', title: 'Live Console Logs', desc: 'Stream real-time step progress, warnings, and completion status during execution.' },
        { icon: '🗓️', title: 'Scheduled Runs', desc: 'Configure automated cron schedules and manage recurring BTP tasks.' },
        { icon: '📥', title: 'Output Downloads', desc: 'Access and download generated BTP Excel workbooks directly from the outputs panel.' }
      ]
    },
    'page-grade': {
      title: 'Grade Clubbing Matrix',
      sub: 'Angul Plate Mill · Jindal Steel & Power',
      summary: 'Interactive compatibility matrix for clubbing steel grades across casting and rolling schedules to minimize grade changeovers and maximize heat utilization.',
      footer: 'Search or filter any grade pair to inspect clubbing rules',
      sections: [
        { icon: '🧪', title: 'Compatibility Matrix', desc: 'Cross-reference primary and secondary grades to verify allowed clubbing combinations.' },
        { icon: '🔍', title: 'Instant Grade Search', desc: 'Filter rows and columns by grade code or specification to isolate valid pairs quickly.' },
        { icon: '📋', title: 'Rule Indicators', desc: 'Color-coded cells highlight direct matches, conditional clubbing, and restricted transitions.' }
      ]
    },
    'page-order': {
      title: 'Order Status Report',
      sub: 'Angul Plate Mill · Jindal Steel & Power',
      summary: 'Live EBTP order-fulfillment tracker showing FG, WIP, BTR, slab stock, and balance-to-PGI metrics across customers, regions, and delivery destinations.',
      footer: 'Data refreshes from live EBTP · Export filtered views to Excel',
      sections: [
        { icon: '📊', title: 'Stock & Readiness KPIs', desc: 'Monitor total balance MT, FG/WIP coverage, and order readiness at a glance.' },
        { icon: '🗺️', title: 'Delivery Map', desc: 'Visualize customer destinations and regional order concentration on an interactive map.' },
        { icon: '🔎', title: 'Multi-Column Filters', desc: 'Filter by customer, region, grade, thickness, or supply condition in real time.' },
        { icon: '📤', title: 'Excel Export', desc: 'Download the current filtered order table as a formatted spreadsheet.' }
      ]
    },
    'page-pm': {
      title: 'PM Yard',
      sub: 'Angul Plate Mill · Jindal Steel & Power',
      summary: 'Interactive Plate Mill yard map and inventory analyzer. Inspect bays, piles, and individual plates, and run stock-age or order-coverage breakdowns.',
      footer: 'Click any yard bay or pile to inspect plate-level details',
      sections: [
        { icon: '🏭', title: 'Yard Map & Bays', desc: 'Explore physical yard layout with color-coded bay utilization and pile density.' },
        { icon: '🔬', title: 'Plate Inspector', desc: 'Drill into any pile to view plate dimensions, grade, heat, order tag, and age.' },
        { icon: '📈', title: 'Analysis Views', desc: 'Switch between stock summaries, aging buckets, and customer/order breakdowns.' },
        { icon: '🎯', title: 'Search & Filters', desc: 'Locate specific plates, heats, or sales orders across the entire yard.' }
      ]
    },
    'page-plate': {
      title: 'Plate Tagging Tool',
      sub: 'Angul Plate Mill · Jindal Steel & Power',
      summary: 'Match physical FG and WIP plates to open sales orders using dimension, grade, and tolerance rules, and export ready-to-tag allocation plans.',
      footer: 'Runs locally in the browser on uploaded or live stock files',
      sections: [
        { icon: '🏷️', title: 'Order-to-Plate Matching', desc: 'Automatically pair available plates against open SO line items by grade and dimensions.' },
        { icon: '📦', title: 'ZSTK & WIP Stock', desc: 'Inspect unallocated stock pools and prioritize older or exact-fit plates.' },
        { icon: '⚖️', title: 'Cross-Order Tagging', desc: 'Review candidate swaps and multi-order allocations before finalizing tags.' },
        { icon: '📤', title: 'Plan Export', desc: 'Export matched plate-to-SO assignments for mill and yard execution.' }
      ]
    },
    'page-trace': {
      title: 'Plate Tracker',
      sub: 'Angul Plate Mill · Jindal Steel & Power',
      summary: 'End-to-end lineage tracker from SMS heat and slab casting through rolling, finishing, and FG/WIP stock for any plate, slab, heat, or sales order.',
      footer: 'Search by Plate ID, Slab ID, Heat No., or SO to trace full history',
      sections: [
        { icon: '🔗', title: 'Lineage Flowchart', desc: 'Visualize parent-child relationships across heats, slabs, mother plates, and cut plates.' },
        { icon: '🌲', title: 'Process Stage Spine', desc: 'Track progress through Casting, Rolling, Finishing, and Dispatch readiness.' },
        { icon: '🔍', title: 'Cross-Filter KPIs', desc: 'Filter tracked orders by stock type, release status, and payment readiness.' },
        { icon: '📁', title: 'Workbooks & Database', desc: 'Load local Excel workbooks or query the live production database directly.' }
      ]
    },
    'page-sms-shell': {
      title: 'SMS Heat Planner',
      sub: 'Angul Plate Mill · Jindal Steel & Power',
      summary: 'Steel Melting Shop heat planning shell combining Daily and Monthly views to balance caster heats against Plate Mill slab requirements.',
      footer: 'Switch between Daily and Monthly planners using the header toggle',
      sections: [
        { icon: '📅', title: 'Daily Heat Planner', desc: 'Plan day-by-day caster sequences, grade transitions, and slab allocations.' },
        { icon: '🗓️', title: 'Monthly Heat Planner', desc: 'Review month-level heat targets, grade mix, and slab stock balance.' },
        { icon: '⚖️', title: 'Slab Balance Tracking', desc: 'Spot surplus or deficit grades early to align SMS casting with mill demand.' }
      ]
    },
    'page-tolerance': {
      title: 'Thickness Tolerance',
      sub: 'Angul Plate Mill · Jindal Steel & Power',
      summary: 'Engineering calculator for plate thickness, width, and length tolerances across EN 10029, ASTM A6/A20, and IS standards.',
      footer: 'Copy or export calculated tolerance tables directly to your clipboard',
      sections: [
        { icon: '📐', title: 'Standard Presets', desc: 'Select EN, ASTM, or IS tolerance classes (Class A/B/C/D) with automatic nominal lookups.' },
        { icon: '🧮', title: 'Custom Dimensions', desc: 'Enter thickness, width, and length to compute exact min/max permissible limits.' },
        { icon: '📋', title: 'Quick Copy & Export', desc: 'Copy formatted tolerance rows or full specification tables in one click.' }
      ]
    },
    'page-truck': {
      title: 'Truck Dashboard',
      sub: 'Angul Plate Mill · Jindal Steel & Power',
      summary: 'Monitor outbound road dispatch readiness, truck loading queues, and SO/item stock availability across loading bays.',
      footer: 'Tracks road-mode orders and bay dispatch readiness',
      sections: [
        { icon: '🚛', title: 'Dispatch Queue', desc: 'Track trucks and road orders awaiting loading or gate-out clearance.' },
        { icon: '📦', title: 'SO & Item Readiness', desc: 'Verify FG stock availability and balance-to-PGI per sales order line.' },
        { icon: '🔍', title: 'Search & Bay Filters', desc: 'Filter dispatches by customer, destination, or loading status.' }
      ]
    },
    'page-vdo': {
      title: 'VDO Generator',
      sub: 'Angul Plate Mill · Jindal Steel & Power',
      summary: 'Generate Vehicle Dispatch Orders (VDO) from live EBTP or uploaded order data with multi-column filtering, summary metrics, and print-ready output.',
      footer: 'Upload an EBTP workbook or use live synced data to build VDOs',
      sections: [
        { icon: '📄', title: 'EBTP Data Loader', desc: 'Fetch live EBTP orders or upload a local workbook to populate dispatch candidates.' },
        { icon: '🎛️', title: 'Column Filters', desc: 'Filter by customer, city, thickness, width, or stock status using header popovers.' },
        { icon: '📊', title: 'Summary Cards', desc: 'Track selected tonnage, plate counts, and dispatch totals in real time.' },
        { icon: '🖨️', title: 'VDO Output & Export', desc: 'Generate formatted VDO sheets ready for printing or Excel download.' }
      ]
    }
  };

  function resolvePageInfo() {
    var cls = document.body && document.body.classList;
    if (!cls || cls.contains('page-rake') || cls.contains('page-sms-child')) return null;
    for (var key in PAGES) {
      if (cls.contains(key)) return PAGES[key];
    }
    return null;
  }

  function resolveLogoSrc() {
    var img = document.querySelector('.app-header .jspl-logo, .app-header .top-brand img, .app-header img');
    return (img && img.getAttribute('src')) || 'public/assets/jspl-logo.png';
  }

  function openOverview(info) {
    if (document.getElementById('sharedPageOverviewBackdrop')) return;
    var backdrop = document.createElement('div');
    backdrop.id = 'sharedPageOverviewBackdrop';
    backdrop.className = 'page-overview-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', info.title + ' overview');

    var modal = document.createElement('div');
    modal.className = 'page-overview-modal';

    var itemsHtml = info.sections.map(function(s) {
      return '<div class="page-overview-item">' +
        '<span class="page-overview-icon" aria-hidden="true">' + s.icon + '</span>' +
        '<div style="min-width:0">' +
          '<div class="page-overview-item-title">' + s.title + '</div>' +
          '<div class="page-overview-item-desc">' + s.desc + '</div>' +
        '</div>' +
      '</div>';
    }).join('');

    modal.innerHTML =
      '<div class="page-overview-head">' +
        '<img class="page-overview-logo" src="' + resolveLogoSrc() + '" alt="Jindal Steel">' +
        '<div class="page-overview-title-wrap">' +
          '<div class="page-overview-title">' + info.title + '</div>' +
          '<div class="page-overview-sub">' + info.sub + '</div>' +
        '</div>' +
        '<button type="button" class="page-overview-close" aria-label="Close overview">✕</button>' +
      '</div>' +
      '<div class="page-overview-body">' +
        '<div class="page-overview-summary">' +
          '<div class="page-overview-summary-label">What this tool does</div>' +
          '<div class="page-overview-summary-text">' + info.summary + '</div>' +
        '</div>' +
        '<div class="page-overview-section-label">Tabs &amp; Features</div>' +
        '<div class="page-overview-list">' + itemsHtml + '</div>' +
        '<div class="page-overview-footer">' + info.footer + '</div>' +
      '</div>';

    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);

    function close() {
      document.removeEventListener('keydown', onKey);
      if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    }
    function onKey(e) {
      if (e.key === 'Escape') close();
    }
    document.addEventListener('keydown', onKey);
    backdrop.addEventListener('click', function(e) {
      if (e.target === backdrop) close();
    });
    var closeBtn = modal.querySelector('.page-overview-close');
    if (closeBtn) {
      closeBtn.addEventListener('click', close);
      closeBtn.focus();
    }
  }

  function initOverviewTriggers() {
    var info = resolvePageInfo();
    if (!info) return;

    function markTriggers() {
      var nodes = document.querySelectorAll('.app-header .mobile-header-identity');
      for (var i = 0; i < nodes.length; i++) {
        nodes[i].setAttribute('data-overview-trigger', 'true');
        if (!nodes[i].getAttribute('title')) {
          nodes[i].setAttribute('title', 'About ' + info.title);
        }
      }
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', markTriggers);
    } else {
      markTriggers();
    }

    document.addEventListener('click', function(e) {
      var target = e.target && e.target.closest ? e.target.closest('.app-header .mobile-header-identity') : null;
      if (!target) return;
      if (e.target.closest('button, a, input, select')) return;
      openOverview(info);
    });
  }

  initOverviewTriggers();
})();
