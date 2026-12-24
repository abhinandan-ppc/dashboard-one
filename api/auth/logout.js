import { redirectWithCookies } from '../_session.js';
import { renderErrorPage } from '../_error-page.js';

export const config = { runtime: 'edge' };

export default function handler(req) {
  if (req.method !== 'POST') {
    const accept = req.headers.get('accept') || '';
    if (accept.includes('text/html')) {
      return renderErrorPage({
        status: 405,
        code: '405 · Sign Out',
        tone: 'info',
        icon: 'logout',
        title: 'Confirm sign-out',
        message: 'For security, signing out requires a button click rather than opening the logout link directly.',
        primaryAction: { label: 'Sign out now', href: '/api/auth/logout', method: 'POST' },
        secondaryAction: { label: 'Back to Dashboard One', href: '/' },
        extraHeaders: { Allow: 'POST' },
      });
    }
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } });
  }
  const url = new URL(req.url);
  return redirectWithCookies(new URL('/', url.origin).toString(), [
    `session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
  ]);
}
