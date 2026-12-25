export const config = { runtime: 'edge' };

import { fetchWithSheetsAuth, getSheetsAccessToken } from './_sheets-sa.js';
import { maybeServeBlobQuery, requireProxySession, serveBlobSnapshot } from './_proxy.js';
import { fetchZstkValues } from './_zstk-columns.js';

const BLOB_PATH = 'sheets/zstk.json';
const CONTENT_TYPE = 'application/json';
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';

export default async function handler(req) {
  const { response } = await requireProxySession(req, { json: true });
  if (response) return response;
  const cached = await maybeServeBlobQuery(req, BLOB_PATH, CONTENT_TYPE);
  if (cached) return cached;
  try {
    // Guard against Vercel Edge's 25s initial-response limit (seen in production logs):
    // if live Sheets takes longer than 18s, fall back cleanly to the Cloudflare KV snapshot.
    const values = await Promise.race([
      (async () => {
        await getSheetsAccessToken(SCOPE);
        return fetchZstkValues();
      })(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('ZSTK live fetch timeout')), 18000)),
    ]);
    const json = JSON.stringify({ values });
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
    // No manual gzip: a hand-set Content-Encoding broke the body on Vercel (HTTP 200, unparseable).
    // The platform compresses automatically.
    return new Response(json, { status: 200, headers });
  } catch (e) {
    const fallback = await serveBlobSnapshot(BLOB_PATH, CONTENT_TYPE);
    if (fallback) return fallback;
    return new Response(JSON.stringify({ error: (e && e.message) || 'ZSTK fetch failed' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}
