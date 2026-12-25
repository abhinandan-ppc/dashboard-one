export const config = { runtime: 'edge' };

import { fetchWithSheetsAuth, valuesToCsv } from './_sheets-sa.js';
import { get } from './_blob.js';
import { readCookie, verifySession } from './_session.js';

// Private sheet (service-account shared, not published-to-web) — replaces the
// old publish-to-web CSV export. Downstream (index.html's fetchAndCacheEBTP)
// still expects CSV text, so this converts the Sheets API's array-of-arrays
// response to CSV rather than touching every caller.
const SPREADSHEET_ID = '1mIoA3R9LCUozGBLx4okQoQYWHjZD4tDf-OFM9m6OsQU';
const SHEET_NAME = 'LIVE';
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const BLOB_PATH = 'sheets/ebtp.csv';

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// Serve the last cron-synced snapshot from blob so the dashboard keeps working
// when the service-account / Sheets API fetch fails.
async function serveBlobFallback() {
  const blob = await get(BLOB_PATH).catch(() => null);
  if (!blob?.body) return null;
  return new Response(blob.body, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Data-Source': 'blob',
    },
  });
}

export default async function handler(req) {
  const session = await verifySession(readCookie(req, 'session'));
  if (!session) return new Response('Sign in required', { status: 401, headers: { 'Cache-Control': 'no-store' } });
  const url = req ? new URL(req.url) : null;
  if (url && url.searchParams.get('blob') === '1') {
    // Prefer the synced snapshot when explicitly requested; fall through to Google Sheets if unavailable.
    const fallback = await serveBlobFallback();
    if (fallback) return fallback;
  }
  let lastErr;
  const sheetUrl = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/${encodeURIComponent(SHEET_NAME)}?valueRenderOption=UNFORMATTED_VALUE`;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const upstream = await fetchWithSheetsAuth(SCOPE, sheetUrl, { cache: 'no-store' });
      if (!upstream.ok) {
        if (upstream.status >= 500 && attempt === 0) { await sleep(300); continue; }
        lastErr = new Error(`Upstream ${upstream.status}`);
        break;
      }
      const data = await upstream.json();
      const csv = valuesToCsv(data.values || []);
      return new Response(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    } catch (e) {
      lastErr = e;
      if (attempt === 0) { await sleep(300); continue; }
      break;
    }
  }

  // Live Sheets API unavailable — fall back to the last synced blob snapshot.
  const fallback = await serveBlobFallback();
  if (fallback) return fallback;
  return new Response('Upstream data is temporarily unavailable.', { status: 502 });
}
