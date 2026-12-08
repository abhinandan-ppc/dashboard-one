export const config = { runtime: 'edge' };

import { fetchWithSheetsAuth } from './_sheets-sa.js';

const SPREADSHEET_ID = '1fYUhWU6mOetaY3Z6yC5pdbCuF_Nvkm0xWKHuIOgvU0o';
const SHEET_ID = 0;
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

export default async function handler() {
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const metadataUrl = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}?fields=sheets.properties(sheetId,title)`;
      const metadataResponse = await fetchWithSheetsAuth(SCOPE, metadataUrl, { cache: 'no-store' });
      if (!metadataResponse.ok) {
        const text = await metadataResponse.text().catch(() => '');
        if (metadataResponse.status >= 500 && attempt === 0) { await sleep(300); continue; }
        return new Response(JSON.stringify({ error: `Upstream ${metadataResponse.status}: ${text}` }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        });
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
        return new Response(JSON.stringify({ error: `Upstream ${valuesResponse.status}: ${text}` }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        });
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
  return new Response(JSON.stringify({ error: (lastErr && lastErr.message) || 'Slab Stock fetch failed' }), {
    status: 502,
    headers: { 'Content-Type': 'application/json' },
  });
}