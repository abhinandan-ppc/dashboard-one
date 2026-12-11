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
