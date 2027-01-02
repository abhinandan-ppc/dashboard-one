import { verifySession, readCookie } from './api/_session.js';
import { resolveAccess, DEV_HOSTS, CHILD_PAGE_PARENTS, KNOWN_PAGES } from './api/_acl.js';
import { renderErrorPage } from './api/_error-page.js';

// The root page and index.html render unauthenticated too — they show their
// own login box and call /api/auth/me client-side. Every other page (the
// actual tools and admin.html) stays gated by this middleware.
//
// The exclusions all skip the ACL check, not authentication per se, so they
// are deliberately limited to paths that either carry no user data or
// re-check admin status themselves:
//
//   api/admin/*      — every handler runs requireAdmin() first, so a second
//                      check here was pure duplicate Blob traffic.
//   theme-boot.js    — this was a real bug. It is not a "known page", so a
//                      non-admin got the HTML "Access pending" page served in
//                      place of the script, breaking theme loading on every
//                      tool page for ordinary users.
//   static assets    — .js/.mjs/.css/.png/.svg/.woff2 hold no user data.
//                      Gating them cost a Blob read apiece on every page load
//                      and served HTML in place of JavaScript modules.
export const config = {
  matcher: [
    '/((?!api/auth|api/admin/|api/segment-proxy|api/ebtp-proxy|api/balance-heat-proxy|api/balance-heat-refresh|api/zstk-proxy|api/slab-stock-proxy|api/cron-sync-sheets|api/autobtr-proxy|api/truckdb-proxy|api/automation|api/rake-geocode|api/rake-config|api/plan-uid|api/sms-grade-plan|api/freight-rates|theme-boot\\.js|favicon\\.|.*\\.(?:m?js|css|png|svg|woff2)|index\\.html|$).*)',
  ],
};

function denyPage(title, message, status, opts = {}) {
  const codeNum = status || 403;
  return renderErrorPage({
    status: codeNum,
    code: `${codeNum} · ${opts.codeLabel || (codeNum >= 500 ? 'Server Error' : 'Access Restricted')}`,
    tone: opts.tone || (codeNum >= 500 ? 'danger' : 'warning'),
    icon: opts.icon || (codeNum >= 500 ? 'alert' : 'lock'),
    title,
    message,
    meta: opts.meta || '',
    detail: opts.detail || '',
    primaryAction: opts.primaryAction || { label: 'Back to Dashboard One', href: '/' },
    secondaryAction: opts.secondaryAction || null,
  });
}

export default async function middleware(req) {
  try {
    const url = new URL(req.url);
    let path = url.pathname.replace(/^\//, '');
    try { path = decodeURIComponent(path); } catch { /* keep raw path if malformed */ }

    // Allow AI API routes through without session check — they do their own auth
    if (path.startsWith('api/ai/')) {
      return;
    }

    // The Plate Tracker database proxy performs its own session and page-grant
    // checks so API callers receive JSON errors instead of the page gate HTML.
    if (path.startsWith('api/plate-tracker/')) {
      return;
    }

    const token = readCookie(req, 'session');
    const session = await verifySession(token);

    if (!session) {
      const loginUrl = new URL('/api/auth/login', url);
      loginUrl.searchParams.set('next', url.pathname + url.search);
      return Response.redirect(loginUrl.toString(), 302);
    }

    const email = session.email;
    const isAdminArea = path === 'admin.html' || path === 'admin' || path.startsWith('api/admin/');

    let admin = false, user = null;
    try {
      ({ admin, user } = await resolveAccess(email));
    } catch {
      admin = false; user = null;
    }

    if (admin) return; // admins (env-configured or promoted) have full access everywhere, including dev previews

    if (isAdminArea) {
      return denyPage('Admins only', 'This area is restricted to Dashboard One administrators.', 403, {
        codeLabel: 'Admin Required',
        tone: 'danger',
        icon: 'shield',
        meta: email,
        secondaryAction: { label: 'Switch account', href: `/api/auth/login?next=${encodeURIComponent(url.pathname + url.search)}` },
      });
    }

    if (DEV_HOSTS.includes(url.hostname)) {
      const devOk = !!(user && user.status === 'approved' && user.devAccess);
      if (!devOk) {
        return denyPage('Preview access restricted', "You don't have access to this preview deployment yet. Ask the administrator to grant dev access.", 403, {
          codeLabel: 'Preview Locked',
          meta: email,
          secondaryAction: { label: 'Switch account', href: `/api/auth/login?next=${encodeURIComponent(url.pathname + url.search)}` },
        });
      }
    }

    const normalizedPath = (!path.includes('.') && (KNOWN_PAGES.includes(`${path}.html`) || CHILD_PAGE_PARENTS[`${path}.html`]))
      ? `${path}.html`
      : path;
    const grantPath = CHILD_PAGE_PARENTS[normalizedPath] || normalizedPath;
    const DEV_ONLY_PAGES = ['Plate-Mill-Orderbook-Studio.html', 'Plate-Tracker.html'];
    if (DEV_ONLY_PAGES.includes(grantPath) && !DEV_HOSTS.includes(url.hostname)) {
      return denyPage('Available on Dev only', 'This tool is currently only available on the dev deployment (pmppc-dev.vercel.app).', 403, {
        codeLabel: 'Dev Only',
        meta: `${email} → ${grantPath}`,
      });
    }
    const knownPage = KNOWN_PAGES.includes(grantPath);
    const allowed = !!(user && user.status === 'approved' && knownPage && (user.allPages || (user.pages || []).includes(grantPath)));
    if (!allowed) {
      return denyPage('Access pending', "Your account is registered, but it doesn't have access to this page yet. Ask the administrator to approve it.", 403, {
        codeLabel: 'Access Needed',
        meta: `${email} → ${grantPath}`,
        secondaryAction: { label: 'Switch account', href: `/api/auth/login?next=${encodeURIComponent(url.pathname + url.search)}` },
      });
    }
  } catch (e) {
    return denyPage('Something went wrong', 'We hit an unexpected issue while checking access to this page.', 500, {
      detail: e && e.message ? e.message : String(e),
      secondaryAction: { label: 'Retry', href: url.pathname + url.search },
    });
  }
}
