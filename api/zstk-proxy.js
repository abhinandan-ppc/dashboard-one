export const config = { runtime: 'edge' };

import { fetchWithSheetsAuth, getSheetsAccessToken } from './_sheets-sa.js';
import { get } from '@vercel/blob';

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

const SPREADSHEET_ID = '1KP7GV1jcbKFrXUH5_ZjraQM5231nhs7yrkJyuJ2Dq5I';
const SHEET_NAME = 'ZSTK_LIVE_TEMP';
// Fetch only the columns that actually contain data (A:Z = 26 columns).
// A:BT (60 cols) and A:FZ (160 cols) still timed out on the Edge function's
// 30s limit — Google Sheets API is simply slow for this sheet.
// Single request is simpler and avoids parallel timeout issues.
const SHEET_RANGE = 'A:Z';
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function fetchSheet() {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/${encodeURIComponent(`${SHEET_NAME}!${SHEET_RANGE}`)}?valueRenderOption=UNFORMATTED_VALUE&fields=values`;
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const upstream = await fetchWithSheetsAuth(SCOPE, url, { cache: 'no-store' });
      if (!upstream.ok) {
        const text = await upstream.text().catch(() => '');
        if (upstream.status >= 500 && attempt < 2) { await sleep(500 * (attempt + 1)); continue; }
        throw Object.assign(new Error(`Upstream ${upstream.status}: ${text}`), { hard: true });
      }
      return (await upstream.json()).values || [];
    } catch (e) {
      lastErr = e;
      if (e.hard) break;
      if (attempt < 2) await sleep(500 * (attempt + 1));
    }
  }
  throw lastErr;
}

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
    const values = await fetchSheet();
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
