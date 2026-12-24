import { createSession, verifySession, readCookie, redirectWithCookies } from '../_session.js';
import { recordLogin } from '../_acl.js';
import { renderErrorPage } from '../_error-page.js';
import { waitUntil } from '@vercel/functions';

export const config = { runtime: 'edge' };

function safeNextPath(value) {
  return (typeof value === 'string' && value.startsWith('/') && !value.startsWith('//')) ? value : '/';
}

function accessDeniedPage(email, allowedDomains, retryNext) {
  const safeNext = safeNextPath(retryNext);
  const domains = allowedDomains.length ? allowedDomains.join(', ') : '(none configured)';
  return renderErrorPage({
    status: 403,
    code: '403 · Organization Access Denied',
    tone: 'danger',
    icon: 'lock',
    title: 'This Google account is not allowed',
    message: 'Only accounts belonging to an approved Jindal Steel organization can sign in to Dashboard One.',
    meta: email || 'unknown account',
    detail: `Allowed domain(s): ${domains}`,
    primaryAction: { label: 'Use a different account', href: `/api/auth/login?next=${encodeURIComponent(safeNext)}` },
    secondaryAction: { label: 'Back to Dashboard One', href: '/' },
  });
}

function signInFailedPage(reason, retryNext, detail = '') {
  const safeNext = safeNextPath(retryNext);
  return renderErrorPage({
    status: 401,
    code: '401 · Sign-In Failed',
    tone: 'danger',
    icon: 'alert',
    title: 'We could not finish signing you in',
    message: reason,
    detail: detail || 'No session was created. Please try signing in again.',
    primaryAction: { label: 'Retry sign-in', href: `/api/auth/login?next=${encodeURIComponent(safeNext)}` },
    secondaryAction: { label: 'Back to Dashboard One', href: '/' },
    extraHeaders: { 'Set-Cookie': 'oauth_state=; Path=/; HttpOnly; Max-Age=0' },
  });
}

export default async function handler(req) {
  const url = new URL(req.url);
  const oauthError = url.searchParams.get('error');
  const oauthErrorDesc = url.searchParams.get('error_description') || '';
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const expectedState = readCookie(req, 'oauth_state');

  // Recover intended destination from signed state whenever possible.
  const signed = state ? await verifySession(state) : null;
  let retryNext = '/';
  for (const s of [signed, state ? null : (expectedState ? await verifySession(expectedState) : null)]) {
    if (s && s.next) { retryNext = safeNextPath(s.next); break; }
  }

  // Handle Google OAuth error returns cleanly instead of falling into a generic
  // "expired" screen (e.g. user cancelled, org policy blocked, or misconfig).
  if (oauthError) {
    const isCancel = oauthError === 'access_denied';
    return renderErrorPage({
      status: isCancel ? 403 : 400,
      code: isCancel ? 'Sign-In Cancelled' : `OAuth · ${oauthError}`,
      tone: isCancel ? 'info' : 'warning',
      icon: isCancel ? 'lock' : 'alert',
      title: isCancel ? 'Google sign-in was cancelled' : 'Google could not complete sign-in',
      message: isCancel
        ? 'No changes were made. Choose your Jindal Steel Google account when you are ready to continue.'
        : (oauthErrorDesc || 'Google returned an error before issuing a sign-in code. Please retry or choose a different account.'),
      meta: !isCancel ? oauthError : '',
      primaryAction: { label: 'Try again', href: `/api/auth/login?next=${encodeURIComponent(retryNext)}` },
      secondaryAction: { label: 'Back to Dashboard One', href: '/' },
      extraHeaders: { 'Set-Cookie': 'oauth_state=; Path=/; HttpOnly; Max-Age=0' },
    });
  }

  // The cookie can be lost or overwritten (second tab, double-started sign-in,
  // blocked cookies), so a validly signed, unexpired state is accepted too.
  const stateOk = state && ((expectedState && state === expectedState) || signed?.t === 'oauth');

  if (!code || !stateOk) {
    return renderErrorPage({
      status: 400,
      code: '400 · Sign-In Expired',
      tone: 'warning',
      icon: 'clock',
      title: 'Sign-in attempt expired',
      message: 'This usually happens if the Google sign-in page was left open for a while, cookies are blocked for this site, or sign-in was started twice.',
      detail: 'Your account is fine — just start a fresh sign-in below.',
      primaryAction: { label: 'Retry sign-in', href: `/api/auth/login?next=${encodeURIComponent(retryNext)}` },
      secondaryAction: { label: 'Back to Dashboard One', href: '/' },
      extraHeaders: { 'Set-Cookie': 'oauth_state=; Path=/; HttpOnly; Max-Age=0' },
    });
  }

  const next = safeNextPath((signed || (await verifySession(state)))?.next);
  const redirectUri = `${url.origin}/api/auth/callback`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  if (!tokenRes.ok) {
    return signInFailedPage('Google did not accept the sign-in code during token exchange.', next);
  }
  const tokens = await tokenRes.json();
  if (!tokens.id_token) {
    return signInFailedPage('Google did not return an identity token for this account.', next);
  }

  // Let Google validate the signature and return the claims.
  const verifyRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(tokens.id_token)}`);
  if (!verifyRes.ok) {
    return signInFailedPage('The identity token returned by Google could not be verified.', next);
  }
  let claims;
  try {
    claims = await verifyRes.json();
  } catch {
    return signInFailedPage('Google returned an unreadable identity response.', next);
  }

  const now = Math.floor(Date.now() / 1000);
  const issuerValid = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com';
  const audienceValid = claims.aud === process.env.GOOGLE_CLIENT_ID;
  const expiryValid = Number(claims.exp) > now;
  if (!issuerValid || !audienceValid || !expiryValid || !claims.sub) {
    return signInFailedPage('The Google identity token failed security verification.', next);
  }

  const allowedDomains = (process.env.ALLOWED_DOMAIN || '').split(',').map(d => d.trim().toLowerCase()).filter(Boolean);
  const emailDomain = (claims.email || '').split('@')[1]?.toLowerCase();
  if (!claims.email_verified || !allowedDomains.includes(emailDomain)) {
    return accessDeniedPage(claims.email, allowedDomains, next);
  }

  const session = await createSession({
    email: claims.email,
    name: claims.name || claims.email,
    picture: claims.picture || '',
    domain: emailDomain,
    exp: Date.now() + 1000 * 60 * 60 * 12,
  });
  waitUntil(
    recordLogin({ email: claims.email, name: claims.name, picture: claims.picture, domain: emailDomain })
      .catch(() => { /* blob not configured or unreachable — never block sign-in over it */ })
  );
  const secureFlag = url.protocol === 'https:' ? '; Secure' : '';
  return redirectWithCookies(new URL(next, url.origin).toString(), [
    `session=${encodeURIComponent(session)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200${secureFlag}`,
    `oauth_state=; Path=/; HttpOnly; Max-Age=0`,
  ]);
}
