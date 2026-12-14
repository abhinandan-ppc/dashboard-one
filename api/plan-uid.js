import { verifySession, readCookie } from './_session.js';
import { resolveAccess } from './_acl.js';
import { fetchWithSheetsAuth } from './_sheets-sa.js';
export const config = { runtime: 'edge' };

// "Plan UID Bot" sheet (Sheet1: A = UID, B = MODE), shared with the service account.
//   GET  → { modes: { <UID>: <MODE> } }          read the live plan, matched to EBTP's UID column
//   POST → { assignments: [{ uid, mode }] }      upsert planner assignments back into the sheet
const SPREADSHEET_ID = '1opi_f7IHAX3NPBT6C7vUxW7JMnGQIVaYTk81047j0lo';
const TAB = 'Sheet1';
const READ = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const WRITE = 'https://www.googleapis.com/auth/spreadsheets';
const MAX_WRITE = 2000;
const base = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}`;
const reply = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});
const sameOrigin = (req) => {
  const o = req.headers.get('origin');
  try { return !!o && new URL(o).host === req.headers.get('host'); } catch { return false; }
};
async function readRows(scope) {
  const res = await fetchWithSheetsAuth(scope, `${base}/values/${TAB}!A:B?valueRenderOption=FORMATTED_VALUE`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Sheets read failed (${res.status})`);
  return (await res.json()).values || [];
}

export default async function handler(req) {
  try {
    if (!['GET', 'POST'].includes(req.method)) return reply({ error: 'GET or POST required' }, 405);
    const session = await verifySession(readCookie(req, 'session'));
    if (!session) return reply({ error: 'Sign in required' }, 401);
    const { admin, user } = await resolveAccess(session.email);
    if (!admin && !(user?.status === 'approved' && (user.allPages || user.pages?.includes('Rake-Planner.html')))) {
      return reply({ error: 'Rake Planner access required' }, 403);
    }
    if (req.method === 'GET') {
      const modes = {};
      for (const [uid, mode] of (await readRows(READ)).slice(1)) {
        const k = String(uid ?? '').trim();
        if (k) modes[k] = String(mode ?? '').trim();
      }
      return reply({ modes });
    }
    if (!sameOrigin(req)) return reply({ error: 'Same-origin request required' }, 403);
    const input = await req.json();
    const list = Array.isArray(input.assignments) ? input.assignments : null;
    if (!list || !list.length || list.length > MAX_WRITE) return reply({ error: `assignments must be 1-${MAX_WRITE} items` }, 400);
    const clean = new Map();
    for (const a of list) {
      const uid = String(a?.uid ?? '').trim(), mode = String(a?.mode ?? '').trim();
      if (!/^\d{6,20}$/.test(uid) || !mode || mode.length > 60) return reply({ error: `Invalid assignment: ${uid}` }, 400);
      clean.set(uid, mode);
    }
    const rows = await readRows(WRITE);
    const rowOf = new Map();
    rows.forEach((r, i) => { if (i > 0) rowOf.set(String(r[0] ?? '').trim(), i + 1); });
    const updates = [], appends = [];
    for (const [uid, mode] of clean) {
      if (rowOf.has(uid)) updates.push({ range: `${TAB}!B${rowOf.get(uid)}`, values: [[mode]] });
      else appends.push([uid, mode]);
    }
    if (updates.length) {
      const r = await fetchWithSheetsAuth(WRITE, `${base}/values:batchUpdate`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: updates }),
      });
      if (!r.ok) return reply({ error: `Sheet update failed (${r.status}) — the service account needs Editor access` }, 502);
    }
    if (appends.length) {
      const r = await fetchWithSheetsAuth(WRITE, `${base}/values/${TAB}!A:B:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values: appends }),
      });
      if (!r.ok) return reply({ error: `Sheet append failed (${r.status}) — the service account needs Editor access` }, 502);
    }
    return reply({ updated: updates.length, appended: appends.length });
  } catch (e) {
    return reply({ error: String(e.message || e) }, 500);
  }
}
