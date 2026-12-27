import { verifySession, readCookie } from '../_session.js';
import { resolveAccess } from '../_acl.js';
import { get, put } from '../_blob.js';
import { jsonResponse as reply, sameOrigin } from '../_http.js';

export const config = { runtime: 'edge' };

const NVIDIA_ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions';
const VISION_MODEL_ID = 'nvidia/nemotron-3.5-super-vl-120b-a12b';

const MODEL_POOL = [
  { id: 'nvidia/nemotron-3.5-lightning-30b-a3b', label: 'Nemotron 3.5 Lightning 30B', desc: 'Fast & sharp default' },
  { id: 'nvidia/nemotron-3.5-super-vl-120b-a12b', label: 'Nemotron 3.5 Super 120B (Vision)', desc: 'Strong analysis + images' },
  { id: 'nvidia/nemotron-3-ultra-550b-a55b', label: 'Nemotron 3 Ultra 550B', desc: 'Deepest flagship' },
  { id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', label: 'Nemotron 3 Nano 30B Reasoning', desc: 'Reasoning model' },
  { id: 'qwen/qwen4-35b-a3b', label: 'Qwen 4 35B', desc: 'Strong multilingual & code' },
  { id: 'google/gemma-3-12b-it', label: 'Gemma 3 12B', desc: 'Clean concise answers' },
  { id: 'nvidia/nemotron-3.5-bolt-e4b', label: 'Nemotron 3.5 Bolt E4B', desc: 'Ultra-fast lightweight' },
  { id: 'google/gemma-3-4b-it', label: 'Gemma 3 4B', desc: 'Fastest fallback' },
];

const AUTO_MODEL_ID = 'auto';
const MAX_MESSAGES = 16;
const MAX_SAVED_MESSAGES = 40;
const MAX_CHARS = 8000;
const MAX_MEDIA_PER_MSG = 3;
const MAX_FULL_DATA_URL_LEN = 1_400_000; // ~1 MB base64 image payload cap
const MAX_THUMB_LEN = 36_000; // tiny compressed thumbnail for D1
const MAX_FALLBACK_ATTEMPTS = 5;
const RATE_LIMIT = 24;
const RATE_WINDOW_MS = 60_000;

let rotationCursor = 0;
const modelCooldown = new Map();
function statsFor(id) {
  let s = modelCooldown.get(id);
  if (!s) { s = { until: 0, reason: '', lastUsed: 0, uses: 0, errors: 0 }; modelCooldown.set(id, s); }
  return s;
}

function orderedCandidates(requestedModel, hasImages) {
  const now = Date.now();
  if (hasImages) {
    // Route images straight to the verified vision-capable model first.
    const rest = MODEL_POOL.map((m) => m.id).filter((id) => id !== VISION_MODEL_ID);
    return [VISION_MODEL_ID, ...rest];
  }
  if (requestedModel && requestedModel !== AUTO_MODEL_ID && MODEL_POOL.some((m) => m.id === requestedModel)) {
    const rest = MODEL_POOL.map((m) => m.id).filter((id) => id !== requestedModel);
    return [requestedModel, ...rest];
  }
  const n = MODEL_POOL.length;
  const rot = [];
  for (let i = 0; i < n; i++) rot.push(MODEL_POOL[(rotationCursor + i) % n].id);
  rotationCursor = (rotationCursor + 1) % n;
  const healthy = rot.filter((id) => statsFor(id).until <= now);
  const cooling = rot.filter((id) => statsFor(id).until > now).sort((a, b) => statsFor(a).until - statsFor(b).until);
  return [...healthy, ...cooling];
}

function healthyCount() {
  const now = Date.now();
  return MODEL_POOL.filter((m) => statsFor(m.id).until <= now).length;
}

function shortLabel(id) {
  const hit = MODEL_POOL.find((m) => m.id === id);
  return hit ? hit.label : id.split('/').pop();
}

const SYSTEM_PROMPT = [
  'You are the Dashboard One AI Assistant for Jindal Steel Angul — Plate Mill PPC.',
  'Be concise, accurate, and practical. Use short bullet points, code blocks, or compact tables when helpful.',
  'You can help with plate weight/area calculations, images/screenshots/tables uploaded by the user, Excel formulas, CSV analysis, PPC planning concepts, and Dashboard One tools.',
  'Never invent live plant figures or claim direct access to SAP/databases.',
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

// ── Compressed per-user history in Cloudflare D1 (gzip + base64) ──
async function historyKeyFor(email) {
  const bytes = new TextEncoder().encode(String(email || '').trim().toLowerCase());
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const hex = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 24);
  return `ai-chat/${hex}.json`;
}

function bytesToB64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}
function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function compressHistory(messages) {
  const raw = JSON.stringify({ v: 1, messages: messages.slice(-MAX_SAVED_MESSAGES), updatedAt: new Date().toISOString() });
  if (typeof CompressionStream === 'function') {
    const cs = new CompressionStream('gzip');
    const writer = cs.writable.getWriter();
    writer.write(new TextEncoder().encode(raw));
    writer.close();
    const buf = new Uint8Array(await new Response(cs.readable).arrayBuffer());
    return JSON.stringify({ enc: 'gzip-b64', rawBytes: raw.length, storedBytes: buf.length, d: bytesToB64(buf) });
  }
  return raw;
}

async function decompressHistory(text) {
  const env = JSON.parse(text);
  if (env?.enc === 'gzip-b64' && typeof env.d === 'string' && typeof DecompressionStream === 'function') {
    const ds = new DecompressionStream('gzip');
    const writer = ds.writable.getWriter();
    writer.write(b64ToBytes(env.d));
    writer.close();
    const decoded = await new Response(ds.readable).text();
    const inner = JSON.parse(decoded);
    return { messages: Array.isArray(inner.messages) ? inner.messages : [], rawBytes: env.rawBytes || decoded.length, storedBytes: env.storedBytes || text.length, updatedAt: inner.updatedAt || null };
  }
  return { messages: Array.isArray(env.messages) ? env.messages : [], rawBytes: text.length, storedBytes: text.length, updatedAt: env.updatedAt || null };
}

async function readCloudHistory(email) {
  try {
    const key = await historyKeyFor(email);
    const res = await get(key, { fresh: true });
    if (!res) return { messages: [], rawBytes: 0, storedBytes: 0, updatedAt: null };
    const text = await new Response(res.body).text();
    return await decompressHistory(text);
  } catch {
    return { messages: [], rawBytes: 0, storedBytes: 0, updatedAt: null };
  }
}

async function writeCloudHistory(email, messages) {
  try {
    const key = await historyKeyFor(email);
    const payload = await compressHistory(messages);
    await put(key, payload, { contentType: 'application/json' });
    const p = JSON.parse(payload);
    return { synced: true, rawBytes: p.rawBytes || payload.length, storedBytes: p.storedBytes || payload.length };
  } catch {
    return { synced: false };
  }
}

function sanitizeMediaItem(item) {
  if (!item || typeof item !== 'object') return null;
  const name = String(item.name || 'attachment').slice(0, 80);
  const kind = item.kind === 'image' ? 'image' : 'file';
  if (kind === 'image') {
    const thumb = typeof item.thumb === 'string' && item.thumb.startsWith('data:image/') && item.thumb.length <= MAX_THUMB_LEN ? item.thumb : null;
    const dataUrl = typeof item.dataUrl === 'string' && item.dataUrl.startsWith('data:image/') && item.dataUrl.length <= MAX_FULL_DATA_URL_LEN ? item.dataUrl : null;
    if (!thumb && !dataUrl) return null;
    return { kind: 'image', name, thumb: thumb || dataUrl.slice(0, MAX_THUMB_LEN), dataUrl, size: Number(item.size) || 0 };
  }
  const textContent = typeof item.textContent === 'string' ? item.textContent.slice(0, 20000) : '';
  return { kind: 'file', name, size: Number(item.size) || 0, preview: textContent.slice(0, 180), textContent };
}

function buildApiAndSavedMessages(rawList) {
  if (!Array.isArray(rawList)) return null;
  const apiMsgs = [];
  const savedMsgs = [];
  let hasImages = false;
  const sliced = rawList.slice(-MAX_MESSAGES);

  for (let i = 0; i < sliced.length; i++) {
    const m = sliced[i];
    if (!m || typeof m !== 'object') continue;
    const role = m.role === 'assistant' ? 'assistant' : (m.role === 'user' ? 'user' : null);
    if (!role) continue;
    const text = String(m.content || '').trim().slice(0, MAX_CHARS);
    const media = Array.isArray(m.media)
      ? m.media.slice(0, MAX_MEDIA_PER_MSG).map(sanitizeMediaItem).filter(Boolean)
      : [];
    if (!text && !media.length) continue;

    // Persist compact version (thumbnails only — never full-res base64 images).
    savedMsgs.push({
      role,
      content: text,
      ...(media.length ? { media: media.map((x) => (x.kind === 'image' ? { kind: 'image', name: x.name, thumb: x.thumb, size: x.size } : { kind: 'file', name: x.name, size: x.size, preview: x.preview })) } : {}),
      ...(m.modelLabel ? { modelLabel: String(m.modelLabel).slice(0, 48) } : {}),
      ...(m.latencyMs ? { latencyMs: Number(m.latencyMs) || 0 } : {}),
      ...(m.tokens ? { tokens: Number(m.tokens) || 0 } : {}),
      ...(m.fallbackUsed ? { fallbackUsed: true } : {}),
      ts: Number(m.ts) || Date.now(),
    });

    // Only attach full image data to the latest user turn to keep token cost & latency tiny.
    const isLastTurn = i === sliced.length - 1 && role === 'user';
    const fileNotes = media.filter((x) => x.kind === 'file' && x.textContent).map((x) => `\n[Attached file: ${x.name}]\n${x.textContent}`).join('');
    const imgs = isLastTurn ? media.filter((x) => x.kind === 'image' && x.dataUrl) : [];
    if (imgs.length) {
      hasImages = true;
      apiMsgs.push({
        role,
        content: [
          { type: 'text', text: (text || 'Describe and analyze this image.') + fileNotes },
          ...imgs.map((img) => ({ type: 'image_url', image_url: { url: img.dataUrl } })),
        ],
      });
    } else {
      apiMsgs.push({ role, content: text + fileNotes });
    }
  }
  if (!apiMsgs.length || apiMsgs[apiMsgs.length - 1].role !== 'user') return null;
  return { apiMsgs, savedMsgs, hasImages };
}

export default async function handler(req) {
  if (req.method === 'GET') {
    const session = await verifySession(readCookie(req, 'session'));
    if (!session) return reply({ error: 'Sign in required' }, 401);
    const url = new URL(req.url);
    if (url.searchParams.get('history') === '1') {
      const h = await readCloudHistory(session.email);
      return reply({ ...h, storage: 'cloudflare-d1' });
    }
    const configured = Boolean((process.env.NVIDIA_API_KEY || '').trim());
    return reply({
      configured,
      defaultModel: AUTO_MODEL_ID,
      visionModel: VISION_MODEL_ID,
      models: [
        { id: AUTO_MODEL_ID, label: `Auto-Rotate (${MODEL_POOL.length} Free Models)`, desc: 'Cycles through healthy free models automatically' },
        ...MODEL_POOL,
      ],
      healthyModels: healthyCount(),
      totalModels: MODEL_POOL.length,
      rateLimitPerMin: RATE_LIMIT,
      storage: 'cloudflare-d1',
    });
  }

  if (req.method === 'DELETE') {
    if (!sameOrigin(req)) return reply({ error: 'Same-origin request required' }, 403);
    const session = await verifySession(readCookie(req, 'session'));
    if (!session) return reply({ error: 'Sign in required' }, 401);
    const res = await writeCloudHistory(session.email, []);
    return reply({ cleared: true, ...res });
  }

  if (req.method !== 'POST') return reply({ error: 'GET, POST or DELETE required' }, 405);
  if (!sameOrigin(req)) return reply({ error: 'Same-origin request required' }, 403);

  const session = await verifySession(readCookie(req, 'session'));
  if (!session) return reply({ error: 'Please sign in with Google to use the AI Assistant.' }, 401);

  try {
    const { admin, user } = await resolveAccess(session.email);
    if (!admin && user?.status === 'blocked') return reply({ error: 'Your account is blocked.' }, 403);
    if (!admin && user?.status !== 'approved') return reply({ error: 'Approval required to use AI Assistant.' }, 403);
  } catch {
    return reply({ error: 'Unable to verify account access right now.' }, 503);
  }

  const apiKey = (process.env.NVIDIA_API_KEY || '').trim();
  if (!apiKey) return reply({ error: 'NVIDIA_API_KEY is not configured yet.', code: 'not_configured' }, 503);

  const rate = checkRateLimit(session.email);
  if (!rate.allowed) return reply({ error: `Rate limit reached (${RATE_LIMIT}/min). Wait ${rate.retryAfterSec}s.`, code: 'rate_limited' }, 429);

  let body;
  try { body = await req.json(); } catch { return reply({ error: 'Invalid JSON request body.' }, 400); }

  const built = buildApiAndSavedMessages(body?.messages);
  if (!built) return reply({ error: 'Provide a message or attach media.' }, 400);

  const requestedModel = String(body?.model || AUTO_MODEL_ID).trim();
  const candidates = orderedCandidates(requestedModel, built.hasImages).slice(0, MAX_FALLBACK_ATTEMPTS);
  const start = Date.now();
  let lastError = 'All free models are currently busy.';
  let lastStatus = 502;
  const tried = [];

  for (const model of candidates) {
    const st = statsFor(model);
    try {
      const upstream = await fetch(NVIDIA_ENDPOINT, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...built.apiMsgs],
          temperature: 0.4,
          top_p: 0.9,
          max_tokens: 1024,
          stream: false,
        }),
        signal: AbortSignal.timeout(24000),
      });
      const text = await upstream.text();
      let data = null;
      try { data = JSON.parse(text); } catch { /* non-JSON */ }

      if (upstream.status === 401) {
        return reply({ error: 'NVIDIA_API_KEY was rejected (HTTP 401).', code: 'unauthorized' }, 502);
      }
      if (!upstream.ok) {
        st.errors += 1;
        lastStatus = upstream.status;
        lastError = data?.error?.message || data?.detail || data?.message || `HTTP ${upstream.status}`;
        st.until = Date.now() + (upstream.status === 429 ? 90_000 : upstream.status === 404 ? 600_000 : 30_000);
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

      st.uses += 1; st.lastUsed = Date.now(); st.until = 0;
      const latencyMs = Date.now() - start;
      const tokens = data?.usage?.total_tokens || null;
      const modelLabel = shortLabel(model);

      // Persist compressed full conversation (previous cloud history + new turn with thumbnails only).
      const prevCloud = Array.isArray(body?.allHistory) ? body.allHistory : [];
      const toSave = [
        ...prevCloud.slice(-MAX_SAVED_MESSAGES).map((m) => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: String(m.content || '').slice(0, MAX_CHARS),
          ...(Array.isArray(m.media) && m.media.length ? { media: m.media.slice(0, MAX_MEDIA_PER_MSG).map((x) => (x?.kind === 'image' ? { kind: 'image', name: String(x.name || 'img').slice(0, 80), thumb: typeof x.thumb === 'string' ? x.thumb.slice(0, MAX_THUMB_LEN) : '', size: Number(x.size) || 0 } : { kind: 'file', name: String(x?.name || 'file').slice(0, 80), size: Number(x?.size) || 0, preview: String(x?.preview || '').slice(0, 180) })) } : {}),
          ...(m.modelLabel ? { modelLabel: String(m.modelLabel).slice(0, 48) } : {}),
          ...(m.latencyMs ? { latencyMs: Number(m.latencyMs) || 0 } : {}),
          ...(m.tokens ? { tokens: Number(m.tokens) || 0 } : {}),
          ...(m.fallbackUsed ? { fallbackUsed: true } : {}),
          ts: Number(m.ts) || Date.now(),
        })),
        built.savedMsgs[built.savedMsgs.length - 1],
        { role: 'assistant', content, modelLabel, latencyMs, tokens, fallbackUsed: tried.length > 0, ts: Date.now() },
      ].slice(-MAX_SAVED_MESSAGES);
      const cloud = await writeCloudHistory(session.email, toSave);

      return reply({
        reply: content,
        model,
        modelLabel,
        autoRotated: tried.length > 0 || requestedModel === AUTO_MODEL_ID,
        fallbackUsed: tried.length > 0,
        visionUsed: built.hasImages,
        tried,
        healthyModels: healthyCount(),
        totalModels: MODEL_POOL.length,
        latencyMs,
        usage: data?.usage || null,
        remaining: rate.remaining,
        cloud,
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
