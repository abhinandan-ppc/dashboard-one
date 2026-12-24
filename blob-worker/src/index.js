// Private Bearer-token storage proxy backed by Cloudflare D1 (strongly
// consistent CAS state) + Workers KV (large sheet snapshots, up to 25 MiB each).
// Zero outbound egress fees.

const STATE_PREFIXES = ['acl/', 'rake-geocode/', 'rake-config/'];
const STATE_EXACT = new Set(['freight/index.json']);

function isStateKey(key) {
  if (STATE_EXACT.has(key)) return true;
  return STATE_PREFIXES.some((p) => key.startsWith(p));
}

function timingSafeEqual(a, b) {
  const enc = new TextEncoder();
  const ab = enc.encode(String(a || ''));
  const bb = enc.encode(String(b || ''));
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

function isAuthorized(req, env) {
  const expected = env.BLOB_STORE_TOKEN;
  if (!expected) return false;
  const auth = req.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) return false;
  return timingSafeEqual(auth.slice(7), expected);
}

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });
}

function makeEtag() {
  return `"${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}"`;
}

function unquote(tag) {
  return String(tag || '').trim();
}

export default {
  async fetch(req, env) {
    if (!isAuthorized(req, env)) {
      return json({ error: { code: 'unauthorized', message: 'Invalid token' } }, 401);
    }

    const url = new URL(req.url);
    const key = decodeURIComponent(url.pathname.replace(/^\/+/, ''));

    // Listing endpoint for diagnostics
    if (!key && req.method === 'GET') {
      const [stateRows, kvList] = await Promise.all([
        env.STATE.prepare('SELECT key, length(value) AS size, content_type, etag, updated_at FROM kv_state ORDER BY key').all(),
        env.BLOBS.list({ limit: 1000 }),
      ]);
      return json({
        state: stateRows.results || [],
        blobs: (kvList.keys || []).map((k) => ({ key: k.name, ...(k.metadata || {}) })),
      });
    }

    if (!key) {
      return json({ error: { code: 'bad_request', message: 'Missing object key' } }, 400);
    }

    // Strongly consistent JSON state in D1 with atomic ETag CAS
    if (isStateKey(key)) {
      if (req.method === 'GET') {
        const row = await env.STATE
          .prepare('SELECT value, content_type, etag FROM kv_state WHERE key = ?')
          .bind(key)
          .first();
        if (!row) return new Response(null, { status: 404 });
        return new Response(row.value, {
          status: 200,
          headers: {
            'content-type': row.content_type || 'application/json',
            etag: row.etag,
            'cache-control': 'no-store',
          },
        });
      }

      if (req.method === 'PUT') {
        const value = await req.text();
        const contentType = req.headers.get('x-content-type') || req.headers.get('content-type') || 'application/json';
        const ifMatch = unquote(req.headers.get('x-if-match'));
        const newEtag = makeEtag();
        const now = Date.now();

        if (ifMatch) {
          const res = await env.STATE
            .prepare('UPDATE kv_state SET value = ?, content_type = ?, etag = ?, updated_at = ? WHERE key = ? AND etag = ?')
            .bind(value, contentType, newEtag, now, key, ifMatch)
            .run();
          if (!res.meta || res.meta.changes === 0) {
            return json({ error: { code: 'precondition_failed', message: 'ETag mismatch' } }, 412);
          }
          return json({ pathname: key, etag: newEtag }, 200);
        }

        await env.STATE
          .prepare('INSERT INTO kv_state (key, value, content_type, etag, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, content_type = excluded.content_type, etag = excluded.etag, updated_at = excluded.updated_at')
          .bind(key, value, contentType, newEtag, now)
          .run();
        return json({ pathname: key, etag: newEtag }, 200);
      }

      if (req.method === 'DELETE') {
        await env.STATE.prepare('DELETE FROM kv_state WHERE key = ?').bind(key).run();
        return json({ deleted: key }, 200);
      }

      return json({ error: { code: 'method_not_allowed' } }, 405);
    }

    // Large snapshots / binary files in Workers KV
    if (req.method === 'GET') {
      const { value, metadata } = await env.BLOBS.getWithMetadata(key, { type: 'stream' });
      if (!value) return new Response(null, { status: 404 });
      const headers = {
        'content-type': (metadata && metadata.contentType) || 'application/octet-stream',
        'cache-control': 'no-store',
      };
      if (metadata && metadata.etag) headers.etag = metadata.etag;
      return new Response(value, { status: 200, headers });
    }

    if (req.method === 'PUT') {
      const buf = await req.arrayBuffer();
      const contentType = req.headers.get('x-content-type') || req.headers.get('content-type') || 'application/octet-stream';
      const newEtag = makeEtag();
      await env.BLOBS.put(key, buf, {
        metadata: {
          contentType,
          etag: newEtag,
          size: buf.byteLength,
          updatedAt: Date.now(),
        },
      });
      return json({ pathname: key, etag: newEtag, size: buf.byteLength }, 200);
    }

    if (req.method === 'DELETE') {
      await env.BLOBS.delete(key);
      return json({ deleted: key }, 200);
    }

    return json({ error: { code: 'method_not_allowed' } }, 405);
  },
};
