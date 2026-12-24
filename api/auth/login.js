import { createSession, redirectWithCookies } from '../_session.js';
import { renderErrorPage } from '../_error-page.js';

export const config = { runtime: 'edge' };

export default async function handler(req) {
  const url = new URL(req.url);
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const sessionSecret = process.env.SESSION_SECRET;
  const allowedDomains = (process.env.ALLOWED_DOMAIN || '').split(',').map(d => d.trim()).filter(Boolean);
  const redirectUri = `${url.origin}/api/auth/callback`;
  const rawNext = url.searchParams.get('next') || '/';
  const next = rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/';
  if (!clientId || !sessionSecret) {
    return renderErrorPage({
      status: 503,
      code: '503 · Sign-In Unavailable',
      tone: 'warning',
      icon: 'lock',
      title: 'Google sign-in is not configured',
      message: 'This environment is missing its Google OAuth or session configuration, so we stopped here instead of redirecting to a Google error page.',
      detail: 'Ask the administrator to verify GOOGLE_CLIENT_ID and SESSION_SECRET on this deployment.',
      primaryAction: { label: 'Back to Dashboard One', href: '/' },
      secondaryAction: { label: 'Retry', href: `/api/auth/login?next=${encodeURIComponent(next)}` },
    });
  }
  const rawHint = (url.searchParams.get('login_hint') || '').trim();
  const loginHint = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawHint) ? rawHint : '';
  // Signed (HMAC) so the callback can still validate it when the oauth_state
  // cookie is missing/overwritten (second tab, double click, blocked cookies).
  const state = await createSession({ t: 'oauth', next, n: crypto.randomUUID(), exp: Date.now() + 1000 * 60 * 30 });

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid email profile');
  if (allowedDomains.length === 1) authUrl.searchParams.set('hd', allowedDomains[0]);
  if (loginHint) {
    authUrl.searchParams.set('login_hint', loginHint);
  } else {
    authUrl.searchParams.set('prompt', 'select_account');
  }
  authUrl.searchParams.set('state', state);

  // `Secure` must only be set on https — on plain http (local network / http
  // bookmark) the browser silently drops a Secure cookie, so the callback
  // later sees no cookie and reports "Invalid or expired sign-in attempt".
  // 1800s (30 min) gives first-time users room for account-chooser + consent.
  const secureFlag = url.protocol === 'https:' ? '; Secure' : '';
  return redirectWithCookies(authUrl.toString(), [
    `oauth_state=${encodeURIComponent(state)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=1800${secureFlag}`,
  ]);
}
