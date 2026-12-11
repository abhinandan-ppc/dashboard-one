// Vercel Cron: daily (see vercel.json), fetches each live sheet
// through the shared service-account auth and writes a snapshot to Vercel
// Blob. The live proxies (zstk, slab-stock, balance-heat, ebtp, autobtr) fall
// back to these snapshots when the Sheets/Drive API / service-account fetch
// fails, so an auth outage never leaves the dashboard stuck on "Syncing…".
//
// Required env var: BLOB_READ_WRITE_TOKEN (Vercel Blob, read+write).
export const config = { runtime: 'edge' };

import { put } from './_blob.js';
import { fetchWithSheetsAuth, valuesToCsv } from './_sheets-sa.js';
import { fetchZstkValues } from './_zstk-columns.js';

const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// One entry per synced sheet. Each entry mirrors the range/params its live
// proxy uses, and the stored payload matches exactly what the proxy returns
// (JSON { values } or CSV text) so fallback is transparent to callers.
const SHEETS = [
  {
    id: 'zstk',
    pathname: 'sheets/zstk.json',
    contentType: 'application/json',
    spreadsheetId: '1KP7GV1jcbKFrXUH5_ZjraQM5231nhs7yrkJyuJ2Dq5I',
    sheetName: 'ZSTK_LIVE_TEMP',
    range: 'A:Z',
    query: 'valueRenderOption=UNFORMATTED_VALUE&fields=values',
    csv: false,
  },
  {
    id: 'balance-heat',
    pathname: 'sheets/balance-heat.csv',
    contentType: 'text/csv; charset=utf-8',
    spreadsheetId: '1GTkvWjV890lVIZWc4d-SEz-2plHzeanMuTf9Q8P7pVo',
    sheetName: 'SAP',
    query: 'valueRenderOption=UNFORMATTED_VALUE',
    csv: true,
  },
  {
    id: 'slab-stock',
    pathname: 'sheets/slab-stock.json',
    contentType: 'application/json',
    spreadsheetId: '1fYUhWU6mOetaY3Z6yC5pdbCuF_Nvkm0xWKHuIOgvU0o',
    sheetId: 0,
    needsMetadata: true,
    query: 'valueRenderOption=UNFORMATTED_VALUE',
    csv: false,
  },
  {
    id: 'ebtp',
    pathname: 'sheets/ebtp.csv',
    contentType: 'text/csv; charset=utf-8',
    spreadsheetId: '1mIoA3R9LCUozGBLx4okQoQYWHjZD4tDf-OFM9m6OsQU',
    sheetName: 'LIVE',
    query: 'valueRenderOption=UNFORMATTED_VALUE',
    csv: true,
  },
  {
    id: 'autobtr',
    pathname: 'sheets/autobtr.xlsx',
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    drive: true,
    fileId: '1mY8UlWqgTSZku0GYcrDRDzPb5XL7tf-v',
    scope: DRIVE_SCOPE,
    binary: true,
    csv: false,
  },
];

async function fetchWithRetries(fetchFn, tries = 3) {
  let lastErr;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      return await fetchFn();
    } catch (e) {
      lastErr = e;
      if (attempt < tries - 1) await sleep(500 * (attempt + 1));
    }
  }
  throw lastErr;
}

async function syncSheet(sheet) {
  if (sheet.id === 'zstk') {
    const values = await fetchWithRetries(fetchZstkValues);
    await put(sheet.pathname, JSON.stringify({ values }), { access: 'private', addRandomSuffix: false, contentType: sheet.contentType });
    return values.length;
  }
  let url;
  const scope = sheet.scope || SCOPE;

  if (sheet.drive) {
    // Drive API binary export (AutoBTR .xlsx) — not a native Google Sheet.
    url = `https://www.googleapis.com/drive/v3/files/${sheet.fileId}?alt=media`;
  } else if (sheet.needsMetadata) {
    // Slab Stock addresses its tab by numeric sheetId; resolve the title first.
    const metaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${sheet.spreadsheetId}?fields=sheets.properties(sheetId,title)`;
    const meta = await fetchWithRetries(() => fetchWithSheetsAuth(SCOPE, metaUrl, { cache: 'no-store' }));
    if (!meta.ok) throw new Error(`sheet metadata ${meta.status}`);
    const md = await meta.json();
    const tab = (md.sheets || []).find((s) => s.properties?.sheetId === sheet.sheetId);
    if (!tab) throw new Error(`sheet tab ${sheet.sheetId} not found`);
    const title = String(tab.properties.title).replace(/'/g, "''");
    url = `https://sheets.googleapis.com/v4/spreadsheets/${sheet.spreadsheetId}/values/${encodeURIComponent(`'${title}'`)}?${sheet.query}`;
  } else {
    const range = sheet.range ?? sheet.sheetName;
    url = `https://sheets.googleapis.com/v4/spreadsheets/${sheet.spreadsheetId}/values/${encodeURIComponent(range)}?${sheet.query}`;
  }

  const res = await fetchWithRetries(() => fetchWithSheetsAuth(scope, url, { cache: 'no-store' }));
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`upstream ${res.status}: ${text}`);
  }

  let body;
  let rows;
  if (sheet.binary) {
    body = await res.arrayBuffer();
    rows = body ? body.byteLength : 0;
  } else {
    const data = await res.json();
    // Store CSV for text consumers, raw { values } JSON for JSON consumers —
    // exactly what the corresponding proxy returns on a live hit.
    body = sheet.csv ? valuesToCsv(data.values || []) : JSON.stringify({ values: data.values || [] });
    rows = (data.values || []).length;
  }

  // addRandomSuffix: false so repeated runs overwrite the same snapshot.
  await put(sheet.pathname, body, {
    access: 'private',
    addRandomSuffix: false,
    contentType: sheet.contentType,
  });
  return rows;
}

export default async function handler(req) {
  // Vercel Cron and the GitHub Actions schedule both send Authorization: Bearer $CRON_SECRET.
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return new Response('Unauthorized', { status: 401 });
  }
  // ?id=zstk syncs one sheet. All five in one invocation exceed the Edge response
  // deadline (~25s), so the GitHub workflow calls this once per sheet. No id = all.
  const only = new URL(req.url).searchParams.get('id');
  const targets = only ? SHEETS.filter((s) => s.id === only) : SHEETS;
  if (!targets.length) return new Response('Unknown sheet id', { status: 400 });
  // Edge must start responding within ~25s; ZSTK alone can take longer. Stream a leading
  // space immediately, then the JSON result once every sync finishes (status is always 200 —
  // callers must check "ok" in the body).
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      controller.enqueue(enc.encode(' '));
      const results = await Promise.all(
        targets.map((sheet) =>
          syncSheet(sheet).then((rows) => ({ id: sheet.id, ok: true, rows }))
            .catch((e) => ({ id: sheet.id, ok: false, error: String(e && e.message || e) })),
        )
      );
      controller.enqueue(enc.encode(JSON.stringify({ syncedAt: new Date().toISOString(), results })));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}
