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
const MAX_THREADS = 25;
const MAX_SAVED_MSGS_PER_THREAD = 36;
const MAX_CHARS = 8000;
const MAX_PAGE_CTX_CHARS = 5200;
const MAX_DATA_CTX_CHARS = 4800;
const MAX_MEDIA_PER_MSG = 3;
const MAX_FULL_DATA_URL_LEN = 1_400_000;
const MAX_THUMB_LEN = 36_000;
const MAX_FALLBACK_ATTEMPTS = 5;
const RATE_LIMIT = 24;
const RATE_WINDOW_MS = 60_000;
const SNAPSHOT_TTL_MS = 60_000;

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

const TOOL_CATALOG = [
  { page: 'SMS-Heat-Planner.html', name: 'SMS Heat Planner', desc: 'Daily & monthly SMS heat planning and balance heat tracking' },
  { page: 'Rake-Planner.html', name: 'Rake Planner', desc: 'Rail rake planning, freight rates, station geocoding & dispatch map' },
  { page: 'PM-Yard.html', name: 'PM Yard', desc: 'Plate Mill yard inventory, slab/plate locations & ageing' },
  { page: 'Plate-Tagging-Tool.html', name: 'Plate Tagging Tool', desc: 'Tagging and matching rolled plates to orders' },
  { page: 'Thickness-Tolerance.html', name: 'Thickness Tolerance', desc: 'Thickness tolerance standards & calculations' },
  { page: 'Plate-Mill-Orderbook-Studio.html', name: 'Plate Mill TPH Studio', desc: 'Orderbook analysis, mill TPH & throughput planning' },
  { page: 'VDO-Generator.html', name: 'VDO Generator', desc: 'VDO document & dispatch planning helper' },
  { page: 'Grade-Clubbing-Matrix.html', name: 'Grade Clubbing Matrix', desc: 'Steel grade compatibility and clubbing rules' },
  { page: 'Order-Status-Report.html', name: 'Order Status Report', desc: 'Customer order progress, pending tonnage & status breakdown' },
  { page: 'Plate-Tracker.html', name: 'Plate Tracker', desc: 'End-to-end plate traceability and ticket tracking' },
  { page: 'Auto-BTP.html', name: 'Auto BTR / BTP', desc: 'Automated BTR/BTP sheet analysis & processing' },
  { page: 'Truck-Dashboard.html', name: 'Truck Dashboard', desc: 'Road dispatch truck tracking & turnaround dashboard' },
];

const SYSTEM_PROMPT = [
  'You are the Dashboard One AI Assistant for Jindal Steel Angul — Plate Mill PPC.',
  'Be concise, accurate, and practical. Use short bullet points, code blocks, or compact tables when helpful.',
  'You can read live snapshots from the currently open dashboard page and authorized Dashboard One datasets provided below in [DASHBOARD CONTEXT].',
  'When [DASHBOARD CONTEXT] is provided, ground your answers strictly in those numbers and rows and clearly note if a detail is not in the provided snapshot (snapshots are sampled/summarized).',
  'Never invent live plant figures not present in [DASHBOARD CONTEXT].',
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

// ── ACL helper ──
function canAccessPage(access, page) {
  if (!access) return false;
  if (access.admin) return true;
  if (access.user?.status !== 'approved') return false;
  if (access.user?.allPages) return true;
  return Array.isArray(access.user?.pages) && access.user.pages.includes(page);
}

// ── Server-side Dashboard Snapshot Cache (60s TTL, zero extra infra) ──
const snapshotCache = new Map();

function parseCsvRows(text, maxRows = 5000) {
  const rows = [];
  let row = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < text.length && rows.length < maxRows; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQ = false;
      else cur += ch;
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === ',') {
      row.push(cur); cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); cur = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else {
      cur += ch;
    }
  }
  if (cur || row.length) {
    row.push(cur);
    if (row.some((c) => c !== '')) rows.push(row);
  }
  return rows;
}

function summarizeTable(label, rows, queryTerms) {
  if (!Array.isArray(rows) || rows.length < 2) return `${label}: empty or unavailable.`;
  const headers = rows[0].map((h) => String(h ?? '').trim() || 'col');
  const data = rows.slice(1);
  const colLimit = Math.min(headers.length, 16);
  const hdr = headers.slice(0, colLimit);

  // Numeric totals for likely quantity/weight/tonnage columns
  const numCols = [];
  for (let c = 0; c < colLimit; c++) {
    const name = hdr[c];
    if (!/(wt|weight|ton|mt\b|qty|quantity|count|slab|plate|heat|thick|width|len|amount|val|pending|bal)/i.test(name)) continue;
    let sum = 0, hits = 0;
    for (let r = 0; r < data.length; r++) {
      const raw = String(data[r][c] ?? '').replace(/,/g, '').trim();
      if (!raw) continue;
      const v = Number(raw);
      if (Number.isFinite(v)) { sum += v; hits++; }
    }
    if (hits >= Math.max(1, Math.min(3, data.length)) && !/(thick|width|len)/i.test(name)) {
      numCols.push(`${name}: sum=${sum.toFixed(1)} (${hits} rows)`);
    }
  }

  // Top categorical distributions (up to 2 informative columns)
  const catNotes = [];
  for (let c = 0; c < colLimit && catNotes.length < 2; c++) {
    const name = hdr[c];
    if (!/(status|grade|plant|mill|customer|party|zone|state|siding|stage|cat|type|loc|yard)/i.test(name)) continue;
    const freq = new Map();
    for (let r = 0; r < data.length; r++) {
      const v = String(data[r][c] ?? '').trim();
      if (!v) continue;
      freq.set(v, (freq.get(v) || 0) + 1);
    }
    if (freq.size >= 2 && freq.size <= 400) {
      const top = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => `${k}(${n})`).join(', ');
      catNotes.push(`${name}: ${top}`);
    }
  }

  // Keyword-matching rows first, else sample top rows
  let matched = [];
  if (queryTerms.length) {
    for (let r = 0; r < data.length && matched.length < 8; r++) {
      const line = data[r].slice(0, colLimit).join(' ').toLowerCase();
      if (queryTerms.some((t) => line.includes(t))) matched.push(data[r].slice(0, colLimit));
    }
  }
  const sample = (matched.length ? matched : data.slice(0, 5))
    .map((r) => r.map((v) => String(v ?? '').trim().slice(0, 32)).join(' | '));

  return [
    `### ${label} (${data.length} rows, ${headers.length} cols)`,
    `Columns: ${hdr.join(' | ')}`,
    ...(numCols.length ? [`Totals: ${numCols.slice(0, 6).join('; ')}`] : []),
    ...(catNotes.length ? [`Top values: ${catNotes.join(' ; ')}`] : []),
    `${matched.length ? 'Matching rows' : 'Sample rows'}:\n${sample.join('\n')}`,
  ].join('\n');
}

async function loadBlobRows(path, kind) {
  const cached = snapshotCache.get(path);
  if (cached && Date.now() - cached.at < SNAPSHOT_TTL_MS) return cached.rows;
  const res = await get(path, { fresh: false });
  if (!res) return null;
  const text = await new Response(res.body).text();
  let rows = null;
  if (kind === 'json') {
    const j = JSON.parse(text);
    rows = Array.isArray(j?.values) ? j.values : (Array.isArray(j) ? j : null);
  } else {
    rows = parseCsvRows(text, 4000);
  }
  snapshotCache.set(path, { at: Date.now(), rows });
  return rows;
}

async function buildDashboardDataContext(userText, access) {
  const q = String(userText || '').toLowerCase();
  const stop = new Set(['what', 'show', 'give', 'tell', 'from', 'with', 'this', 'that', 'have', 'does', 'about', 'many', 'much', 'much', 'list', 'find', 'page', 'dashboard', 'data', 'total', 'count', 'summary', 'please', 'help', 'check', 'read', 'the', 'and', 'for', 'are', 'how']);
  const terms = [...new Set(q.split(/[^a-z0-9./-]+/).filter((t) => t.length >= 3 && !stop.has(t)))].slice(0, 6);

  const wanted = [];
  const askAll = /(all\s+data|all\s+dash|overview|across\s+dashboard|every\s+page|everything\s+in|whole\s+dashboard|plant\s+summary)/i.test(q);
  if (askAll || /(zstk|dispatch|stock|plate\s+stock|ready\s+plate|pending\s+plate|yard|order|customer|party|grade)/i.test(q)) {
    wanted.push({ key: 'sheets/zstk.json', kind: 'json', label: 'ZSTK Plate Stock', pages: ['Order-Status-Report.html', 'PM-Yard.html', 'Plate-Tracker.html', 'Rake-Planner.html', 'Truck-Dashboard.html'] });
  }
  if (askAll || /(slab|slab\s+stock|yard|pm\s*yard)/i.test(q)) {
    wanted.push({ key: 'sheets/slab-stock.json', kind: 'json', label: 'Slab Stock', pages: ['PM-Yard.html', 'SMS-Heat-Planner.html', 'Plate-Mill-Orderbook-Studio.html'] });
  }
  if (askAll || /(heat|balance\s+heat|sms|caster|ccm)/i.test(q)) {
    wanted.push({ key: 'sheets/balance-heat.csv', kind: 'csv', label: 'Balance Heat (SMS)', pages: ['SMS-Heat-Planner.html', 'SMS Heat Planner Daily.html', 'SMS Heat Planner Monthly.html'] });
  }
  if (askAll || /(ebtp|btp|btr|orderbook|order\s+status|tph|studio)/i.test(q)) {
    wanted.push({ key: 'sheets/ebtp.csv', kind: 'csv', label: 'EBTP / Orderbook', pages: ['Auto-BTP.html', 'Order-Status-Report.html', 'Plate-Mill-Orderbook-Studio.html'] });
  }
  if (askAll || /(rake|freight|rail|siding|wagon|railway)/i.test(q)) {
    if (canAccessPage(access, 'Rake-Planner.html')) {
      wanted.push({ key: 'freight/index.json', kind: 'meta', label: 'Rake Freight Index' });
    }
  }

  const sections = [];
  const sources = [];

  if (/(tool|page|dashboard|menu|feature|what\s+can\s+you|access|available)/i.test(q) || !wanted.length) {
    const allowed = TOOL_CATALOG.filter((t) => canAccessPage(access, t.page));
    if (allowed.length) {
      sections.push(`### Available Dashboard One Pages (${allowed.length})\n` + allowed.map((t) => `- ${t.name} (${t.page}): ${t.desc}`).join('\n'));
    }
  }

  const tasks = wanted.filter((w) => !w.pages || w.pages.some((p) => canAccessPage(access, p))).slice(0, 3);
  await Promise.all(tasks.map(async (w) => {
    try {
      if (w.kind === 'meta') {
        const res = await get(w.key, { fresh: false });
        if (!res) { sections.push(`### ${w.label}\nNo freight workbook uploaded yet.`); return; }
        const j = JSON.parse(await new Response(res.body).text());
        sections.push(`### ${w.label}\nActive: ${j?.active || 'none'} · Versions: ${Array.isArray(j?.versions) ? j.versions.length : 0}`);
        sources.push(w.label);
        return;
      }
      const rows = await loadBlobRows(w.key, w.kind);
      if (rows && rows.length) {
        sections.push(summarizeTable(w.label, rows, terms));
        sources.push(w.label);
      }
    } catch {
      // Skip unreadable snapshot silently
    }
  }));

  const text = sections.join('\n\n').slice(0, MAX_DATA_CTX_CHARS);
  return { text, sources };
}

// ── Compressed per-user multi-thread history in Cloudflare D1 (gzip + base64) ──
async function historyKeyFor(email) {
  const bytes = new TextEncoder().encode(String(email || '').trim().toLowerCase());
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const hex = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 24);
  return `ai-chat/${hex}.json`;
}

function bytesToB64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}
function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function deriveTitle(messages) {
  const firstUser = (messages || []).find((m) => m?.role === 'user' && (m.content || (m.media && m.media.length)));
  if (!firstUser) return 'New chat';
  const raw = String(firstUser.content || '').trim();
  if (raw) return raw.replace(/\s+/g, ' ').slice(0, 48);
  const firstMedia = firstUser.media?.[0];
  return firstMedia?.name ? String(firstMedia.name).slice(0, 40) : 'Image chat';
}

function compactMsg(m) {
  return {
    role: m?.role === 'assistant' ? 'assistant' : 'user',
    content: String(m?.content || '').slice(0, MAX_CHARS),
    ...(Array.isArray(m?.media) && m.media.length
      ? {
          media: m.media.slice(0, MAX_MEDIA_PER_MSG).map((x) =>
            x?.kind === 'image'
              ? { kind: 'image', name: String(x.name || 'img').slice(0, 80), thumb: typeof x.thumb === 'string' && x.thumb.startsWith('data:image/') && x.thumb.length <= MAX_THUMB_LEN ? x.thumb : '', size: Number(x.size) || 0 }
              : { kind: 'file', name: String(x?.name || 'file').slice(0, 80), size: Number(x?.size) || 0, preview: String(x?.preview || '').slice(0, 180) }
          ),
        }
      : {}),
    ...(m?.modelLabel ? { modelLabel: String(m.modelLabel).slice(0, 48) } : {}),
    ...(m?.sources && Array.isArray(m.sources) && m.sources.length ? { sources: m.sources.slice(0, 5).map((s) => String(s).slice(0, 32)) } : {}),
    ...(m?.latencyMs ? { latencyMs: Number(m.latencyMs) || 0 } : {}),
    ...(m?.tokens ? { tokens: Number(m.tokens) || 0 } : {}),
    ...(m?.fallbackUsed ? { fallbackUsed: true } : {}),
    ts: Number(m?.ts) || Date.now(),
  };
}

function normalizeThreads(inner) {
  if (Array.isArray(inner?.threads)) {
    return inner.threads
      .filter((t) => t && typeof t === 'object' && Array.isArray(t.messages) && t.messages.length)
      .slice(0, MAX_THREADS)
      .map((t) => ({
        id: String(t.id || crypto.randomUUID()).slice(0, 40),
        title: String(t.title || deriveTitle(t.messages)).slice(0, 56),
        updatedAt: Number(t.updatedAt) || Date.now(),
        messages: t.messages.slice(-MAX_SAVED_MSGS_PER_THREAD).map(compactMsg),
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }
  // Backward-compatible migration from v1 { messages: [...] }
  if (Array.isArray(inner?.messages) && inner.messages.length) {
    const msgs = inner.messages.slice(-MAX_SAVED_MSGS_PER_THREAD).map(compactMsg);
    return [{ id: 'legacy-1', title: deriveTitle(msgs), updatedAt: Date.now(), messages: msgs }];
  }
  return [];
}

async function compressStore(threads) {
  const clean = (threads || []).slice(0, MAX_THREADS);
  const raw = JSON.stringify({ v: 2, threads: clean, updatedAt: new Date().toISOString() });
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

async function decompressStore(text) {
  const env = JSON.parse(text);
  let inner = env;
  let rawBytes = text.length;
  let storedBytes = text.length;
  if (env?.enc === 'gzip-b64' && typeof env.d === 'string' && typeof DecompressionStream === 'function') {
    const ds = new DecompressionStream('gzip');
    const writer = ds.writable.getWriter();
    writer.write(b64ToBytes(env.d));
    writer.close();
    const decoded = await new Response(ds.readable).text();
    inner = JSON.parse(decoded);
    rawBytes = env.rawBytes || decoded.length;
    storedBytes = env.storedBytes || text.length;
  }
  const threads = normalizeThreads(inner);
  return { threads, rawBytes, storedBytes, updatedAt: inner?.updatedAt || null };
}

async function readCloudStore(email) {
  try {
    const key = await historyKeyFor(email);
    const res = await get(key, { fresh: true });
    if (!res) return { threads: [], rawBytes: 0, storedBytes: 0, updatedAt: null };
    const text = await new Response(res.body).text();
    return await decompressStore(text);
  } catch {
    return { threads: [], rawBytes: 0, storedBytes: 0, updatedAt: null };
  }
}

async function writeCloudStore(email, threads) {
  try {
    const key = await historyKeyFor(email);
    const payload = await compressStore(threads);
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
    return { kind: 'image', name, thumb: thumb || '', dataUrl, size: Number(item.size) || 0 };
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
    const media = Array.isArray(m.media) ? m.media.slice(0, MAX_MEDIA_PER_MSG).map(sanitizeMediaItem).filter(Boolean) : [];
    if (!text && !media.length) continue;

    savedMsgs.push(compactMsg({
      role,
      content: text,
      media: media.map((x) => (x.kind === 'image' ? { kind: 'image', name: x.name, thumb: x.thumb, size: x.size } : { kind: 'file', name: x.name, size: x.size, preview: x.preview })),
      modelLabel: m.modelLabel,
      sources: m.sources,
      latencyMs: m.latencyMs,
      tokens: m.tokens,
      fallbackUsed: m.fallbackUsed,
      ts: m.ts,
    }));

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
      const store = await readCloudStore(session.email);
      return reply({ ...store, storage: 'cloudflare-d1' });
    }
    const configured = Boolean((process.env.NVIDIA_API_KEY || '').trim());
    return reply({
      configured,
      defaultModel: AUTO_MODEL_ID,
      visionModel: VISION_MODEL_ID,
      models: [
        { id: AUTO_MODEL_ID, label: 'Nemotron Auto', desc: `Rotates ${MODEL_POOL.length} healthy free models` },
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
    const url = new URL(req.url);
    const threadId = url.searchParams.get('threadId');
    if (threadId) {
      const store = await readCloudStore(session.email);
      const next = store.threads.filter((t) => t.id !== threadId);
      const res = await writeCloudStore(session.email, next);
      return reply({ deleted: threadId, threads: next.length, ...res });
    }
    const res = await writeCloudStore(session.email, []);
    return reply({ cleared: true, threads: 0, ...res });
  }

  if (req.method !== 'POST') return reply({ error: 'GET, POST or DELETE required' }, 405);
  if (!sameOrigin(req)) return reply({ error: 'Same-origin request required' }, 403);

  const session = await verifySession(readCookie(req, 'session'));
  if (!session) return reply({ error: 'Please sign in with Google to use the AI Assistant.' }, 401);

  let access;
  try {
    access = await resolveAccess(session.email);
    if (!access.admin && access.user?.status === 'blocked') return reply({ error: 'Your account is blocked.' }, 403);
    if (!access.admin && access.user?.status !== 'approved') return reply({ error: 'Approval required to use AI Assistant.' }, 403);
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

  // Build grounded Dashboard One context (active iframe snapshot + authorized KV/D1 snapshots)
  const useDashboardCtx = body?.includeDashboard !== false;
  const pageCtxRaw = useDashboardCtx && typeof body?.pageContext?.text === 'string'
    ? body.pageContext.text.trim().slice(0, MAX_PAGE_CTX_CHARS)
    : '';
  const pageCtxTitle = useDashboardCtx && typeof body?.pageContext?.title === 'string'
    ? body.pageContext.title.trim().slice(0, 80)
    : '';
  const lastUserText = String(built.savedMsgs[built.savedMsgs.length - 1]?.content || '');

  const dataCtx = useDashboardCtx
    ? await buildDashboardDataContext(`${pageCtxTitle} ${lastUserText}`, access)
    : { text: '', sources: [] };

  const sourceLabels = [];
  if (pageCtxRaw && pageCtxTitle) sourceLabels.push(pageCtxTitle);
  for (const s of dataCtx.sources) {
    if (!sourceLabels.includes(s)) sourceLabels.push(s);
  }

  let systemContent = SYSTEM_PROMPT;
  if (pageCtxRaw || dataCtx.text) {
    const parts = [];
    if (pageCtxRaw) parts.push(`## Currently Open Page: ${pageCtxTitle || 'Dashboard Page'}\n${pageCtxRaw}`);
    if (dataCtx.text) parts.push(`## Authorized Dashboard Datasets\n${dataCtx.text}`);
    systemContent += `\n\n[DASHBOARD CONTEXT]\n${parts.join('\n\n')}\n[/DASHBOARD CONTEXT]`;
  }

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
          messages: [{ role: 'system', content: systemContent }, ...built.apiMsgs],
          temperature: 0.35,
          top_p: 0.9,
          max_tokens: 1024,
          stream: false,
        }),
        signal: AbortSignal.timeout(24000),
      });
      const text = await upstream.text();
      let data = null;
      try { data = JSON.parse(text); } catch { /* non-JSON */ }

      if (upstream.status === 401) return reply({ error: 'NVIDIA_API_KEY was rejected (HTTP 401).', code: 'unauthorized' }, 502);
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

      // Persist updated thread into compressed multi-thread Cloudflare D1 store.
      const threadId = String(body?.threadId || crypto.randomUUID()).slice(0, 40);
      const store = await readCloudStore(session.email);
      const existing = store.threads.find((t) => t.id === threadId);
      const baseMsgs = Array.isArray(body?.allHistory) && body.allHistory.length
        ? body.allHistory.slice(-MAX_SAVED_MSGS_PER_THREAD).map(compactMsg)
        : (existing ? existing.messages : []);
      const nextMsgs = [
        ...baseMsgs,
        built.savedMsgs[built.savedMsgs.length - 1],
        compactMsg({ role: 'assistant', content, modelLabel, sources: sourceLabels, latencyMs, tokens, fallbackUsed: tried.length > 0, ts: Date.now() }),
      ].slice(-MAX_SAVED_MSGS_PER_THREAD);
      const threadObj = {
        id: threadId,
        title: existing?.title || deriveTitle(nextMsgs),
        updatedAt: Date.now(),
        messages: nextMsgs,
      };
      const nextThreads = [threadObj, ...store.threads.filter((t) => t.id !== threadId)].slice(0, MAX_THREADS);
      const cloud = await writeCloudStore(session.email, nextThreads);

      return reply({
        reply: content,
        threadId,
        threadTitle: threadObj.title,
        model,
        modelLabel,
        sources: sourceLabels,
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
