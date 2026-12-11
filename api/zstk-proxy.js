export const config = { runtime: 'edge' };

import { fetchWithSheetsAuth, getSheetsAccessToken } from './_sheets-sa.js';
import { get } from '@vercel/blob';
import { fetchZstkValues } from './_zstk-columns.js';

const BLOB_PATH = 'sheets/zstk.json';

// Serve the last cron-synced snapshot from blob so the dashboard keeps working
// when the service-account / Sheets API fetch fails.
async function serveBlobFallback() {
  const blob = await get(BLOB_PATH).catch(() => null);
  if (!blob?.body) return null;
  return new Response(blob.body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Data-Source': 'blob',
    },
  });
}

const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';

export default async function handler(req) {
  const url = req ? new URL(req.url) : null;
  if (url && url.searchParams.get('blob') === '1') {
    // Blob-only read: serve the last cron-synced snapshot, skip Google Sheets.
    const fallback = await serveBlobFallback();
    if (fallback) return fallback;
    return new Response(JSON.stringify({ error: 'ZSTK blob snapshot unavailable' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  try {
    await getSheetsAccessToken(SCOPE);
    const values = await fetchZstkValues();
    const json = JSON.stringify({ values });
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
    // No manual gzip: a hand-set Content-Encoding broke the body on Vercel (HTTP 200, unparseable).
    // The platform compresses automatically.
    return new Response(json, { status: 200, headers });
  } catch (e) {
    const fallback = await serveBlobFallback();
    if (fallback) return fallback;
    return new Response(JSON.stringify({ error: (e && e.message) || 'ZSTK fetch failed' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}
