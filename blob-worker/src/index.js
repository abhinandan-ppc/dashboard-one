// Private Bearer-token storage proxy backed by Cloudflare D1 (strongly
// consistent CAS state) + Workers KV (large sheet snapshots with transparent
// versioned auto-chunking above 16 MiB). Zero outbound egress fees.

const STATE_PREFIXES = ['acl/', 'rake-geocode/', 'rake-config/', 'ai-chat/'];
const STATE_EXACT = new Set(['freight/index.json']);
const CHUNK_PREFIX = '__chunk/';
const MAX_KEY_LENGTH = 512;
// Workers KV single-value limit is 25 MiB (26,214,400 bytes).
// Auto-chunk anything above 16 MiB so files like autobtr.xlsx can grow safely up to ~100 MiB.
const CHUNK_SIZE = 16 * 1024 * 1024;
const BASE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-store',
};

function chunkKey(key, ver, index) {
  return ver
    ? `${CHUNK_PREFIX}${key}/${ver}/${index}`
    : `${CHUNK_PREFIX}${key}/${index}`;
}

async function deleteChunks(env, key, ver, count) {
  if (!count || count <= 0) return;
  const tasks = [];
  for (let i = 0; i < count; i++) tasks.push(env.BLOBS.delete(chunkKey(key, ver, i)));
  await Promise.all(tasks);
}

function isValidKey(key) {
  if (!key || key.length > MAX_KEY_LENGTH) return false;
  if (key.startsWith(CHUNK_PREFIX) || key.startsWith('/')) return false;
  if (key.includes('..') || key.includes('\\') || /[\x00-\x1f\x7f]/.test(key)) return false;
  return true;
}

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
    headers: { 'content-type': 'application/json', ...BASE_HEADERS, ...headers },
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
    let key;
    try {
      key = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
    } catch {
      return json({ error: { code: 'bad_request', message: 'Invalid URL encoding' } }, 400);
    }

    // Listing endpoint for diagnostics
    if (!key && req.method === 'GET') {
      const [stateRows, kvList] = await Promise.all([
        env.STATE.prepare('SELECT key, length(value) AS size, content_type, etag, updated_at FROM kv_state ORDER BY key').all(),
        env.BLOBS.list({ limit: 1000 }),
      ]);
      return json({
        state: stateRows.results || [],
        blobs: (kvList.keys || [])
          .filter((k) => !k.name.startsWith(CHUNK_PREFIX))
          .map((k) => ({ key: k.name, ...(k.metadata || {}) })),
      });
    }

    if (!isValidKey(key)) {
      return json({ error: { code: 'bad_request', message: 'Invalid object key' } }, 400);
    }

    // Strongly consistent JSON state in D1 with atomic ETag CAS
    if (isStateKey(key)) {
      if (req.method === 'GET' || req.method === 'HEAD') {
        const row = await env.STATE
          .prepare('SELECT value, content_type, etag, length(value) AS size FROM kv_state WHERE key = ?')
          .bind(key)
          .first();
        if (!row) return new Response(null, { status: 404, headers: BASE_HEADERS });
        const headers = {
          'content-type': row.content_type || 'application/json',
          etag: row.etag,
          'content-length': String(row.size),
          ...BASE_HEADERS,
        };
        return new Response(req.method === 'HEAD' ? null : row.value, { status: 200, headers });
      }

      if (req.method === 'PUT') {
        const value = await req.text();
        const contentType = req.headers.get('x-content-type') || req.headers.get('content-type') || 'application/json';
        if (contentType.includes('json')) {
          try { JSON.parse(value); }
          catch { return json({ error: { code: 'bad_request', message: 'Invalid JSON payload' } }, 400); }
        }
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

    // Large snapshots / binary files in Workers KV (versioned atomic auto-chunking > 16 MiB)
    if (req.method === 'GET' || req.method === 'HEAD') {
      const { value, metadata } = await env.BLOBS.getWithMetadata(key, { type: 'stream' });
      if (!value) return new Response(null, { status: 404, headers: BASE_HEADERS });
      const headers = {
        'content-type': (metadata && metadata.contentType) || 'application/octet-stream',
        ...BASE_HEADERS,
      };
      if (metadata && metadata.etag) headers.etag = metadata.etag;
      if (metadata && metadata.size != null) headers['content-length'] = String(metadata.size);

      if (req.method === 'HEAD') {
        try { await value.cancel(); } catch { /* ignore */ }
        return new Response(null, { status: 200, headers });
      }

      if (metadata && metadata.chunked && metadata.chunks > 0) {
        try { await value.cancel(); } catch { /* ignore */ }
        const count = Number(metadata.chunks);
        const ver = metadata.ver || '';
        const stream = new ReadableStream({
          async start(controller) {
            try {
              for (let i = 0; i < count; i++) {
                const part = await env.BLOBS.get(chunkKey(key, ver, i), { type: 'stream' });
                if (!part) throw new Error(`Missing chunk ${i} for ${key}`);
                const reader = part.getReader();
                while (true) {
                  const { done, value: chunk } = await reader.read();
                  if (done) break;
                  controller.enqueue(chunk);
                }
              }
              controller.close();
            } catch (err) {
              controller.error(err);
            }
          },
        });
        return new Response(stream, { status: 200, headers });
      }

      return new Response(value, { status: 200, headers });
    }

    if (req.method === 'PUT') {
      const buf = await req.arrayBuffer();
      const contentType = req.headers.get('x-content-type') || req.headers.get('content-type') || 'application/octet-stream';
      const newEtag = makeEtag();
      const prev = await env.BLOBS.getWithMetadata(key, { type: 'stream' });
      if (prev && prev.value) { try { await prev.value.cancel(); } catch { /* ignore */ } }
      const prevMeta = (prev && prev.metadata) || {};
      const prevChunks = prevMeta.chunked ? Number(prevMeta.chunks) || 0 : 0;
      const prevVer = prevMeta.ver || '';

      if (buf.byteLength > CHUNK_SIZE) {
        const bytes = new Uint8Array(buf);
        const totalChunks = Math.ceil(bytes.byteLength / CHUNK_SIZE);
        const ver = crypto.randomUUID().slice(0, 8);
        // Upload new version's chunks in parallel so concurrent readers never see torn data.
        const uploads = [];
        for (let i = 0; i < totalChunks; i++) {
          const start = i * CHUNK_SIZE;
          const end = Math.min(bytes.byteLength, start + CHUNK_SIZE);
          uploads.push(env.BLOBS.put(chunkKey(key, ver, i), bytes.subarray(start, end)));
        }
        await Promise.all(uploads);
        await env.BLOBS.put(key, 'chunked', {
          metadata: {
            contentType,
            etag: newEtag,
            size: bytes.byteLength,
            chunked: true,
            chunks: totalChunks,
            ver,
            updatedAt: Date.now(),
          },
        });
        if (prevChunks > 0) await deleteChunks(env, key, prevVer, prevChunks);
        return json({ pathname: key, etag: newEtag, size: bytes.byteLength, chunked: true, chunks: totalChunks, ver }, 200);
      }

      await env.BLOBS.put(key, buf, {
        metadata: {
          contentType,
          etag: newEtag,
          size: buf.byteLength,
          chunked: false,
          chunks: 0,
          updatedAt: Date.now(),
        },
      });
      if (prevChunks > 0) await deleteChunks(env, key, prevVer, prevChunks);
      return json({ pathname: key, etag: newEtag, size: buf.byteLength, chunked: false }, 200);
    }

    if (req.method === 'DELETE') {
      const prev = await env.BLOBS.getWithMetadata(key, { type: 'stream' });
      if (prev && prev.value) { try { await prev.value.cancel(); } catch { /* ignore */ } }
      const prevMeta = (prev && prev.metadata) || {};
      const prevChunks = prevMeta.chunked ? Number(prevMeta.chunks) || 0 : 0;
      const prevVer = prevMeta.ver || '';
      await env.BLOBS.delete(key);
      if (prevChunks > 0) await deleteChunks(env, key, prevVer, prevChunks);
      return json({ deleted: key }, 200);
    }

    return json({ error: { code: 'method_not_allowed' } }, 405);
  },
};
