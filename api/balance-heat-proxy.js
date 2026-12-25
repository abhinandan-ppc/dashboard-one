export const config = { runtime: 'edge' };

import { fetchWithSheetsAuth, valuesToCsv } from './_sheets-sa.js';
import { get } from './_blob.js';
import { readCookie, verifySession } from './_session.js';

const SPREADSHEET_ID = '1GTkvWjV890lVIZWc4d-SEz-2plHzeanMuTf9Q8P7pVo';
const SHEET_NAME = 'SAP';
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const BLOB_PATH = 'sheets/balance-heat.csv';

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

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
  const range = `'${SHEET_NAME}'`;
  const sheetUrl = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE`;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const upstream = await fetchWithSheetsAuth(SCOPE, sheetUrl, { cache: 'no-store' });
      if (!upstream.ok) {
        if (upstream.status >= 500 && attempt === 0) {
          await sleep(300);
          continue;
        }
        lastErr = new Error(`Upstream ${upstream.status}`);
        break;
      }
      const data = await upstream.json();
      return new Response(valuesToCsv(data.values || []), {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    } catch (error) {
      lastErr = error;
      if (attempt === 0) {
        await sleep(300);
        continue;
      }
      break;
    }
  }

  // Live Sheets API unavailable — fall back to the last synced blob snapshot.
  const fallback = await serveBlobFallback();
  if (fallback) return fallback;
  console.error('Balance Heat Sheets request failed', lastErr);
  return new Response('Upstream data is temporarily unavailable.', { status: 502 });
}
