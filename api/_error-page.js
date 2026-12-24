// Shared Edge-compatible branded HTML generator for Dashboard One error,
// access-denied, and redirect-handoff pages. Loads the user's saved theme
// (Modern Glass / Classic / Neomorph / Windows 11 + Light/Dark) when assets
// are reachable, and falls back gracefully to crisp inline styles if not.

export function escHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

function safeHref(href, fallback = '/') {
  if (typeof href !== 'string' || !href) return fallback;
  if (href.startsWith('/') && !href.startsWith('//')) return href;
  try {
    const parsed = new URL(href);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
  } catch { /* ignore invalid URL */ }
  return fallback;
}

const ICONS = {
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  shield: '<path d="M12 3l7 3v5c0 4.6-2.9 8.7-7 10-4.1-1.3-7-5.4-7-10V6l7-3z"/><path d="m9 12 2 2 4-4"/>',
  alert: '<path d="M12 3 2.5 19.5a1 1 0 0 0 .87 1.5h17.26a1 1 0 0 0 .87-1.5L12 3z"/><path d="M12 9v4"/><circle cx="12" cy="17" r="0.6" fill="currentColor" stroke="none"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  compass: '<circle cx="12" cy="12" r="9"/><polygon points="16 8 14 14 8 16 10 10 16 8"/>',
  logout: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/>',
};

const TONES = {
  danger: { fg: '#ef4444', bg: 'rgba(239, 68, 68, 0.14)', border: 'rgba(239, 68, 68, 0.34)' },
  warning: { fg: '#f59e0b', bg: 'rgba(245, 158, 11, 0.14)', border: 'rgba(245, 158, 11, 0.34)' },
  info: { fg: '#38bdf8', bg: 'rgba(56, 189, 248, 0.14)', border: 'rgba(56, 189, 248, 0.34)' },
  neutral: { fg: '#94a3b8', bg: 'rgba(148, 163, 184, 0.14)', border: 'rgba(148, 163, 184, 0.30)' },
};

function renderAction(action, primary = false) {
  if (!action || !action.label) return '';
  const cls = primary ? 'ep-btn ep-btn-primary' : 'ep-btn ep-btn-secondary';
  if (action.method === 'POST' && action.href) {
    return `<form method="post" action="${escHtml(safeHref(action.href))}" class="ep-form"><button type="submit" class="${cls}">${escHtml(action.label)}</button></form>`;
  }
  const href = safeHref(action.href || '/');
  return `<a class="${cls}" href="${escHtml(href)}">${escHtml(action.label)}</a>`;
}

export function renderErrorPage({
  status = 500,
  code = '',
  tone = 'danger',
  icon = 'alert',
  title = 'Something went wrong',
  message = 'Please try again in a moment.',
  detail = '',
  meta = '',
  primaryAction = { label: 'Back to Dashboard One', href: '/' },
  secondaryAction = null,
  redirectTo = '',
  redirectDelayMs = 0,
  extraHeaders = {},
} = {}) {
  const t = TONES[tone] || TONES.danger;
  const svgBody = ICONS[icon] || ICONS.alert;
  const badgeText = code || `HTTP ${status}`;
  const safeRedirect = redirectTo ? safeHref(redirectTo, '') : '';
  const delaySec = redirectDelayMs > 0 ? Math.max(1, Math.ceil(redirectDelayMs / 1000)) : 0;

  const html = `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escHtml(title)} · Dashboard One</title>
<link rel="icon" type="image/png" href="/public/assets/favicon.png">
<link rel="stylesheet" href="/public/css/theme.css">
<script src="/public/js/theme-boot.js"></script>
${safeRedirect && delaySec > 0 ? `<meta http-equiv="refresh" content="${delaySec};url=${escHtml(safeRedirect)}">` : ''}
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body { margin: 0; min-height: 100%; }
  body.page-error {
    min-height: 100vh; min-height: 100dvh;
    display: flex; align-items: center; justify-content: center;
    padding: 24px 16px;
    background: var(--bg, #11151c);
    color: var(--text, #f1f5f9);
    font-family: var(--font-body, 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif);
  }
  .ep-card {
    position: relative; width: 100%; max-width: 470px;
    padding: 36px 32px 30px; text-align: center;
    background: var(--glass-card, var(--s1, rgba(30, 36, 46, 0.84)));
    border: 1px solid var(--bdrHi, rgba(255, 255, 255, 0.14));
    border-radius: var(--radius-lg, 16px);
    box-shadow: var(--shadow-lg, 0 20px 56px rgba(0, 0, 0, 0.36));
    backdrop-filter: var(--glass-blur, blur(24px));
    -webkit-backdrop-filter: var(--glass-blur, blur(24px));
  }
  .ep-brand {
    display: inline-flex; align-items: center; gap: 8px;
    margin-bottom: 22px; font-size: 11px; font-weight: 700;
    letter-spacing: 0.09em; text-transform: uppercase;
    color: var(--dim, #94a3b8);
  }
  .ep-brand-dot {
    width: 8px; height: 8px; border-radius: 50%;
    background: var(--primary, #38bdf8);
  }
  .ep-icon {
    width: 58px; height: 58px; margin: 0 auto 18px;
    display: grid; place-items: center; border-radius: 16px;
    color: ${t.fg}; background: ${t.bg}; border: 1px solid ${t.border};
  }
  .ep-icon svg { width: 28px; height: 28px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  .ep-badge {
    display: inline-flex; align-items: center; justify-content: center;
    padding: 3px 10px; margin-bottom: 12px;
    font-family: var(--font-data, ui-monospace, SFMono-Regular, Consolas, monospace);
    font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase;
    border-radius: 999px; color: ${t.fg}; background: ${t.bg}; border: 1px solid ${t.border};
  }
  h1.ep-title {
    margin: 0 0 10px; font-size: 22px; line-height: 1.25;
    font-weight: 700; letter-spacing: -0.02em; color: var(--text-hi, var(--text, #f8fafc));
  }
  p.ep-msg {
    margin: 0 auto 12px; max-width: 380px;
    font-size: 14px; line-height: 1.6; color: var(--dim, #cbd5e1);
  }
  .ep-meta {
    display: inline-block; margin: 4px auto 12px; padding: 6px 12px;
    font-family: var(--font-data, ui-monospace, SFMono-Regular, Consolas, monospace);
    font-size: 12px; line-height: 1.4; color: var(--text, #e2e8f0);
    background: var(--s2, rgba(255, 255, 255, 0.06));
    border: 1px solid var(--bdr, rgba(255, 255, 255, 0.12));
    border-radius: var(--radius-sm, 6px); word-break: break-word;
  }
  .ep-detail {
    margin: 6px auto 18px; max-width: 380px;
    font-size: 12.5px; line-height: 1.55; color: var(--mute, #94a3b8);
  }
  .ep-actions {
    display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; margin-top: 22px;
  }
  .ep-form { margin: 0; }
  .ep-btn {
    display: inline-flex; align-items: center; justify-content: center;
    min-height: 42px; padding: 10px 20px; cursor: pointer;
    font-family: inherit; font-size: 13.5px; font-weight: 600;
    text-decoration: none; border-radius: var(--radius-pill, 999px);
    transition: transform 110ms cubic-bezier(.22,1,.36,1), filter 110ms ease, background-color 110ms ease, border-color 110ms ease;
  }
  .ep-btn:active { transform: scale(0.97); }
  .ep-btn-primary {
    background: var(--primary, #38bdf8); color: var(--on-primary, #04131c);
    border: 1px solid transparent;
  }
  .ep-btn-primary:hover { filter: brightness(1.06); }
  .ep-btn-secondary {
    background: var(--input-bg, rgba(255, 255, 255, 0.06)); color: var(--text, #f1f5f9);
    border: 1px solid var(--bdrHi, rgba(255, 255, 255, 0.18));
  }
  .ep-btn-secondary:hover { background: var(--input-hover, rgba(255, 255, 255, 0.12)); }
  .ep-redirect {
    margin-top: 18px; font-size: 12px; color: var(--mute, #94a3b8);
  }
  .ep-progress {
    height: 3px; width: 100%; margin-top: 8px; overflow: hidden;
    border-radius: 999px; background: var(--bdr, rgba(255, 255, 255, 0.12));
  }
  .ep-progress > i {
    display: block; height: 100%; width: 100%;
    background: var(--primary, #38bdf8); transform-origin: left center;
    animation: epShrink ${delaySec || 1}s linear forwards;
  }
  @keyframes epShrink { from { transform: scaleX(1); } to { transform: scaleX(0); } }
  .ep-foot {
    margin-top: 22px; padding-top: 16px; border-top: 1px solid var(--bdr, rgba(255, 255, 255, 0.10));
    font-size: 11.5px; color: var(--mute, #64748b);
  }
  html[data-theme-style="classic"] :is(.ep-card, .ep-icon, .ep-badge, .ep-meta, .ep-btn, .ep-progress) { border-radius: 0 !important; box-shadow: none !important; backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }
  html[data-theme-style="win11"] :is(.ep-card, .ep-icon) { border-radius: 8px !important; }
  html[data-theme-style="win11"] :is(.ep-badge, .ep-meta, .ep-btn) { border-radius: 4px !important; }
  html[data-theme-style="neomorph"] .ep-card { border: none !important; border-radius: 24px !important; }
  html[data-theme-style="neomorph"] .ep-icon { border: none !important; border-radius: 18px !important; }
  @media (prefers-reduced-motion: reduce) {
    .ep-btn, .ep-progress > i { transition: none !important; animation: none !important; }
  }
  @media (max-width: 480px) {
    .ep-card { padding: 28px 22px 24px; }
    .ep-actions { flex-direction: column; }
    .ep-btn { width: 100%; }
  }
</style>
</head>
<body class="page-error">
  <main class="ep-card" role="main">
    <div class="ep-brand"><span class="ep-brand-dot" aria-hidden="true"></span>Jindal Steel Angul · Dashboard One</div>
    <div class="ep-icon" aria-hidden="true"><svg viewBox="0 0 24 24">${svgBody}</svg></div>
    <div><span class="ep-badge">${escHtml(badgeText)}</span></div>
    <h1 class="ep-title">${escHtml(title)}</h1>
    <p class="ep-msg">${escHtml(message)}</p>
    ${meta ? `<div class="ep-meta">${escHtml(meta)}</div>` : ''}
    ${detail ? `<p class="ep-detail">${escHtml(detail)}</p>` : ''}
    <div class="ep-actions">
      ${renderAction(primaryAction, true)}
      ${renderAction(secondaryAction, false)}
    </div>
    ${safeRedirect && delaySec > 0 ? `<div class="ep-redirect">Redirecting in ${delaySec}s…<div class="ep-progress"><i></i></div></div>` : ''}
    <div class="ep-foot">Plate Mill · Angul Operations Hub</div>
  </main>
</body>
</html>`;

  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  return new Response(html, { status, headers });
}
