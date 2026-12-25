export const config = { runtime: 'edge' };

import { fetchWithSheetsAuth } from './_sheets-sa.js';
import { get } from './_blob.js';
import { readCookie, verifySession } from './_session.js';

const SPREADSHEET_ID = '1fYUhWU6mOetaY3Z6yC5pdbCuF_Nvkm0xWKHuIOgvU0o';
const SHEET_ID = 0;
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const BLOB_PATH = 'sheets/slab-stock.json';

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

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

export default async function handler(req) {
  const session = await verifySession(readCookie(req, 'session'));
  if (!session) return new Response(JSON.stringify({ error: 'Sign in required' }), { status: 401, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  const url = req ? new URL(req.url) : null;
  if (url && url.searchParams.get('blob') === '1') {
    // Prefer the synced snapshot when explicitly requested; fall through to Google Sheets if unavailable.
    const fallback = await serveBlobFallback();
    if (fallback) return fallback;
  }
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const metadataUrl = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}?fields=sheets.properties(sheetId,title)`;
      const metadataResponse = await fetchWithSheetsAuth(SCOPE, metadataUrl, { cache: 'no-store' });
      if (!metadataResponse.ok) {
        const text = await metadataResponse.text().catch(() => '');
        if (metadataResponse.status >= 500 && attempt === 0) { await sleep(300); continue; }
        lastErr = new Error(`Upstream ${metadataResponse.status}: ${text}`);
        break;
      }

      const metadata = await metadataResponse.json();
      const sheet = (metadata.sheets || []).find(item => item.properties && item.properties.sheetId === SHEET_ID);
      if (!sheet) throw new Error(`Sheet tab ${SHEET_ID} was not found`);

      const range = `'${sheet.properties.title.replace(/'/g, "''")}'`;
      const valuesUrl = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE`;
      const valuesResponse = await fetchWithSheetsAuth(SCOPE, valuesUrl, { cache: 'no-store' });
      if (!valuesResponse.ok) {
        const text = await valuesResponse.text().catch(() => '');
        if (valuesResponse.status >= 500 && attempt === 0) { await sleep(300); continue; }
        lastErr = new Error(`Upstream ${valuesResponse.status}: ${text}`);
        break;
      }

      const data = await valuesResponse.json();
      return new Response(JSON.stringify({ values: data.values || [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      });
    } catch (e) {
      lastErr = e;
      if (attempt === 0) await sleep(300);
    }
  }

  // Live Sheets API unavailable — fall back to the last synced blob snapshot.
  const fallback = await serveBlobFallback();
  if (fallback) return fallback;
  return new Response(JSON.stringify({ error: (lastErr && lastErr.message) || 'Slab Stock fetch failed' }), {
    status: 502,
    headers: { 'Content-Type': 'application/json' },
  });
}