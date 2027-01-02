export const config = { runtime: 'edge' };

import { verifySession, readCookie } from './_session.js';
import { resolveAccess, DEV_HOSTS } from './_acl.js';
import { fetchWithSheetsAuth, valuesToCsv } from './_sheets-sa.js';
import { put } from './_blob.js';
import { jsonResponse } from './_http.js';

// On-demand Balance Heat refresher endpoint for Casting Sequencer.
// - Grants ANY approved user with Casting-Sequencer.html (or Auto-BTP.html) access
//   permission to trigger ONLY the 'balance-heat-ws' scope via the Auto-BTP relay.
// - Pushes the resulting WS sheet (A:CL, 90 cols) to BALANCE HEAT's 'SAP' tab
//   (values only, leaving PIVOT and MES tabs untouched) and refreshes the Blob snapshot.

const SPREADSHEET_ID = '1GTkvWjV890lVIZWc4d-SEz-2plHzeanMuTf9Q8P7pVo';
const SHEET_NAME = 'SAP';
const MAX_COLS = 90; // A:CL
const WRITE_CHUNK_ROWS = 3000;
const DRIVE_META_SCOPE = 'https://www.googleapis.com/auth/drive.metadata.readonly';
const WRITE_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const BLOB_PATH = 'sheets/balance-heat.csv';
const BH_SCOPE = 'balance-heat-ws';

let canEditCache = { at: 0, value: null, email: '' };

function isLoopbackHost(hostname) {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]';
}

function isSameOriginPost(req) {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  const reqUrl = new URL(req.url);
  if (origin === reqUrl.origin) return true;
  try {
    const o = new URL(origin);
    if (isLoopbackHost(o.hostname) && isLoopbackHost(reqUrl.hostname)) return true;
  } catch {
    return false;
  }
  return false;
}

async function checkCanEditBalanceHeat() {
  const now = Date.now();
  if (canEditCache.value !== null && now - canEditCache.at < 60000) {
    return canEditCache;
  }
  const saEmail = process.env.SHEETS_SA_CLIENT_EMAIL || '';
  try {
    const url = `https://www.googleapis.com/drive/v3/files/${SPREADSHEET_ID}?fields=id,name,capabilities(canEdit)&supportsAllDrives=true`;
    const res = await fetchWithSheetsAuth(DRIVE_META_SCOPE, url, { cache: 'no-store' });
    if (!res.ok) {
      return { at: now, value: null, email: saEmail };
    }
    const data = await res.json();
    canEditCache = {
      at: now,
      value: Boolean(data?.capabilities?.canEdit),
      email: saEmail,
    };
    return canEditCache;
  } catch {
    return { at: now, value: null, email: saEmail };
  }
}

function validateWsRows(rows) {
  if (!Array.isArray(rows) || rows.length < 2) {
    return { ok: false, error: 'WS export has no data rows.' };
  }
  const header = Array.isArray(rows[0]) ? rows[0].map(v => String(v ?? '').trim().toLowerCase()) : [];
  const hasThickness = header.some(h => h === 'thickness');
  const hasWidth = header.some(h => h === 'width');
  const hasCastingGrade = header.some(h => h === 'casting grade');
  const hasBalanceQty = header.some(h => h === 'balance qty');
  if (!hasThickness || !hasWidth || (!hasCastingGrade && !hasBalanceQty)) {
    return {
      ok: false,
      error: 'WS header validation failed (expected Thickness, Width, Balance qty / Casting Grade).',
    };
  }
  return { ok: true };
}

function normalizeRow(row) {
  if (!Array.isArray(row)) return [];
  const out = row.length > MAX_COLS ? row.slice(0, MAX_COLS) : row.slice();
  for (let i = 0; i < out.length; i++) {
    const v = out[i];
    if (v === null || v === undefined) out[i] = '';
    else if (typeof v === 'number') out[i] = Number.isFinite(v) ? v : '';
    else if (typeof v === 'boolean') out[i] = v;
    else out[i] = String(v);
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return out;
}

async function readGzipJsonPayload(req) {
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (!bytes.length) throw new Error('Empty WS payload');
  const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (isGzip) {
    const ds = new DecompressionStream('gzip');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    const text = await new Response(stream).text();
    return JSON.parse(text);
  }
  const text = new TextDecoder('utf-8').decode(bytes);
  return JSON.parse(text);
}

async function pushRowsToSapTab(rawRows) {
  const cleanRows = rawRows.map(normalizeRow).filter(r => r.length > 0);
  const check = validateWsRows(cleanRows);
  if (!check.ok) {
    const err = new Error(check.error);
    err.status = 400;
    throw err;
  }

  const maxColSeen = cleanRows.reduce((m, r) => Math.max(m, r.length), 0);
  const saEmail = process.env.SHEETS_SA_CLIENT_EMAIL || 'dbone-327@...';

  // Clear A:CL only (keeps PIVOT and MES tabs completely untouched).
  const clearRange = `'${SHEET_NAME}'!A:CL`;
  const clearUrl = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/${encodeURIComponent(clearRange)}:clear`;
  const clearRes = await fetchWithSheetsAuth(WRITE_SCOPE, clearUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!clearRes.ok) {
    const bodyText = await clearRes.text().catch(() => '');
    if (clearRes.status === 403) {
      const err = new Error(
        `BALANCE HEAT is read-only for ${saEmail}. Share the sheet with Editor access and retry.`
      );
      err.status = 403;
      throw err;
    }
    const err = new Error(`Failed clearing SAP tab (${clearRes.status}): ${bodyText.slice(0, 200)}`);
    err.status = clearRes.status >= 400 && clearRes.status < 600 ? clearRes.status : 502;
    throw err;
  }

  // Write values in 3,000-row batches as RAW (preserves Excel serial dates & numeric precision).
  for (let startIdx = 0; startIdx < cleanRows.length; startIdx += WRITE_CHUNK_ROWS) {
    const slice = cleanRows.slice(startIdx, startIdx + WRITE_CHUNK_ROWS);
    const startRow = startIdx + 1;
    const endRow = startIdx + slice.length;
    const range = `'${SHEET_NAME}'!A${startRow}:CL${endRow}`;
    const putUrl =
      `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/` +
      `${encodeURIComponent(range)}?valueInputOption=RAW`;
    const putRes = await fetchWithSheetsAuth(WRITE_SCOPE, putUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ range, majorDimension: 'ROWS', values: slice }),
    });
    if (!putRes.ok) {
      const bodyText = await putRes.text().catch(() => '');
      const err = new Error(
        `Failed writing SAP rows ${startRow}-${endRow} (${putRes.status}): ${bodyText.slice(0, 200)}`
      );
      err.status = putRes.status >= 400 && putRes.status < 600 ? putRes.status : 502;
      throw err;
    }
  }

  // Refresh the private Vercel Blob CSV fallback snapshot if BLOB_READ_WRITE_TOKEN is configured.
  let blobUpdated = false;
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    try {
      await put(BLOB_PATH, valuesToCsv(cleanRows), {
        access: 'private',
        addRandomSuffix: false,
        contentType: 'text/csv; charset=utf-8',
      });
      blobUpdated = true;
    } catch {
      blobUpdated = false;
    }
  }

  return {
    ok: true,
    rowCount: cleanRows.length,
    colCount: maxColSeen,
    pushedAt: new Date().toISOString(),
    blobUpdated,
  };
}

function hasAclStoreConfigured() {
  return Boolean(
    process.env.BLOB_STORE_URL ||
    process.env.BLOB_STORE_TOKEN ||
    process.env.BLOB_READ_WRITE_TOKEN
  );
}

async function authorize(req) {
  const session = await verifySession(readCookie(req, 'session'));
  if (!session) return { error: jsonResponse({ error: 'Sign in required' }, 401) };
  const reqUrl = new URL(req.url);
  const hostname = (req.headers.get('x-forwarded-host') || req.headers.get('host') || reqUrl.host || '').split(',')[0].trim().split(':')[0];
  if (!hasAclStoreConfigured() && isLoopbackHost(hostname)) {
    return { session, admin: true, user: { status: 'approved', allPages: true } };
  }
  const { admin, user } = await resolveAccess(session.email);
  if (!admin && DEV_HOSTS.includes(hostname) && !user?.devAccess) {
    return { error: jsonResponse({ error: 'Development access required' }, 403) };
  }
  const hasSeqAccess = user?.status === 'approved' && (
    user.allPages || user.pages?.includes('Casting-Sequencer.html') || user.pages?.includes('Auto-BTP.html')
  );
  if (!admin && !hasSeqAccess) {
    return { error: jsonResponse({ error: 'Casting Sequencer access required' }, 403) };
  }
  return { session, admin, user };
}

async function proxyRelay(method, bodyObj) {
  const origin = process.env.AUTOMATION_RELAY_URL;
  const secret = process.env.AUTOMATION_RELAY_SECRET;
  if (!origin || !secret) {
    return { configured: false, status: 503, data: { error: 'Automation relay is not configured in this environment.' } };
  }
  const res = await fetch(new URL('/control', origin), {
    method,
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
    },
    body: method === 'POST' ? JSON.stringify(bodyObj) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return {
      configured: true,
      origin,
      status: 502,
      data: { error: `Automation relay returned HTTP ${res.status}.` },
    };
  }
  return { configured: true, origin, status: res.status, data };
}

export default async function handler(req) {
  const auth = await authorize(req);
  if (auth.error) return auth.error;

  const url = new URL(req.url);
  const action = (url.searchParams.get('action') || '').trim();

  if (req.method === 'GET') {
    const editInfo = await checkCanEditBalanceHeat();
    const relayUrl = process.env.AUTOMATION_RELAY_URL;
    const relaySecret = process.env.AUTOMATION_RELAY_SECRET;
    if (!relayUrl || !relaySecret) {
      return jsonResponse({
        relayConfigured: false,
        canEdit: editInfo.value,
        serviceAccount: editInfo.email,
        scope: BH_SCOPE,
        machines: [],
        run: null,
        message: 'Automation relay is not configured here (AUTOMATION_RELAY_URL / AUTOMATION_RELAY_SECRET).',
      });
    }
    try {
      const r = await proxyRelay('GET');
      return jsonResponse({
        relayConfigured: true,
        relay: r.origin,
        canEdit: editInfo.value,
        serviceAccount: editInfo.email,
        scope: BH_SCOPE,
        ...r.data,
      }, r.status);
    } catch (e) {
      return jsonResponse({
        relayConfigured: true,
        canEdit: editInfo.value,
        serviceAccount: editInfo.email,
        scope: BH_SCOPE,
        error: e?.name === 'TimeoutError'
          ? 'Dashboard request to automation relay timed out.'
          : 'Could not reach the automation relay.',
      }, 503);
    }
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }
  if (!isSameOriginPost(req)) {
    return jsonResponse({ error: 'Invalid origin' }, 403);
  }

  // Raw gzipped or JSON WS upload -> clear & rewrite BALANCE HEAT 'SAP'!A:CL
  if (action === 'push') {
    try {
      const payload = await readGzipJsonPayload(req);
      const rows = Array.isArray(payload) ? payload : payload?.rows;
      const result = await pushRowsToSapTab(rows);
      canEditCache = { at: Date.now(), value: true, email: process.env.SHEETS_SA_CLIENT_EMAIL || '' };
      return jsonResponse(result);
    } catch (err) {
      const status = Number(err?.status) || 400;
      return jsonResponse({ error: String(err?.message || 'Push failed') }, status);
    }
  }

  // Relay actions (strictly scoped to balance-heat-ws for Casting Sequencer users)
  let body;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }
  const reqAction = String(body?.action || action || '').trim();

  if (reqAction === 'ticket') {
    try {
      const r = await proxyRelay('POST', { action: 'ticket', requestedBy: auth.session.email });
      return jsonResponse({ ...r.data, relay: r.origin, admin: auth.admin }, r.status);
    } catch {
      return jsonResponse({ error: 'Could not get relay ticket.' }, 503);
    }
  }

  if (reqAction === 'run') {
    const pcId = body?.pcId ? String(body.pcId) : undefined;
    const account = String(body?.account || '').trim();
    if (!account) return jsonResponse({ error: 'Select an SAP account.' }, 400);
    const id = String(body?.id || `bhws-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 90);
    const year = new Date().getFullYear();
    const relayBody = {
      action: 'run',
      id,
      scope: BH_SCOPE, // Strictly enforced server-side
      account,
      pcId,
      years: [year],
      resume: false,
      abandon: Boolean(body?.abandon),
      requestedBy: auth.session.email,
    };
    try {
      const r = await proxyRelay('POST', relayBody);
      return jsonResponse({ ...r.data, relay: r.origin, requestedScope: BH_SCOPE }, r.status);
    } catch {
      return jsonResponse({ error: 'Could not reach the automation relay to start Balance Heat refresh.' }, 503);
    }
  }

  if (reqAction === 'stop') {
    // Allow Casting Sequencer users to stop ONLY a balance-heat-ws run unless they also have Auto-BTP access.
    const hasAutoBtp = auth.admin || auth.user?.pages?.includes('Auto-BTP.html');
    if (!hasAutoBtp) {
      try {
        const st = await proxyRelay('GET');
        if (st.data?.run && st.data.run.scope && st.data.run.scope !== BH_SCOPE) {
          return jsonResponse({ error: 'Active run is not a Balance Heat refresh; stop it from Auto BTP.' }, 403);
        }
      } catch {
        return jsonResponse({ error: 'Could not verify active run scope.' }, 503);
      }
    }
    try {
      const r = await proxyRelay('POST', { action: 'stop', runId: body?.runId, requestedBy: auth.session.email });
      return jsonResponse({ ...r.data, relay: r.origin }, r.status);
    } catch {
      return jsonResponse({ error: 'Could not stop the active run.' }, 503);
    }
  }

  return jsonResponse({ error: `Unknown action: ${reqAction || '(none)'}` }, 400);
}
