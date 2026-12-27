import { verifySession, readCookie } from '../_session.js';
import { resolveAccess } from '../_acl.js';
import { jsonResponse as reply, sameOrigin } from '../_http.js';

export const config = { runtime: 'edge' };

const NVIDIA_ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions';

const ALLOWED_MODELS = [
  { id: 'nvidia/llama-3.1-nemotron-70b-instruct', label: 'Nemotron 70B Instruct', desc: 'Balanced reasoning & chat' },
  { id: 'nvidia/llama-3.3-nemotron-super-49b-v1', label: 'Nemotron Super 49B', desc: 'Fast & strong analysis' },
  { id: 'nvidia/nemotron-mini-4b-instruct', label: 'Nemotron Mini 4B', desc: 'Fastest lightweight replies' },
];

const DEFAULT_MODEL = (process.env.NVIDIA_MODEL || ALLOWED_MODELS[0].id).trim();
const MAX_MESSAGES = 16;
const MAX_CHARS = 4000;
const RATE_LIMIT = 20; // requests per user per minute
const RATE_WINDOW_MS = 60_000;

const SYSTEM_PROMPT = [
  'You are the Dashboard One AI Assistant for Jindal Steel Angul — Plate Mill PPC.',
  'Be concise, accurate, and practical. Use short bullet points or tables when helpful.',
  'You can help with plate weight/area calculations, steel PPC planning concepts, Excel formulas, scheduling logic, drafting emails/notes, and explaining Dashboard One tools (Order Status, Rake Planner, Auto-BTP, Plate Tracker, Truck Dashboard, PM Yard, Grade Clubbing, SMS Heat Planner, Thickness Tolerance, VDO Generator).',
  'Never invent live plant figures or claim direct access to SAP/databases; ask the user to paste data if calculations need specific rows.',
].join(' ');

// Lightweight in-memory sliding-window rate limiter per signed-in email.
const rateBuckets = new Map();
function checkRateLimit(email) {
  const now = Date.now();
  const key = String(email || 'anon').toLowerCase();
  let hits = rateBuckets.get(key) || [];
  hits = hits.filter((t) => now - t < RATE_WINDOW_MS);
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

export default async function handler(req) {
  // GET: lightweight readiness & model list (never exposes any secret).
  if (req.method === 'GET') {
    const session = await verifySession(readCookie(req, 'session'));
    if (!session) return reply({ error: 'Sign in required' }, 401);
    const configured = Boolean((process.env.NVIDIA_API_KEY || '').trim());
    const models = ALLOWED_MODELS.some((m) => m.id === DEFAULT_MODEL)
      ? ALLOWED_MODELS
      : [{ id: DEFAULT_MODEL, label: DEFAULT_MODEL.split('/').pop(), desc: 'Configured default' }, ...ALLOWED_MODELS];
    return reply({
      configured,
      defaultModel: DEFAULT_MODEL,
      models,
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
    return reply({
      error: 'NVIDIA_API_KEY is not configured yet on this deployment. Add it in server environment variables to activate the chatbot.',
      code: 'not_configured',
    }, 503);
  }

  const rate = checkRateLimit(session.email);
  if (!rate.allowed) {
    return reply({
      error: `Rate limit reached (${RATE_LIMIT}/min). Please wait ${rate.retryAfterSec}s before sending another message.`,
      code: 'rate_limited',
    }, 429);
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return reply({ error: 'Invalid JSON request body.' }, 400);
  }

  const messages = sanitizeMessages(body?.messages);
  if (!messages) {
    return reply({ error: 'Provide a non-empty user message.' }, 400);
  }

  const requestedModel = String(body?.model || DEFAULT_MODEL).trim();
  const model = (requestedModel === DEFAULT_MODEL || ALLOWED_MODELS.some((m) => m.id === requestedModel))
    ? requestedModel
    : DEFAULT_MODEL;

  const start = Date.now();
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
      signal: AbortSignal.timeout(30000),
    });

    const latencyMs = Date.now() - start;
    const text = await upstream.text();
    let data;
    try { data = JSON.parse(text); } catch { data = null; }

    if (!upstream.ok) {
      const msg = data?.error?.message || data?.detail || data?.message || `NVIDIA API returned HTTP ${upstream.status}`;
      return reply({
        error: upstream.status === 401
          ? 'NVIDIA_API_KEY was rejected (HTTP 401). Please verify the key.'
          : upstream.status === 429
            ? 'NVIDIA free API rate limit reached. Please retry in a few seconds.'
            : msg,
        code: 'upstream_error',
        status: upstream.status,
      }, upstream.status === 429 ? 429 : 502);
    }

    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      return reply({ error: 'Model returned an empty response. Try rephrasing or switching models.' }, 502);
    }

    return reply({
      reply: content,
      model: data?.model || model,
      latencyMs,
      usage: data?.usage || null,
      remaining: rate.remaining,
    });
  } catch (e) {
    return reply({
      error: e?.name === 'TimeoutError'
        ? 'The AI model timed out (>30s). Try a shorter prompt or Nemotron Mini 4B.'
        : 'Could not reach NVIDIA API. Please retry shortly.',
      code: 'network_error',
    }, 504);
  }
}
