export const config = { runtime: 'edge' };

import { fetchWithSheetsAuth, getSheetsAccessToken } from './_sheets-sa.js';

const SPREADSHEET_ID = '1KP7GV1jcbKFrXUH5_ZjraQM5231nhs7yrkJyuJ2Dq5I';
const SHEET_NAME = 'ZSTK_LIVE_TEMP';
// The tab's grid is 143 columns wide but the data ends near column BT (72).
// Asking for the whole tab by name takes ~50s (the function is cut off at 25s).
// An explicit range is ~5s, and fetching the columns as parallel chunks is ~2s:
// Google's cost scales with the cells in each request.
const SHEET_RANGES = ['A:Q', 'R:AH', 'AI:AY', 'AZ:BP', 'BQ:CZ'];
const CHUNK_WIDTHS = [17, 17, 17, 17, 28];
const MAX_COLUMNS = CHUNK_WIDTHS.reduce((sum, width) => sum + width, 0); // A..CZ = 104
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function fetchChunk(range) {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/${encodeURIComponent(`${SHEET_NAME}!${range}`)}?valueRenderOption=UNFORMATTED_VALUE`;
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const upstream = await fetchWithSheetsAuth(SCOPE, url, { cache: 'no-store' });
      if (!upstream.ok) {
        const text = await upstream.text().catch(() => '');
        // 5xx from Google is transient often enough to be worth one retry.
        if (upstream.status >= 500 && attempt === 0) { await sleep(300); continue; }
        throw Object.assign(new Error(`Upstream ${upstream.status}: ${text}`), { hard: true });
      }
      return (await upstream.json()).values || [];
    } catch (e) {
      lastErr = e;
      if (e.hard) break;
      if (attempt === 0) await sleep(300);
    }
  }
  throw lastErr;
}

// Chunks come back with trailing empty rows/cells trimmed, so pad each to its
// width before joining, then trim the joined row the way Google would.
export function mergeChunks(chunks) {
  const rowCount = Math.max(0, ...chunks.map((chunk) => chunk.length));
  const values = [];
  for (let r = 0; r < rowCount; r++) {
    const row = [];
    chunks.forEach((chunk, c) => {
      const cells = chunk[r] || [];
      for (let i = 0; i < CHUNK_WIDTHS[c]; i++) row.push(i < cells.length ? cells[i] : '');
    });
    let end = row.length;
    while (end > 0 && row[end - 1] === '') end--;
    values.push(row.slice(0, end));
  }
  return values;
}

export default async function handler() {
  try {
    // One token request up front; the parallel chunks then share the cached token
    // instead of each minting its own on a cold start.
    await getSheetsAccessToken(SCOPE);
    const values = mergeChunks(await Promise.all(SHEET_RANGES.map(fetchChunk)));
    // A row reaching the last column means the sheet may have grown past it.
    const truncated = values.some((row) => row.length >= MAX_COLUMNS);
    if (truncated) console.warn('ZSTK data reaches column CZ; widen SHEET_RANGES in api/zstk-proxy.js');
    const json = JSON.stringify({ values, ...(truncated ? { truncated: true } : {}) });
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
    // ~5 MB of JSON compresses to well under 1 MB; the browser decodes it transparently.
    if (typeof CompressionStream === 'function') {
      return new Response(new Blob([json]).stream().pipeThrough(new CompressionStream('gzip')), {
        status: 200,
        headers: { ...headers, 'Content-Encoding': 'gzip' },
      });
    }
    return new Response(json, { status: 200, headers });
  } catch (e) {
    return new Response(JSON.stringify({ error: (e && e.message) || 'ZSTK fetch failed' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}
