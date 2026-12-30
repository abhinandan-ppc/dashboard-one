import { get, put } from './_blob.js';

const AUDIT_KEY = 'admin/_audit.json';
const MAX_EVENTS = 150;

export async function recordAudit({ actor, action, target = '', detail = '' }) {
  try {
    let events = [];
    try {
      const res = await get(AUDIT_KEY, { fresh: true });
      if (res) {
        const j = JSON.parse(await new Response(res.body).text());
        if (Array.isArray(j?.events)) events = j.events;
      }
    } catch { /* fresh log */ }
    events.unshift({
      ts: Date.now(),
      actor: String(actor || 'system').slice(0, 80),
      action: String(action || 'event').slice(0, 48),
      target: String(target || '').slice(0, 80),
      detail: String(detail || '').slice(0, 160),
    });
    if (events.length > MAX_EVENTS) events.length = MAX_EVENTS;
    await put(AUDIT_KEY, JSON.stringify({ v: 1, updatedAt: new Date().toISOString(), events }), { contentType: 'application/json' });
  } catch { /* non-fatal */ }
}

export async function readAudit(limit = 60) {
  try {
    const res = await get(AUDIT_KEY, { fresh: false });
    if (!res) return [];
    const j = JSON.parse(await new Response(res.body).text());
    return Array.isArray(j?.events) ? j.events.slice(0, limit) : [];
  } catch {
    return [];
  }
}
