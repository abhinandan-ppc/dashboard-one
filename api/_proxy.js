// Shared helpers for authenticated Google Sheets / Drive data proxy endpoints.
import { get } from './_blob.js';
import { readCookie, verifySession } from './_session.js';
import { jsonResponse } from './_http.js';

export async function requireProxySession(req, { json = false } = {}) {
  const session = await verifySession(readCookie(req, 'session'));
  if (session) return { session, response: null };
  return {
    session: null,
    response: json
      ? jsonResponse({ error: 'Sign in required' }, 401)
      : new Response('Sign in required', {
          status: 401,
          headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
        }),
  };
}

export async function serveBlobSnapshot(blobPath, contentType) {
  const blob = await get(blobPath).catch(() => null);
  if (!blob?.body) return null;
  return new Response(blob.body, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Data-Source': 'blob',
    },
  });
}

export async function maybeServeBlobQuery(req, blobPath, contentType) {
  const url = req ? new URL(req.url) : null;
  if (url && url.searchParams.get('blob') === '1') {
    return serveBlobSnapshot(blobPath, contentType);
  }
  return null;
}
