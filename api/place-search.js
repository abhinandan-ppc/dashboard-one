import { verifySession, readCookie } from './_session.js';
export const config = { runtime: 'edge' };

// Server-side place search for the Rake Planner map. Browsers on locked-down
// networks cannot reach Photon/Nominatim directly; the server can. Photon first
// (free, keyless, search-as-you-type friendly), Nominatim as fallback.
const reply = (body, status = 200, cache = 'no-store') => Response.json(body, { status, headers: { 'Cache-Control': cache } });
const UA = { 'User-Agent': 'Dashboard-One-RakePlanner/1.0 (https://pmppc.vercel.app)', Accept: 'application/json' };
const ok = h => h.label && Number.isFinite(h.lat) && Number.isFinite(h.lng);

async function photon(q, limit) {
  const r = await fetch(`https://photon.komoot.io/api/?lang=en&limit=${limit}&q=${encodeURIComponent(q)}`, { headers: UA, signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error('photon ' + r.status);
  return ((await r.json()).features || []).map(f => {
    const p = f.properties || {};
    return { label: [...new Set([p.name, p.city || p.county, p.state, p.country].filter(Boolean))].slice(0, 3).join(', '), lat: f.geometry?.coordinates?.[1], lng: f.geometry?.coordinates?.[0] };
  }).filter(ok);
}
async function nominatim(q, limit) {
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=${limit}&q=${encodeURIComponent(q)}`, { headers: UA, signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error('nominatim ' + r.status);
  return (await r.json()).map(h => ({ label: String(h.display_name).split(',').slice(0, 3).join(','), lat: parseFloat(h.lat), lng: parseFloat(h.lon) })).filter(ok);
}
export default async function handler(req) {
  if (req.method !== 'GET') return reply({ error: 'GET required' }, 405);
  if (!(await verifySession(readCookie(req, 'session')))) return reply({ error: 'Sign in required' }, 401);
  const u = new URL(req.url), q = (u.searchParams.get('q') || '').trim().slice(0, 120);
  const limit = Math.min(Math.max(parseInt(u.searchParams.get('limit')) || 5, 1), 8);
  if (q.length < 2) return reply({ results: [] });
  for (const search of [photon, nominatim]) {
    try { return reply({ results: await search(q, limit) }, 200, 'private, max-age=3600'); } catch { /* try next provider */ }
  }
  return reply({ error: 'Place search unavailable' }, 502);
}
