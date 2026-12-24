import { verifySession, readCookie } from './_session.js';
import { resolveAccess } from './_acl.js';
import { get, put } from './_blob.js';
export const config = { runtime: 'edge' };

// Monthly rail-freight tables (parsed client-side from "Rail Freight.xlsx").
//   freight/index.json        -> { versions:[{effective,uploadedAt,uploadedBy,sidings,rows}], active }
//   freight/<effective>.json  -> { rates }
// GET: anyone with Rake Planner access receives the active month's rates + the history list.
// POST (admin, same-origin): { effective:'YYYY-MM-DD', rates } uploads a month; { activate:'YYYY-MM-DD' } switches the active month.
// With no explicit activation the active month is the latest effective date on or before today.
const IDX = 'freight/index.json';
const reply = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});
const readJson = async (path, fb) => {
  const res = await get(path, { fresh: true });
  if (!res) return fb;
  try { return await new Response(res.body).json(); } catch { return fb; }
};
const sameOrigin = (req) => {
  const o = req.headers.get('origin');
  try { return !!o && new URL(o).host === req.headers.get('host'); } catch { return false; }
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const num = (v) => v == null || (typeof v === 'number' && Number.isFinite(v));
function valid(rates) {
  const codes = Object.keys(rates || {});
  if (!codes.length || codes.length > 400) return false;
  return codes.every((c) => {
    const f = rates[c];
    return /^[A-Z0-9/() .&-]{1,40}$/.test(c) && f && typeof f === 'object' &&
      ['rateN', 'handN', 'rateO', 'handO'].every((k) => num(f[k])) &&
      ['destN', 'destO'].every((k) => f[k] == null || (typeof f[k] === 'object' && Object.values(f[k]).every((x) => typeof x === 'number' && Number.isFinite(x))));
  });
}
function pickActive(idx) {
  const vs = idx.versions || [];
  if (idx.active && vs.some((v) => v.effective === idx.active)) return idx.active;
  const today = new Date().toISOString().slice(0, 10);
  return vs.map((v) => v.effective).filter((e) => e <= today).sort().pop() || null;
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
    const idx = await readJson(IDX, { versions: [] });
    const out = async () => {
      const active = pickActive(idx);
      const rates = active ? (await readJson(`freight/${active}.json`, null))?.rates || null : null;
      return { admin: !!admin, active, versions: [...(idx.versions || [])].sort((a, b) => b.effective.localeCompare(a.effective)), rates };
    };
    if (req.method === 'GET') return reply(await out());
    if (!admin) return reply({ error: 'Admin only' }, 403);
    if (!sameOrigin(req)) return reply({ error: 'Same-origin request required' }, 403);
    const input = await req.json();
    if (input.activate) {
      if (!(idx.versions || []).some((v) => v.effective === input.activate)) return reply({ error: 'Unknown month' }, 400);
      idx.active = input.activate;
    } else {
      if (!DATE.test(input.effective || '') || !valid(input.rates)) return reply({ error: 'effective (YYYY-MM-DD) and valid rates required' }, 400);
      await put(`freight/${input.effective}.json`, JSON.stringify({ rates: input.rates }), { contentType: 'application/json' });
      const meta = { effective: input.effective, uploadedAt: new Date().toISOString(), uploadedBy: session.email, sidings: Object.keys(input.rates).length, rows: Number(input.rows) || 0 };
      idx.versions = [...(idx.versions || []).filter((v) => v.effective !== input.effective), meta];
      idx.active = input.effective; // a fresh upload becomes the active month
    }
    await put(IDX, JSON.stringify(idx), { contentType: 'application/json' });
    return reply(await out());
  } catch (e) {
    return reply({ error: String(e.message || e) }, 500);
  }
}
