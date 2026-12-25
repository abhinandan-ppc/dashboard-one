// Minimal fetch-based blob client (get/put) for Edge Functions.
// Prefers our Cloudflare Workers KV + D1 proxy (BLOB_STORE_URL + BLOB_STORE_TOKEN)
// for unlimited free egress and strongly consistent state; falls back to the
// Vercel Blob REST API when only BLOB_READ_WRITE_TOKEN is configured.
const VERCEL_API = 'https://vercel.com/api/blob';

export function cfBlobConfig() {
  const url = (process.env.BLOB_STORE_URL || '').replace(/\/+$/, '');
  const token = process.env.BLOB_STORE_TOKEN || '';
  return url && token ? { url, token } : null;
}

function token() {
  const t = process.env.BLOB_READ_WRITE_TOKEN;
  if (!t) throw new Error('BLOB_STORE_URL/BLOB_STORE_TOKEN or BLOB_READ_WRITE_TOKEN is not configured');
  return t;
}
const storeId = (t) => t.split('_')[3] || '';

// Private-store read. Resolves { body, headers } or null when missing.
// Pass { fresh: true } for mutable config/index files that must bypass CDN
// caching; leave false for daily fallback snapshots.
export async function get(pathname, { fresh = false } = {}) {
  const cf = cfBlobConfig();
  if (cf) {
    const res = await fetch(`${cf.url}/${pathname}`, {
      headers: { authorization: `Bearer ${cf.token}` },
      signal: AbortSignal.timeout(15000),
      ...(fresh ? { cache: 'no-store' } : {}),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Blob read failed (${res.status})`);
    return { body: res.body, headers: res.headers };
  }
  const t = token();
  const baseUrl = `https://${storeId(t)}.private.blob.vercel-storage.com/${pathname}`;
  const url = fresh ? `${baseUrl}?cache=0` : baseUrl;
  const res = await fetch(url, {
    headers: { authorization: `Bearer ${t}` },
    signal: AbortSignal.timeout(15000),
    ...(fresh ? { cache: 'no-store' } : {}),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Blob read failed (${res.status})`);
  return { body: res.body, headers: res.headers };
}

// Private-store overwrite.
export async function put(pathname, body, { contentType = 'application/octet-stream', cacheControlMaxAge = '0' } = {}) {
  const cf = cfBlobConfig();
  if (cf) {
    const res = await fetch(`${cf.url}/${pathname}`, {
      method: 'PUT',
      body,
      headers: {
        authorization: `Bearer ${cf.token}`,
        'x-content-type': contentType,
      },
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) throw new Error(`Blob write failed (${res.status}): ${await res.text().catch(() => '')}`);
    return res.json().catch(() => ({}));
  }
  const t = token();
  const id = storeId(t);
  const res = await fetch(`${VERCEL_API}/?${new URLSearchParams({ pathname })}`, {
    method: 'PUT',
    body,
    headers: {
      'x-api-blob-request-id': `${id}:${Date.now()}:${Math.random().toString(16).slice(2)}`,
      'x-vercel-blob-store-id': id,
      'x-api-blob-request-attempt': '0',
      'x-api-version': '12',
      authorization: `Bearer ${t}`,
      'x-vercel-blob-access': 'private',
      'x-content-type': contentType,
      'x-add-random-suffix': '0',
      'x-allow-overwrite': '1',
      'x-cache-control-max-age': String(cacheControlMaxAge),
    },
  });
  if (!res.ok) throw new Error(`Blob write failed (${res.status}): ${await res.text().catch(() => '')}`);
  return res.json().catch(() => ({}));
}
