import { verifySession, readCookie } from '../_session.js';
import { resolveAccess, DEV_HOSTS } from '../_acl.js';

function reply(response, status, body) {
  response.status(status).json(body);
}

export default async function handler(request, response) {
  response.setHeader('Cache-Control', 'no-store, private');
  response.setHeader('Vary', 'Cookie');
  if (request.method !== 'GET') {
    response.setHeader('Allow', 'GET');
    return reply(response, 405, { error: 'method_not_allowed' });
  }

  try {
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers || {})) {
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join('; ') : value);
    }
    const session = await verifySession(readCookie({ headers }, 'session'));
    if (!session) return reply(response, 401, { error: 'sign_in_required' });

    const { admin, user } = await resolveAccess(session.email);
    const hostname = String(request.headers['x-forwarded-host'] || request.headers.host || '').split(',')[0].trim().split(':')[0];
    if (!admin && DEV_HOSTS.includes(hostname) && !user?.devAccess) {
      return reply(response, 403, { error: 'development_access_required' });
    }
    const hasPageAccess = admin || Boolean(
      user?.status === 'approved' &&
      (user.allPages || user.pages?.includes('Plate-Tracker.html')),
    );
    if (!hasPageAccess) return reply(response, 403, { error: 'plate_tracker_access_required' });

    const relayUrl = process.env.AUTOMATION_RELAY_URL;
    const relaySecret = process.env.AUTOMATION_RELAY_SECRET;
    if (!relayUrl || !relaySecret) return reply(response, 503, { error: 'database_relay_not_configured' });

    let relay;
    try {
      relay = new URL(relayUrl);
    } catch {
      return reply(response, 503, { error: 'database_relay_not_configured' });
    }
    if (relay.protocol !== 'https:' && process.env.VERCEL_ENV === 'production') {
      return reply(response, 503, { error: 'database_relay_must_use_https' });
    }

    const upstream = await fetch(new URL('/control', relay), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${relaySecret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'plate-tracker-ticket', requestedBy: session.email }),
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    });
    const text = await upstream.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return reply(response, 502, { error: 'database_relay_invalid_response' });
    }
    if (!upstream.ok || typeof body.ticket !== 'string') {
      return reply(response, upstream.ok ? 502 : upstream.status, {
        error: upstream.ok ? 'database_relay_invalid_response' : (body.error || 'database_relay_unavailable'),
      });
    }
    return reply(response, 200, { ticket: body.ticket, relay: relay.origin });
  } catch (error) {
    console.warn('Plate Tracker relay ticket request failed:', error.name);
    return reply(response, error.name === 'TimeoutError' ? 504 : 503, { error: 'database_relay_unavailable' });
  }
}