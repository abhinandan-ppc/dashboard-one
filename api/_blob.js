// Minimal fetch-based Vercel Blob client (get/put) for Edge Functions.
// The @vercel/blob SDK pulls in undici/node:* modules, which Edge can't bundle
// (it broke every deployment) — same reason api/_acl.js talks to the REST API.
const API = 'https://vercel.com/api/blob';

function token() {
  const t = process.env.BLOB_READ_WRITE_TOKEN;
  if (!t) throw new Error('BLOB_READ_WRITE_TOKEN is not configured');
  return t;
}
const storeId = (t) => t.split('_')[3] || '';

// Private-store read. Resolves { body, headers } or null when missing.
export async function get(pathname) {
  const t = token();
  const res = await fetch(`https://${storeId(t)}.private.blob.vercel-storage.com/${pathname}?v=${Date.now().toString(36)}`, {
    headers: { authorization: `Bearer ${t}` },
    cache: 'no-store',
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Blob read failed (${res.status})`);
  return { body: res.body, headers: res.headers };
}

// Private-store overwrite.
export async function put(pathname, body, { contentType = 'application/octet-stream' } = {}) {
  const t = token();
  const id = storeId(t);
  const res = await fetch(`${API}/?${new URLSearchParams({ pathname })}`, {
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
      'x-cache-control-max-age': '0',
    },
  });
  if (!res.ok) throw new Error(`Blob write failed (${res.status}): ${await res.text().catch(() => '')}`);
  return res.json().catch(() => ({}));
}
