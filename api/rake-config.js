import { verifySession, readCookie } from './_session.js';
import { resolveAccess } from './_acl.js';
import { get, put } from './_blob.js';
export const config = { runtime: 'edge' };

// Shared Rake Planner settings (separate from the access registry):
//   dormant — sidings switched off by an admin; their orders re-route to the nearest active siding.
// Anyone with Rake Planner access may read; only admins may write.
const PATH = 'rake-config/v1.json';
const reply = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});
async function read() {
  const res = await get(PATH, { fresh: true });
  if (!res) return { dormant: [] };
  try { return await new Response(res.body).json(); } catch { return { dormant: [] }; }
}
const sameOrigin = (req) => {
  const o = req.headers.get('origin');
  try { return !!o && new URL(o).host === req.headers.get('host'); } catch { return false; }
};

export default async function handler(req) {
  try {
    if (!['GET', 'POST'].includes(req.method)) return reply({ error: 'GET or POST required' }, 405);
    const session = await verifySession(readCookie(req, 'session'));
    if (!session) return reply({ error: 'Sign in required' }, 401);
    const { admin, user } = await resolveAccess(session.email);
    if (!admin && !(user?.status === 'approved' && (user.allPages || user.pages?.includes('Rake-Planner.html')))) {
      return reply({ error: 'Rake Planner access required' }, 403);
    }
    const cfg = await read();
    if (req.method === 'GET') return reply({ dormant: cfg.dormant || [], admin: !!admin });
    if (!admin) return reply({ error: 'Admin only' }, 403);
    if (!sameOrigin(req)) return reply({ error: 'Same-origin request required' }, 403);
    const input = await req.json();
    const list = Array.isArray(input.dormant) ? input.dormant : null;
    if (!list || list.length > 500 || list.some((s) => typeof s !== 'string' || !s || s.length > 60)) {
      return reply({ error: 'dormant must be a list of siding codes' }, 400);
    }
    const next = { ...cfg, dormant: [...new Set(list)].sort(), updatedAt: new Date().toISOString(), updatedBy: session.email };
    await put(PATH, JSON.stringify(next), { contentType: 'application/json' });
    return reply({ dormant: next.dormant, admin: true });
  } catch (e) {
    return reply({ error: String(e.message || e) }, 500);
  }
}
