import { verifySession, readCookie } from '../_session.js';
import { resolveAccess } from '../_acl.js';
import { jsonResponse as reply, sameOrigin } from '../_http.js';

export const config = { runtime: 'edge' };

const NVIDIA_ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions';

// Verified live chat-capable free models returned by GET /v1/models for this key.
// Embed / guard / decision models are intentionally excluded.
const MODEL_POOL = [
  { id: 'nvidia/nemotron-3.5-lightning-30b-a3b', label: 'Nemotron 3.5 Lightning 30B', desc: 'Fast & sharp default' },
  { id: 'nvidia/nemotron-3.5-super-vl-120b-a12b', label: 'Nemotron 3.5 Super 120B', desc: 'Strong analysis' },
  { id: 'nvidia/nemotron-3-ultra-550b-a55b', label: 'Nemotron 3 Ultra 550B', desc: 'Deepest flagship' },
  { id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', label: 'Nemotron 3 Nano 30B Reasoning', desc: 'Reasoning model' },
  { id: 'qwen/qwen4-35b-a3b', label: 'Qwen 4 35B', desc: 'Strong multilingual & code' },
  { id: 'google/gemma-3-12b-it', label: 'Gemma 3 12B', desc: 'Clean concise answers' },
  { id: 'nvidia/nemotron-3.5-bolt-e4b', label: 'Nemotron 3.5 Bolt E4B', desc: 'Ultra-fast lightweight' },
  { id: 'google/gemma-3-4b-it', label: 'Gemma 3 4B', desc: 'Fastest fallback' },
];

const AUTO_MODEL_ID = 'auto';
const MAX_MESSAGES = 16;
const MAX_CHARS = 4000;
const MAX_FALLBACK_ATTEMPTS = 5;
const RATE_LIMIT = 24; // requests per user per minute
const RATE_WINDOW_MS = 60_000;

// Round-robin cursor & per-model health/cooldown state (in-memory, zero cost).
let rotationCursor = 0;
const modelCooldown = new Map(); // id -> { until, reason, lastUsed, uses, errors }
function statsFor(id) {
  let s = modelCooldown.get(id);
  if (!s) { s = { until: 0, reason: '', lastUsed: 0, uses: 0, errors: 0 }; modelCooldown.set(id, s); }
  return s;
}

function orderedCandidates(requestedModel) {
  const now = Date.now();
  if (requestedModel && requestedModel !== AUTO_MODEL_ID && MODEL_POOL.some((m) => m.id === requestedModel)) {
    const rest = MODEL_POOL.map((m) => m.id).filter((id) => id !== requestedModel);
    return [requestedModel, ...rest];
  }
  const n = MODEL_POOL.length;
  const rot = [];
  for (let i = 0; i < n; i++) {
    rot.push(MODEL_POOL[(rotationCursor + i) % n].id);
  }
  rotationCursor = (rotationCursor + 1) % n;
  // Prefer healthy models (not in cooldown), keeping round-robin order within each group.
  const healthy = rot.filter((id) => statsFor(id).until <= now);
  const cooling = rot.filter((id) => statsFor(id).until > now).sort((a, b) => statsFor(a).until - statsFor(b).until);
  return [...healthy, ...cooling];
}

function healthyCount() {
  const now = Date.now();
  return MODEL_POOL.filter((m) => statsFor(m.id).until <= now).length;
}

const SYSTEM_PROMPT = [
  'You are the Dashboard One AI Assistant for Jindal Steel Angul — Plate Mill PPC.',
  'Be concise, accurate, and practical. Use short bullet points or tables when helpful.',
  'You can help with plate weight/area calculations, steel PPC planning concepts, Excel formulas, scheduling logic, drafting emails/notes, and explaining Dashboard One tools (Order Status, Rake Planner, Auto-BTP, Plate Tracker, Truck Dashboard, PM Yard, Grade Clubbing, SMS Heat Planner, Thickness Tolerance, VDO Generator).',
  'Never invent live plant figures or claim direct access to SAP/databases; ask the user to paste data if calculations need specific rows.',
].join(' ');

const rateBuckets = new Map();
function checkRateLimit(email) {
  const now = Date.now();
  const key = String(email || 'anon').toLowerCase();
  let hits = (rateBuckets.get(key) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (hits.length >= RATE_LIMIT) {
    rateBuckets.set(key, hits);
    return { allowed: false, retryAfterSec: Math.ceil((RATE_WINDOW_MS - (now - hits[0])) / 1000) };
  }
  hits.push(now);
  rateBuckets.set(key, hits);
  if (rateBuckets.size > 500) {
    for (const [k, arr] of rateBuckets) {
      if (!arr.length || now - arr[arr.length - 1] > RATE_WINDOW_MS) rateBuckets.delete(k);
    }
  }
  return { allowed: true, remaining: RATE_LIMIT - hits.length };
}

function sanitizeMessages(input) {
  if (!Array.isArray(input)) return null;
  const out = [];
  for (const m of input.slice(-MAX_MESSAGES)) {
    if (!m || typeof m !== 'object') continue;
    const role = m.role === 'assistant' ? 'assistant' : (m.role === 'user' ? 'user' : null);
    if (!role) continue;
    const content = String(m.content || '').trim();
    if (!content) continue;
    out.push({ role, content: content.slice(0, MAX_CHARS) });
  }
  if (!out.length || out[out.length - 1].role !== 'user') return null;
  return out;
}

function shortLabel(id) {
  const hit = MODEL_POOL.find((m) => m.id === id);
  return hit ? hit.label : id.split('/').pop();
}

export default async function handler(req) {
  if (req.method === 'GET') {
    const session = await verifySession(readCookie(req, 'session'));
    if (!session) return reply({ error: 'Sign in required' }, 401);
    const configured = Boolean((process.env.NVIDIA_API_KEY || '').trim());
    return reply({
      configured,
      defaultModel: AUTO_MODEL_ID,
      models: [
        { id: AUTO_MODEL_ID, label: `Auto-Rotate (${MODEL_POOL.length} Free Models)`, desc: 'Cycles through healthy free models automatically' },
        ...MODEL_POOL,
      ],
      healthyModels: healthyCount(),
      totalModels: MODEL_POOL.length,
      rateLimitPerMin: RATE_LIMIT,
    });
  }

  if (req.method !== 'POST') return reply({ error: 'GET or POST required' }, 405);
  if (!sameOrigin(req)) return reply({ error: 'Same-origin request required' }, 403);

  const session = await verifySession(readCookie(req, 'session'));
  if (!session) return reply({ error: 'Please sign in with Google to use the AI Assistant.' }, 401);

  try {
    const { admin, user } = await resolveAccess(session.email);
    if (!admin && user?.status === 'blocked') {
      return reply({ error: 'Your account is blocked from using this tool.' }, 403);
    }
    if (!admin && user?.status !== 'approved') {
      return reply({ error: 'Your account needs approval before using the AI Assistant.' }, 403);
    }
  } catch {
    return reply({ error: 'Unable to verify account access right now.' }, 503);
  }

  const apiKey = (process.env.NVIDIA_API_KEY || '').trim();
  if (!apiKey) {
    return reply({ error: 'NVIDIA_API_KEY is not configured yet.', code: 'not_configured' }, 503);
  }

  const rate = checkRateLimit(session.email);
  if (!rate.allowed) {
    return reply({
      error: `Rate limit reached (${RATE_LIMIT}/min). Wait ${rate.retryAfterSec}s.`,
      code: 'rate_limited',
    }, 429);
  }

  let body;
  try { body = await req.json(); } catch { return reply({ error: 'Invalid JSON request body.' }, 400); }

  const messages = sanitizeMessages(body?.messages);
  if (!messages) return reply({ error: 'Provide a non-empty user message.' }, 400);

  const requestedModel = String(body?.model || AUTO_MODEL_ID).trim();
  const candidates = orderedCandidates(requestedModel).slice(0, MAX_FALLBACK_ATTEMPTS);
  const start = Date.now();
  let lastError = 'All free models are currently busy.';
  let lastStatus = 502;
  const tried = [];

  for (const model of candidates) {
    const st = statsFor(model);
    try {
      const upstream = await fetch(NVIDIA_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...messages],
          temperature: 0.4,
          top_p: 0.9,
          max_tokens: 1024,
          stream: false,
        }),
        signal: AbortSignal.timeout(22000),
      });

      const text = await upstream.text();
      let data = null;
      try { data = JSON.parse(text); } catch { /* non-JSON */ }

      if (upstream.status === 401) {
        return reply({ error: 'NVIDIA_API_KEY was rejected (HTTP 401). Please verify the key.', code: 'unauthorized' }, 502);
      }

      if (!upstream.ok) {
        st.errors += 1;
        lastStatus = upstream.status;
        lastError = data?.error?.message || data?.detail || data?.message || `HTTP ${upstream.status}`;
        // Cool down failed model so subsequent chats rotate straight past it.
        st.until = Date.now() + (upstream.status === 429 ? 90_000 : upstream.status === 404 ? 600_000 : 30_000);
        st.reason = String(upstream.status);
        tried.push(`${shortLabel(model)} (${upstream.status})`);
        continue;
      }

      const content = data?.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || !content.trim()) {
        st.errors += 1;
        st.until = Date.now() + 20_000;
        tried.push(`${shortLabel(model)} (empty)`);
        continue;
      }

      st.uses += 1;
      st.lastUsed = Date.now();
      st.until = 0;
      st.reason = '';

      return reply({
        reply: content,
        model,
        modelLabel: shortLabel(model),
        autoRotated: tried.length > 0 || requestedModel === AUTO_MODEL_ID,
        fallbackUsed: tried.length > 0,
        tried,
        healthyModels: healthyCount(),
        totalModels: MODEL_POOL.length,
        latencyMs: Date.now() - start,
        usage: data?.usage || null,
        remaining: rate.remaining,
      });
    } catch (e) {
      st.errors += 1;
      st.until = Date.now() + 30_000;
      lastError = e?.name === 'TimeoutError' ? 'Timed out' : 'Network error';
      tried.push(`${shortLabel(model)} (${lastError})`);
    }
  }

  return reply({
    error: `All tried models failed (${tried.join(' → ')}). Last error: ${lastError}`,
    code: 'all_models_failed',
    healthyModels: healthyCount(),
    totalModels: MODEL_POOL.length,
  }, lastStatus === 429 ? 429 : 502);
}
