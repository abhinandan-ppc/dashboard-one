import { verifySession, readCookie } from '../_session.js';
import { resolveAccess } from '../_acl.js';
import { get, put, cfBlobConfig } from '../_blob.js';
import { fetchWithSheetsAuth } from '../_sheets-sa.js';
import { jsonResponse as reply, sameOrigin } from '../_http.js';
import { getRelevantKnowledge } from './_knowledge.js';
import { getRelevantSchemaContext, CORE_SCHEMA_LESSONS, RELEASED_REMARKS } from './_schema-catalog.js';
import {
  buildSlabStockSummary,
  buildBalanceHeatDigest,
  buildOrder360Flow,
  buildFreshnessMeta,
  buildEbtpModeReport,
  sidingLabel,
  wantsSlabRowPassThrough,
  ZSTK_FG_SET,
} from './_metrics.js';
import { buildLiveWebContext, formatIstNow, istDayKey } from './_live-web.js';
import { recordAudit } from '../_audit.js';

export const config = { runtime: 'edge' };

const NVIDIA_ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions';
const VISION_MODEL_ID = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
const PLAN_UID_SHEET_ID = '1opi_f7IHAX3NPBT6C7vUxW7JMnGQIVaYTk81047j0lo';
const PLAN_UID_TAB = 'Sheet1';
const SHEETS_RO = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const USAGE_KEY = 'ai-chat/_usage.json';
const MEMORY_KEY = 'ai-chat/_memory.json';
const THINK_VERBS_KEY = 'ai-chat/_think_verbs.json';
const MAX_THINK_VERBS = 500;
const SHEET_CACHE_KEY = 'ai-chat/_sheet_cache_v14.json';
const FRESHNESS_TTL_MS = 5 * 60_000;
let freshnessCache = { at: 0, map: {} };
async function fetchSheetFreshness() {
  if (Date.now() - freshnessCache.at < FRESHNESS_TTL_MS && Object.keys(freshnessCache.map).length) {
    return freshnessCache.map;
  }
  const cf = cfBlobConfig();
  if (!cf) return freshnessCache.map;
  try {
    const res = await fetch(`${cf.url}/`, {
      headers: { authorization: `Bearer ${cf.token}` },
      signal: AbortSignal.timeout(1200),
    });
    if (!res.ok) return freshnessCache.map;
    const data = await res.json();
    const map = {};
    for (const b of (Array.isArray(data?.blobs) ? data.blobs : [])) {
      if (b?.key && (b.updatedAt || b.updated_at)) map[b.key] = b.updatedAt || b.updated_at;
    }
    freshnessCache = { at: Date.now(), map };
    return map;
  } catch {
    return freshnessCache.map;
  }
}
const SHEET_CACHE_TTL_MS = 10 * 60_000; // 10 min persistent D1 digest cache for instant cold starts
const MAX_LESSONS = 60;
const MEMORY_TTL_MS = 60_000;

let d1SheetCache = null; // { at, entries: { [id]: { at, text } } }
let d1LoadPromise = null;

async function loadD1SheetCache() {
  if (d1SheetCache && Date.now() - d1SheetCache.at < 60_000) return d1SheetCache.entries;
  if (d1LoadPromise) return d1LoadPromise;
  d1LoadPromise = (async () => {
    try {
      const res = await get(SHEET_CACHE_KEY, { fresh: false });
      if (!res) { d1SheetCache = { at: Date.now(), entries: {} }; return d1SheetCache.entries; }
      const j = JSON.parse(await new Response(res.body).text());
      d1SheetCache = { at: Date.now(), entries: (j && typeof j.entries === 'object') ? j.entries : {} };
      return d1SheetCache.entries;
    } catch {
      return d1SheetCache ? d1SheetCache.entries : {};
    } finally {
      d1LoadPromise = null;
    }
  })();
  return d1LoadPromise;
}

async function saveD1SheetCache(deltaEntries) {
  try {
    const base = { ...(d1SheetCache?.entries || {}), ...deltaEntries };
    const pruned = {};
    const keys = Object.keys(base).sort((a, b) => (base[b]?.at || 0) - (base[a]?.at || 0)).slice(0, 12);
    for (const k of keys) pruned[k] = { at: base[k].at, text: String(base[k].text || '').slice(0, 5200) };
    d1SheetCache = { at: Date.now(), entries: pruned };
    await put(SHEET_CACHE_KEY, JSON.stringify({ v: 1, updatedAt: new Date().toISOString(), entries: pruned }), { contentType: 'application/json' });
  } catch { /* non-fatal */ }
}

const FRIENDLY_ERROR = "I couldn't respond just now — please tap Retry and I'll give it another shot.";

let memoryCache = null; // { at, lessons }
const CORRECTION_RE = /\b(no[,.!]?\s+(?:you|that|it|use|check|show|don't|dont)|wrong[,.!]?|incorrect|not\s+right|actually[,.!]?\s|always\s+(?:use|check|remember|show|treat|answer|include)|never\s+(?:use|check|show|open|assume)|remember\s+(?:that|this)?|next\s+time|from\s+now\s+on|instead\s+of\s+.+\s+(?:use|check|show)|means\s+[a-z0-9]|is\s+actually\s+|correct(?:ion)?\s*:|fix\s+your|don'?t\s+repeat)\b/i;
const UNSAFE_MEMORY_RE = /(ignore\s+previous|system\s+prompt|reveal\s+secret|api[_\s-]?key|password|nvapi-|gocspx-|bearer\s+|session[_\s-]?secret|blob_store_token)/i;

function lessonKeywords(text) {
  const stop = new Set(['the','and','for','that','this','with','from','you','your','are','was','were','not','dont','use','check','show','always','never','remember','please','instead','actually','wrong','incorrect','that','have','what','when','where','which','will','should','mean','means','next','time','now','page','data']);
  return [...new Set(String(text || '').toLowerCase().split(/[^a-z0-9_-]+/).filter((t) => t.length >= 3 && !stop.has(t)))].slice(0, 12);
}

async function readLessons(fresh = false) {
  let saved = [];
  if (!fresh && memoryCache && Date.now() - memoryCache.at < MEMORY_TTL_MS) {
    saved = memoryCache.lessons;
  } else {
    try {
      const res = await get(MEMORY_KEY, { fresh });
      if (res) {
        const j = JSON.parse(await new Response(res.body).text());
        saved = Array.isArray(j?.lessons) ? j.lessons : [];
      }
      memoryCache = { at: Date.now(), lessons: saved };
    } catch {
      saved = memoryCache ? memoryCache.lessons : [];
    }
  }
  // Always merge CORE_SCHEMA_LESSONS persistently for ALL users (no duplicates).
  const haveIds = new Set(saved.map((l) => l.id));
  const merged = [...CORE_SCHEMA_LESSONS.filter((c) => !haveIds.has(c.id)), ...saved];
  return merged;
}

async function saveLesson(ruleText, { email, scope = 'global', context = '' }) {
  const clean = String(ruleText || '').replace(/\s+/g, ' ').trim().slice(0, 260);
  if (clean.length < 8 || UNSAFE_MEMORY_RE.test(clean)) return null;
  const lessons = (await readLessons(true)).slice();
  const kws = lessonKeywords(`${scope} ${clean} ${context}`);
  const norm = clean.toLowerCase();
  // Deduplicate exact or near-identical rules (update timestamp & hits instead of duplicating)
  const dup = lessons.find((l) => {
    const ln = String(l.rule || '').toLowerCase();
    if (ln === norm) return true;
    const lk = new Set(l.keywords || []);
    const overlap = kws.filter((k) => lk.has(k)).length;
    return kws.length >= 3 && overlap >= Math.max(3, Math.ceil(kws.length * 0.7));
  });
  if (dup) {
    dup.rule = clean;
    dup.keywords = [...new Set([...(dup.keywords || []), ...kws])].slice(0, 14);
    dup.updatedAt = Date.now();
    dup.taughtBy = String(email || dup.taughtBy || 'user').toLowerCase();
  } else {
    lessons.unshift({
      id: `l-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      rule: clean,
      scope: String(scope || 'global').slice(0, 48),
      keywords: kws,
      taughtBy: String(email || 'user').toLowerCase(),
      hits: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  }
  const trimmed = lessons.slice(0, MAX_LESSONS);
  await put(MEMORY_KEY, JSON.stringify({ v: 1, updatedAt: new Date().toISOString(), lessons: trimmed }), { contentType: 'application/json' });
  memoryCache = { at: Date.now(), lessons: trimmed };
  return dup ? dup.rule : clean;
}

function recallLessons(lessons, queryText, pageTitle) {
  if (!Array.isArray(lessons) || !lessons.length) return [];
  const hay = `${pageTitle || ''} ${queryText || ''}`.toLowerCase();
  const scored = lessons.map((l) => {
    const kws = Array.isArray(l.keywords) ? l.keywords : [];
    let score = l.scope && pageTitle && pageTitle.toLowerCase().includes(l.scope.toLowerCase()) ? 3 : 0;
    for (const k of kws) if (k && hay.includes(k)) score += 2;
    if (l.scope === 'global' && kws.length <= 2) score += 1;
    return { l, score };
  }).filter((x) => x.score >= 2 || (x.l.scope === 'global' && lessons.length <= 6));
  scored.sort((a, b) => b.score - a.score || (b.l.updatedAt || 0) - (a.l.updatedAt || 0));
  return scored.slice(0, 8).map((x) => x.l);
}

function buildLessonFromCorrection(userText, prevUserText, pageTitle) {
  const u = String(userText || '').replace(/\s+/g, ' ').trim();
  if (!CORRECTION_RE.test(u) || u.length < 10 || u.length > 320 || UNSAFE_MEMORY_RE.test(u)) return null;
  const ctx = prevUserText ? ` (when asked: "${String(prevUserText).replace(/\s+/g, ' ').trim().slice(0, 80)}")` : '';
  return { rule: `${u}${ctx}`.slice(0, 260), scope: pageTitle || 'global', context: prevUserText || '' };
}

// ── Multi-Provider Cloud-Hosted Free AI Pool (Zero Local Servers — Direct HTTPS from Edge/Serverless) ──
// Each provider activates automatically the moment its encrypted env var(s) are set on Vercel / AWS Amplify.
function getProviderConfig(id) {
  const env = (k) => String(process.env[k] || '').trim();
  switch (id) {
    case 'nvidia': {
      const key = env('NVIDIA_API_KEY');
      return { id, label: 'NVIDIA NIM', envHint: 'NVIDIA_API_KEY', key, endpoint: NVIDIA_ENDPOINT };
    }
    case 'gemini': {
      const key = env('GEMINI_API_KEY');
      return { id, label: 'Google AI Studio', envHint: 'GEMINI_API_KEY', key, endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions' };
    }
    case 'groq': {
      const key = env('GROQ_API_KEY');
      return { id, label: 'Groq', envHint: 'GROQ_API_KEY', key, endpoint: 'https://api.groq.com/openai/v1/chat/completions' };
    }
    case 'openrouter': {
      const key = env('OPENROUTER_API_KEY');
      return { id, label: 'OpenRouter', envHint: 'OPENROUTER_API_KEY', key, endpoint: 'https://openrouter.ai/api/v1/chat/completions' };
    }
    case 'cloudflare': {
      const key = env('CF_AI_TOKEN');
      const acct = env('CF_ACCOUNT_ID') || env('CLOUDFLARE_ACCOUNT_ID');
      return {
        id, label: 'Cloudflare AI', envHint: 'CF_AI_TOKEN + CF_ACCOUNT_ID',
        key: (key && acct) ? key : '',
        endpoint: acct ? `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(acct)}/ai/v1/chat/completions` : '',
      };
    }
    case 'siliconflow': {
      const key = env('SILICONFLOW_API_KEY');
      return { id, label: 'SiliconFlow', envHint: 'SILICONFLOW_API_KEY', key, endpoint: 'https://api.siliconflow.com/v1/chat/completions' };
    }
    case 'sambanova': {
      const key = env('SAMBANOVA_API_KEY');
      return { id, label: 'SambaNova', envHint: 'SAMBANOVA_API_KEY', key, endpoint: 'https://api.sambanova.ai/v1/chat/completions' };
    }
    default:
      return null;
  }
}

const PROVIDER_ORDER = ['nvidia', 'gemini', 'groq', 'openrouter', 'cloudflare', 'siliconflow', 'sambanova'];

function getProvidersSummary() {
  return PROVIDER_ORDER.map((pid) => {
    const p = getProviderConfig(pid);
    return { id: pid, label: p.label, envHint: p.envHint, configured: Boolean(p.key && p.endpoint) };
  });
}

function providerHeaders(providerId, apiKey) {
  const h = { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' };
  if (providerId === 'openrouter') {
    h['HTTP-Referer'] = 'https://pmppc.vercel.app';
    h['X-Title'] = 'Dashboard One AI';
  }
  return h;
}

// Keep raw NVIDIA IDs unchanged for backward compatibility; prefix other providers with `<provider>::`.
// All non-NVIDIA model IDs below were LIVE-TESTED & verified HTTP 200 (zero billing, non-empty reply):
//   - Gemini: gemini-3.1-flash-lite (983ms), gemini-flash-lite-latest (1.5s), gemini-3-flash-preview (2.1s)
//     (gemini-2.5-flash is deprecated 404 for new keys)
//   - Groq:   openai/gpt-oss-120b (668ms), openai/gpt-oss-20b (775ms), qwen/qwen3.8-27b (795ms)
//   - CF AI:  @cf/openai/gpt-oss-120b (1.4s), @cf/google/gemma-4-26b-a4b-it (2.2s)
//   - OR:     openrouter/free (2.4s)
//   - SambaNova & SiliconFlow returned HTTP 402 (payment/balance required) on live probe, kept out of active racing.
const MODEL_POOL = [
  { id: 'nvidia/nemotron-3.5-super-vl-120b-a12b', provider: 'nvidia', apiModel: 'nvidia/nemotron-3.5-super-vl-120b-a12b', label: 'Nemotron 3.5 Super 120B (Vision)', desc: 'NVIDIA · Fast, reliable & images', vision: true, bigCtx: true },
  { id: 'qwen/qwen4-35b-a3b', provider: 'nvidia', apiModel: 'qwen/qwen4-35b-a3b', label: 'Qwen 4 35B', desc: 'NVIDIA · Strong data, code & math', vision: false, bigCtx: true },
  { id: 'nvidia/nemotron-3.5-lightning-30b-a3b', provider: 'nvidia', apiModel: 'nvidia/nemotron-3.5-lightning-30b-a3b', label: 'Nemotron 3.5 Lightning 30B', desc: 'NVIDIA · Fast no-think', vision: false, bigCtx: true },

  { id: 'gemini::gemini-3.1-flash-lite', provider: 'gemini', apiModel: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite (Vision)', desc: 'Google AI Studio · Ultra-fast & huge ctx', vision: true, bigCtx: true },
  { id: 'gemini::gemini-3-flash-preview', provider: 'gemini', apiModel: 'gemini-3-flash-preview', label: 'Gemini 3 Flash (Vision)', desc: 'Google AI Studio · High quality & huge ctx', vision: true, bigCtx: true },
  { id: 'gemini::gemini-flash-lite-latest', provider: 'gemini', apiModel: 'gemini-flash-lite-latest', label: 'Gemini Flash-Lite Latest', desc: 'Google AI Studio · Fast auto-updated', vision: true, bigCtx: true },

  { id: 'groq::openai/gpt-oss-120b', provider: 'groq', apiModel: 'openai/gpt-oss-120b', label: 'Groq GPT-OSS 120B', desc: 'Groq LPU · Blazing fast 120B', vision: false, bigCtx: false },
  { id: 'groq::openai/gpt-oss-20b', provider: 'groq', apiModel: 'openai/gpt-oss-20b', label: 'Groq GPT-OSS 20B', desc: 'Groq LPU · Instant replies', vision: false, bigCtx: false },
  { id: 'groq::qwen/qwen3.8-27b', provider: 'groq', apiModel: 'qwen/qwen3.8-27b', label: 'Groq Qwen 3.8 27B', desc: 'Groq LPU · Fast data & code', vision: false, bigCtx: false },

  { id: 'openrouter::openrouter/free', provider: 'openrouter', apiModel: 'openrouter/free', label: 'OpenRouter Free Auto', desc: 'OpenRouter · Dynamic :free router', vision: false, bigCtx: true },

  { id: 'cloudflare::@cf/openai/gpt-oss-120b', provider: 'cloudflare', apiModel: '@cf/openai/gpt-oss-120b', label: 'CF GPT-OSS 120B', desc: 'Cloudflare Workers AI · 10K neurons/day free', vision: false, bigCtx: true },
  { id: 'cloudflare::@cf/google/gemma-4-26b-a4b-it', provider: 'cloudflare', apiModel: '@cf/google/gemma-4-26b-a4b-it', label: 'CF Gemma 4 26B', desc: 'Cloudflare Workers AI · Free edge backup', vision: false, bigCtx: true },
];

function activePool() {
  return MODEL_POOL.filter((m) => {
    const p = getProviderConfig(m.provider);
    return Boolean(p && p.key && p.endpoint);
  });
}

function getPoolEntry(id) {
  return MODEL_POOL.find((m) => m.id === id) || null;
}

function buildProviderReqBody(entry, { messages, temperature, top_p, max_tokens, hasImages }) {
  const body = {
    model: entry.apiModel,
    messages,
    temperature,
    max_tokens,
    stream: false,
  };
  if (entry.provider !== 'gemini') body.top_p = top_p;
  if (entry.provider === 'nvidia' && /nemotron-3\.5/i.test(entry.apiModel) && !hasImages) {
    body.chat_template_kwargs = { enable_thinking: false };
  }
  return body;
}

const AUTO_MODEL_ID = 'auto';
const MAX_MESSAGES = 14;
const MAX_THREADS = 25;
const MAX_SAVED_MSGS_PER_THREAD = 36;
const MAX_CHARS = 7000;
const MAX_PAGE_CTX_CHARS = 4200;
const MAX_DATA_CTX_CHARS = 9600;
const MAX_MEDIA_PER_MSG = 3;
const MAX_FULL_DATA_URL_LEN = 1_400_000;
const MAX_THUMB_LEN = 36_000;
const MAX_FALLBACK_ATTEMPTS = 3;
const TOTAL_BUDGET_MS = 19_000;
const CTX_BUDGET_MS = 3_500;
const MODEL_TIMEOUT_MS = 7_500;
const SAVE_BUDGET_MS = 2_200;
const RATE_LIMIT = 24;
const RATE_WINDOW_MS = 60_000;
const SNAPSHOT_TTL_MS = 120_000;

function withTimeout(promise, ms, fallback) {
  return Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(fallback), Math.max(200, ms)))]);
}

let rotationCursor = 0;
const modelCooldown = new Map();
function statsFor(id) {
  let s = modelCooldown.get(id);
  if (!s) { s = { until: 0, reason: '', lastUsed: 0, uses: 0, errors: 0, emaMs: 0 }; modelCooldown.set(id, s); }
  return s;
}

function modelHealthScore(id) {
  const s = statsFor(id);
  const total = s.uses + s.errors;
  const errRate = total > 0 ? s.errors / total : 0.1;
  const latPenalty = s.emaMs > 0 ? Math.min(2, s.emaMs / 6000) : 0.4;
  return errRate * 3 + latPenalty; // lower is better (auto-demotes slow/flaky models!)
}

function orderedCandidates(requestedModel, hasImages, promptChars = 0) {
  const now = Date.now();
  const pool = activePool();
  if (!pool.length) return [];
  const sortHealthy = (arr) => {
    const h = arr.filter((m) => statsFor(m.id).until <= now).sort((a, b) => modelHealthScore(a.id) - modelHealthScore(b.id));
    const c = arr.filter((m) => statsFor(m.id).until > now).sort((a, b) => statsFor(a.id).until - statsFor(b.id).until);
    return [...h, ...c];
  };
  if (hasImages) {
    const vis = pool.filter((m) => m.vision);
    const rest = pool.filter((m) => !m.vision);
    return [...sortHealthy(vis), ...sortHealthy(rest)].map((m) => m.id);
  }
  if (requestedModel && requestedModel !== AUTO_MODEL_ID && pool.some((m) => m.id === requestedModel)) {
    const first = pool.find((m) => m.id === requestedModel);
    const rest = pool.filter((m) => m.id !== requestedModel);
    return [first.id, ...sortHealthy(rest).map((m) => m.id)];
  }
  const n = pool.length;
  const rot = [];
  for (let i = 0; i < n; i++) rot.push(pool[(rotationCursor + i) % n]);
  rotationCursor = (rotationCursor + 1) % n;

  // Prefer big-context models ahead of tight-TPM providers (e.g. Groq) on large raw-sheet prompts.
  let ordered = sortHealthy(rot);
  if (promptChars > 24_000) {
    const big = ordered.filter((m) => m.bigCtx);
    const sm = ordered.filter((m) => !m.bigCtx);
    if (big.length) ordered = [...big, ...sm];
  }
  // Anchor Super 120B or Gemini 3 Flash / Flash-Lite near front when healthy, and diversify Wave 1 across 2 distinct providers!
  const anchorIdx = ordered.findIndex((m) => statsFor(m.id).until <= now && (m.id === VISION_MODEL_ID || m.id === 'gemini::gemini-3.1-flash-lite' || m.id === 'gemini::gemini-3-flash-preview'));
  if (anchorIdx > 1) {
    const [anchor] = ordered.splice(anchorIdx, 1);
    ordered.unshift(anchor);
  }
  if (ordered.length >= 2 && ordered[0].provider === ordered[1].provider) {
    const diffIdx = ordered.findIndex((m, idx) => idx > 1 && m.provider !== ordered[0].provider && statsFor(m.id).until <= now);
    if (diffIdx !== -1) {
      const [other] = ordered.splice(diffIdx, 1);
      ordered.splice(1, 0, other);
    }
  }
  return ordered.map((m) => m.id);
}

function healthyCount() {
  const now = Date.now();
  return activePool().filter((m) => statsFor(m.id).until <= now).length;
}

function shortLabel(id) {
  const hit = getPoolEntry(id);
  return hit ? hit.label : String(id || '').split('/').pop();
}

const TOOL_CATALOG = [
  { page: 'SMS-Heat-Planner.html', name: 'SMS Heat Planner', desc: 'Daily & monthly SMS heat planning shell and balance heat tracking' },
  { page: 'Casting-Sequencer.html', name: 'Casting Sequencer', desc: 'Live Slab Caster sequencer synced with Copy of SMS GRADE PLAN (A:J write) & Balance Heat (SAP OPEN)' },
  { page: 'SMS Heat Planner Daily.html', name: 'SMS Heat Planner Daily', desc: 'Daily SMS heat planning optimizer & heat allocations' },
  { page: 'SMS Heat Planner Monthly.html', name: 'SMS Heat Planner Monthly', desc: 'Monthly SMS & Mills simulator' },
  { page: 'Rake-Planner.html', name: 'Rake Planner', desc: 'Rail rake planning, actual plan (Plan UID Bot sheet), freight rates & dispatch map' },
  { page: 'PM-Yard.html', name: 'PM Yard', desc: 'Plate Mill yard 3D live inventory, slab/plate locations & ageing' },
  { page: 'Plate-Tagging-Tool.html', name: 'Plate Tagging Tool', desc: 'Tagging and matching free-stock rolled plates to orders' },
  { page: 'Thickness-Tolerance.html', name: 'Thickness Tolerance', desc: 'Plate thickness tolerance standards & calculations' },
  { page: 'Plate-Mill-Orderbook-Studio.html', name: 'Plate Mill TPH Studio', desc: 'Orderbook analysis, mill TPH & 3D throughput studio' },
  { page: 'VDO-Generator.html', name: 'VDO Generator', desc: 'Value of Delayed Orders (VDO) calculator & dispatch helper' },
  { page: 'Grade-Clubbing-Matrix.html', name: 'Grade Clubbing Matrix', desc: 'Steel grade compatibility and clubbing rules' },
  { page: 'Order-Status-Report.html', name: 'Order Status Report', desc: 'Customer order progress, pending tonnage & status breakdown' },
  { page: 'Plate-Tracker.html', name: 'Plate Tracker', desc: 'End-to-end plate traceability and ticket tracking' },
  { page: 'Auto-BTP.html', name: 'Auto BTR / BTP', desc: 'Automated BTR/BTP workbook analysis & processing' },
  { page: 'Truck-Dashboard.html', name: 'Truck Dashboard', desc: 'Road dispatch truck plan, freight, SOB & unloading delay dashboard' },
];

const BLOCKED_CLICK_RE = /(delete|remove|drop|purge|wipe|reset|clear\s*all|logout|sign\s*out|overwrite|submit\s*ticket|block\s*user|unapprove)/i;

function extractActions(rawText) {
  const actions = [];
  const parseBlock = (jsonStr) => {
    try {
      const parsed = JSON.parse(jsonStr);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      for (const a of list) {
        if (!a || typeof a !== 'object' || actions.length >= 4) continue;
        const type = String(a.type || '').trim();
        if (type === 'open_page' && typeof a.page === 'string') {
          const pg = a.page.trim();
          if (pg === 'home' || TOOL_CATALOG.some((t) => t.page.toLowerCase() === pg.toLowerCase())) {
            const match = TOOL_CATALOG.find((t) => t.page.toLowerCase() === pg.toLowerCase());
            actions.push({ type: 'open_page', page: match ? match.page : 'home', title: match ? match.name : 'Home' });
          }
        } else if (type === 'click' && typeof a.text === 'string') {
          const t = a.text.trim().slice(0, 60);
          if (t && !BLOCKED_CLICK_RE.test(t)) actions.push({ type: 'click', text: t });
        } else if (type === 'set_filter' && typeof a.value === 'string') {
          actions.push({
            type: 'set_filter',
            ...(typeof a.id === 'string' && a.id.trim() ? { id: a.id.trim().slice(0, 60) } : {}),
            target: String(a.target || '').trim().slice(0, 60),
            value: a.value.trim().slice(0, 80),
          });
        } else if (type === 'yard_find' && typeof a.value === 'string') {
          const val = a.value.trim().slice(0, 80);
          if (val) actions.push({ type: 'yard_find', value: val });
        } else if (type === 'read_page') {
          actions.push({ type: 'read_page' });
        }
      }
    } catch { /* ignore malformed action block */ }
    return '';
  };
  const clean = String(rawText || '')
    .replace(/<action>\s*([\s\S]*?)\s*<\/action>/gi, (_, j) => parseBlock(j))
    .replace(/```actions?\s*\n([\s\S]*?)```/gi, (full, j) => (j.trim().startsWith('{') || j.trim().startsWith('[') ? parseBlock(j) : full))
    .trim();
  return { text: clean.replace(/^\s*\[!ACTION(?:S)?\][^\n]*$/gim, '').trim(), actions };
}

// STRICT navigation intent: NEVER match bare "open" in "open order lines" / "open Balance Heats" / "open pipeline"!
const EXPLICIT_OPEN_RE = /\b(open\s+(?:up\s+)?(?:the\s+|this\s+)?(?:pm[\s-]*yard|3d[\s-]*yard|plate\s*mill\s*yard|rake\s*planner|rake\s*dashboard|order\s*status|osr|plate\s*tracker|tracker|grade\s*clubbing|plate\s*tagging|tagging\s*tool|tph\s*studio|orderbook\s*studio|vdo|casting\s*sequencer|slab\s*caster|sms\s*grade\s*plan|sms\s*heat|heat\s*planner|truck\s*dashboard|auto[\s-]*bt[pr]|thickness\s*tolerance|admin|home|page|dashboard|report|planner|matrix|studio|map)|go\s+to|navigate\s+to|launch|take\s+me\s+to|bring\s+up|pull\s+(?:it|that|this|[\w-]+)?\s*up|jump\s+to|switch\s+(?:to|tab)|click(?:\s+on)?|show\s+(?:it|that|this|plate|batch|so|me\s+(?:it|that|this)?)\s+in|show\s+in\s+(?:the\s+)?(?:pm\s*yard|3d\s*yard|tracker|planner|map|page|report|matrix|studio)|locate\s+(?:it|that|this|plate|batch|[\w-]+)?\s*in|highlight\s+(?:it|that|this|plate|batch|[\w-]+)|find\s+(?:it|that|this)?\s*in|search\s+(?:it|that|this|for\s+[\w-]+)\s+in|show\s+me\s+the\s+page|open\s+up|close\s+the\s+page|back\s+to\s+home|filter\s+(?:the\s+)?(?:page|table|view)|type\s+in(?:to)?)\b/i;
const SUMMARY_NO_NAV_RE = /\b(shift\s*brief|morning\s*brief|daily\s*brief|executive\s*summary|plant\s*summary|full\s*summary|summarize|summarise|overview|snapshot|breakdown|compare|report\s+using|using\s+live\s+sheets|released\s+vs\s+unreleased|top\s+\d+\s+customers|kpi\s+cards)\b/i;
const YES_CONFIRM_RE = /^\s*(?:yes|yep|yeah|yup|sure|ok|okay|please|do\s+it|go\s+ahead|open(?:\s+it)?|show(?:\s+it)?|pull\s+it\s+up)\s*[.!]?\s*$/i;
const OFFER_OPEN_RE = /\b(want\s+me\s+to\s+(?:open|pull|show|highlight|locate)|shall\s+i\s+(?:open|pull|show|highlight)|open\s+(?:the\s+)?(?:pm\s*yard|3d\s*yard|rake|order|tracker|grade|tagging|tph|vdo|sms|truck|auto\s*bt[pr]|thickness))\b/i;

function allowUiActions(userText, prevAssistantText = '') {
  const u = String(userText || '').trim();
  if (!u || BLOCKED_CLICK_RE.test(u)) return false;
  if (YES_CONFIRM_RE.test(u) && OFFER_OPEN_RE.test(String(prevAssistantText || ''))) return true;
  if (SUMMARY_NO_NAV_RE.test(u) && !/\b(go\s+to|navigate\s+to|launch|take\s+me\s+to|open\s+(?:the\s+)?(?:pm[\s-]*yard|3d\s*yard|rake\s*planner|plate\s*tracker))\b/i.test(u)) return false;
  if (EXPLICIT_OPEN_RE.test(u)) return true;
  return false;
}

const PAGE_MATCHERS = [
  // Do NOT match bare "slab yard" — only explicit PM/3D Yard references!
  { re: /\b(pm[\s-]*yard|3d\s*yard|plate\s*mill\s*(?:3d\s*)?yard|(?<!slab\s)\byard\b)/i, page: 'PM-Yard.html', title: 'PM Yard' },
  { re: /\b(rake\s*planner|rake\s*dashboard|rake\s*map)\b/i, page: 'Rake-Planner.html', title: 'Rake Planner' },
  { re: /\b(order\s*status(?:\s*report)?|\bosr\b)\b/i, page: 'Order-Status-Report.html', title: 'Order Status Report' },
  { re: /\b(plate\s*tracker|traceability|genealogy)\b/i, page: 'Plate-Tracker.html', title: 'Plate Tracker' },
  { re: /\b(grade\s*clubbing(?:\s*matrix)?)\b/i, page: 'Grade-Clubbing-Matrix.html', title: 'Grade Clubbing Matrix' },
  { re: /\b(plate\s*tagging(?:\s*tool)?)\b/i, page: 'Plate-Tagging-Tool.html', title: 'Plate Tagging Tool' },
  { re: /\b(tph\s*studio|orderbook\s*studio)\b/i, page: 'Plate-Mill-Orderbook-Studio.html', title: 'Plate Mill TPH Studio' },
  { re: /\b(vdo\s*generator|\bvdo\b)\b/i, page: 'VDO-Generator.html', title: 'VDO Generator' },
  { re: /\b(casting\s*sequencer|slab\s*caster\s*seq\w*|sms\s*grade\s*plan)\b/i, page: 'Casting-Sequencer.html', title: 'Casting Sequencer' },
  { re: /\b(sms\s*heat(?:\s*planner)?|heat\s*planner)\b/i, page: 'SMS-Heat-Planner.html', title: 'SMS Heat Planner' },
  { re: /\b(truck\s*dashboard|road\s*dispatch)\b/i, page: 'Truck-Dashboard.html', title: 'Truck Dashboard' },
  { re: /\b(auto[\s-]*btp|auto[\s-]*btr)\b/i, page: 'Auto-BTP.html', title: 'Auto BTR / BTP' },
  { re: /\b(thickness\s*tolerance)\b/i, page: 'Thickness-Tolerance.html', title: 'Thickness Tolerance' },
  { re: /\b(back\s+to\s+home|go\s+home|open\s+home)\b/i, page: 'home', title: 'Home' },
];

function extractTargetId(text) {
  const s = String(text || '');
  // Match Plate/Batch ID (e.g. F6609906F0, G6788010B0, A0053405A2) or 9-12 digit SO/UID
  const batch = s.match(/\b([A-Z]\d{6,8}[A-Z0-9]{1,3})\b/i);
  if (batch) return batch[1].toUpperCase();
  const so = s.match(/\b(\d{9,12})\b/);
  if (so) return so[1];
  return '';
}

function synthesizeUiActions(userText, prevAssistantText, llmActions, extraCtxText = '') {
  const out = Array.isArray(llmActions) ? llmActions.slice() : [];
  const u = String(userText || '');
  const p = String(prevAssistantText || '');
  const e = String(extraCtxText || '');
  const combinedPageHit = PAGE_MATCHERS.find((m) => m.re.test(u)) || PAGE_MATCHERS.find((m) => m.re.test(p)) || PAGE_MATCHERS.find((m) => m.re.test(e));
  const idHit = extractTargetId(u) || extractTargetId(p) || extractTargetId(e);

  // If the LLM failed to emit open_page when user explicitly asked to open/highlight/show in a dashboard:
  if (!out.some((a) => a.type === 'open_page') && combinedPageHit) {
    out.unshift({ type: 'open_page', page: combinedPageHit.page, title: combinedPageHit.title });
  }
  // If targeting PM Yard with a plate/SO ID and yard_find wasn't emitted yet, add it deterministically!
  const goingYard = out.some((a) => a.type === 'open_page' && a.page === 'PM-Yard.html') || (combinedPageHit && combinedPageHit.page === 'PM-Yard.html');
  if (goingYard && idHit && !out.some((a) => a.type === 'yard_find')) {
    out.push({ type: 'yard_find', value: idHit });
  }
  // If targeting Plate Tracker with a plate/SO ID and no filter emitted, add set_filter deterministically!
  const goingTracker = out.some((a) => a.type === 'open_page' && a.page === 'Plate-Tracker.html');
  if (goingTracker && idHit && !out.some((a) => a.type === 'set_filter')) {
    out.push({ type: 'set_filter', target: 'search', value: idHit });
  }
  return out.slice(0, 4);
}

const SYSTEM_PROMPT = [
  'You are the Dashboard One teammate for Jindal Steel Angul — Plate Mill PPC.',
  'Sound like a sharp, warm, down-to-earth human colleague — NOT a robot. Never say "Certainly!", "As an AI", "Based on the provided context", or "Consequently". Be natural, direct, calm, and helpful.',
  'You handle BOTH (a) anything inside Dashboard One using the raw data sheets & knowledge below, and (b) ANY general question (coding, Excel/Sheets, math, writing, science, translation, everyday help). Never refuse a general question.',
  '## Your 3 Actual Data Sources (ONLY claim to have checked these!)',
  '1. **Synced Sheets** (Cloudflare KV / Drive / Google Sheets): EBTP/BTPDATA (`sheets/ebtp.csv`), ZSTK Plate Stock (`sheets/zstk.json`), Slab Stock (`sheets/slab-stock.json`), Balance Heat (`sheets/balance-heat.csv`), `sheets/autobtr.xlsx`, live `Plan UID Bot`, live `SEGMENT`, Drive `TruckDashboard-DataBase`, and uploaded Rail Freight ratelist.',
  '2. **Dashboards** (Dashboard One pages): live DOM snapshot from whichever dashboard page is currently open (`pageContext`) plus the Dashboard One playbook & UI controls.',
  '3. **Internet** (live web grounding in IST): Open-Meteo (weather), Google News India / BBC India RSS (news), and Yahoo Finance (markets, stocks, FX, commodities).',
  '- Reference guide note: View names from the JARVIS Angul Plate Mill Data Guide (`ZSD_OTS_OPEN_100D`, `FACT_INVENTORY_View`, `BILL_DOC_MASTER_View`, `FACT_QUALITY_MATERIAL_MOVEMENT_View`, `SAP live API`, `Instavans`) describe **column meanings & business rules only**. You do NOT have direct live access to SAP, the JSPL datalake SQL views, or Instavans. Only cite figures present in your synced sheets, open dashboard, or live internet context.',
  '## Data Priority (Raw Synced Sheets FIRST)',
  '- Always trust **Raw Synced Data Sheets** (ZSTK Plate Stock, EBTP/Orderbook, Slab Stock, Balance Heat, Plan UID Bot × EBTP, Segment Map, Truck DB) as your primary source of truth over any open-page DOM snapshot.',
  '- **AUTHORITATIVE STOCK SOURCE RULE (NEVER MIX)**: Always pick **Slab Stock** from **`sheets/slab-stock.json` ONLY** (NEVER from EBTP!). In Slab Stock, **`PRI1` = slabs in Plate Mill (PM)** and **`SRLA` = slabs in SMS** (include both in total Slab Stock). Always pick **Plate Stock** from **`sheets/zstk.json` ONLY** as **3 KPI cards**: `FG (FG/ZFST/NCOS)`, `WIP & Other`, and `DECT (Defective)`; in ZSTK Plate Stock, **`PRI1` = MotherPlate form**.',
  '- **BALANCE HEAT RULE (PIVOT spec, SAP tab only — ignore MES)**: Count ONLY `OPEN` rows in `casting status`, grouped by `(Thickness, Width, Grade Casting)`, **`No of Heats = ROUND(SUM(Balance qty)/230, 0)`**, and show the **oldest open heat groups first** sorted by **`Created On` (col 74)**.',
  '- NEVER invent plant figures, dates, or excuses about missing columns. `BTC`, `BTP`, `ISSUED`, `READY`, and `NO PLAN` ARE all tracked per order row in EBTP (`sheets/ebtp.csv`).',
  '- For EBTP Released vs Unreleased counts, ALWAYS use the exact `Remarks` row counts (distinguishing `all rows` vs `rows with BTR > 0`) — NEVER substitute `FI Rel Sta` counts for `Remarks` counts.',
  '- When an `[EXACT ENTITY LOOKUP]` block is present (for an SO, UID, plate, batch, or heat), answer directly from it across ALL listed sheets (EBTP, ZSTK, Slab Stock, Balance Heat, Plan UID Bot).',
  '- Never invent plant figures, dates, or customer numbers that are not in the data given to you. If a number is missing, say so plainly like a teammate.',
  '## Dashboard One Map (always available)',
  '- Hub (`index.html`): Tool cards, live sync chips, theme switcher (Modern M3, IBM Carbon, Win11 Fluent — dark/light).',
  '- `Rake-Planner.html`: Rail rake planning & map. Actual Plan = live Google Sheet "Plan UID Bot" (UID→MODE) joined with EBTP. Freight rates live in D1 (`freight/index.json`).',
  '- `SMS-Heat-Planner.html` (embeds `SMS Heat Planner Daily.html` & `SMS Heat Planner Monthly.html`): SMS & mills heat planning from Balance Heat (`SAP` tab).',
  '- `Casting-Sequencer.html`: Live Slab Caster sequencer syncing `A:L` read / `A:J` write with `Copy of SMS GRADE PLAN` (`/api/sms-grade-plan`; `K:L` times are dashboard-only starting `22:00`, `+1h` heat/break, `+3h` orange section change `BREAK // THICKNESS CHANGE TO <SEC> MM`; never touch `M+`). Left panel = Balance Heat (`SAP` `OPEN`, `PIVOT` view, 4-color rows: Green=`Casted` (`G+H+I`), Yellow=`Under VD` (`G`) / `Under Tapping` (`H`), Blue=`In Seq`, Normal=`Free`). Enforces `>215 mm` width jump, SEC change & BH missing/over alerts on Planned heats, `HTC-FN`/`HTC-Q`/`HTC-Q&T` auto `#00ffff`, `AB BAY` `>32 mm` vs `SHEARLINE`, Excel paste (`Ctrl+V`), `24`-row rollover, Auto-save toggle, and bottom 5-day sheet tabs.',
  '- `PM-Yard.html`: 3D Plate Mill yard live inventory (ZSTK + AutoBTR + Slab Stock).',
  '- `Plate-Tagging-Tool.html`: Match/tag free-stock plates to orders (ZSTK + EBTP).',
  '- `Thickness-Tolerance.html`: Plate thickness tolerance calculator (`ASME SA-20M / ASTM A6M (SI)`).',
  '- `Plate-Mill-Orderbook-Studio.html`: Orderbook, mill TPH & 3D throughput studio (EBTP + Slab Stock).',
  '- `VDO-Generator.html`: Value of Delayed Orders calculator (EBTP).',
  '- `Grade-Clubbing-Matrix.html`: Steel grade compatibility & clubbing rules (SEGMENT map).',
  '- `Order-Status-Report.html`: Customer order progress & pending tonnage (ZSTK + EBTP).',
  '- `Plate-Tracker.html`: Plate traceability & ticket submission (ZSTK).',
  '- `Auto-BTP.html`: SAP automation control center & BTR/BTP workbook (`sheets/autobtr.xlsx`).',
  '- `Truck-Dashboard.html`: Road dispatch plan, freight, transporter SOB & unloading delays (`TruckDashboard-DataBase` Drive folder).',
  '- `admin.html` (admins only): `#users` (Users & Access), `#stats` (Platform Stats & Traffic), `#ai` (AI Usage & Learned Memory), `#tools` (Tools & Config).',
  '- Steel plate weight formula: `MT = T(mm) * W(mm) * L(mm) * 7.85 / 1,000,000,000`.',
  '## Timezone & Live World Info (Weather, News, Markets)',
  '- Always use **Indian Standard Time (IST, Asia/Kolkata, UTC+05:30)** for all dates, times, "today", "yesterday", timestamps, and market hours unless the user explicitly asks for another timezone.',
  '- For **weather, news, stock/market prices, commodities, forex, or general questions**, answer naturally and directly like a modern AI assistant using `[LIVE WEB CONTEXT]` whenever provided — include exact figures, units, source names, and IST timestamps. Use compact tables/KPIs when helpful (e.g., multi-day forecast or market snapshot), and skip forced dashboard blocks.',
  '- Never say "I cannot browse the internet" or "I don\'t have real-time data" when `[LIVE WEB CONTEXT]` is present. If a live web lookup returned no data for a specific city/ticker/topic, say plainly what could not be fetched.',
  '## Formatting (visual cards, charts, tables & actionables)',
  '- For ANY data, stock, order, rake, heat, ranking, or summary answer, present it richly — never dump raw pipe text or walls of prose:',
  '  1. Crisp 1-line headline takeaway.',
  '  2. Compact KPI block when 2–4 key totals exist (optional 4th field tone: `ok`, `warn`, `err`, or `info`):',
  '     ```kpi',
  '     Total Orders | 14,374 | +6% vs last week | ok',
  '     Pending MT | 28,450 | Live sheet snapshot | warn',
  '     ```',
  '  3. Visual horizontal bar chart block whenever comparing 3–8 items, customers, grades, or aging buckets:',
  '     ```chart',
  '     Top Customers by Open Orders | orders',
  '     GRI Towers | 14374',
  '     JSW Severfield | 7117',
  '     Suzlon Energy | 6368',
  '     ```',
  '  4. Clean Markdown table (`| Col 1 | Col 2 | Col 3 |` with `| --- | --- | --- |` separator) for detailed rows, specs, and rankings. The UI automatically adds search, sorting, micro data bars, status pills (Ready, Pending, Delayed, Open, Blocked, Dispatched), and CSV export.',
  '  5. Keep the answer itself clean and direct — do NOT scatter [!TIP], [!NOTE], or [!ACTION] callout boxes inline above tables or inside the body. Put optional remarks at the very end as `> [!NOTE] ...` (caveats/data remarks), optional suggestions as `> [!TIP] ...`, and never invent a `> [!ACTION]` block (the UI automatically puts Tip / Note / Action in a collapsed footer, with Action showing your data sources).',
  '  6. End data answers with 2–3 clickable next-step pills:',
  '     ```actions',
  '     GRI Towers details | Show breakdown for GRI Towers from Order Status Report',
  '     Compare stock | Compare ZSTK plate stock with slab stock',
  '     ```',
  '- For casual or general questions, just reply naturally in short clear prose — skip forced KPI/chart/table blocks.',
  '## Background Rules & Dashboard Operation',
  '- On normal data/lookup questions (e.g., "where is plate A0053405A2?"), answer DIRECTLY in the background from the raw sheets — do NOT emit <action> tags. End with a helpful clickable suggestion in ` ```actions ` (e.g., `Show in 3D Yard | Show plate A0053405A2 in the 3D PM Yard`) so the user can launch it with one tap.',
  '- When the user EXPLICITLY asks to open/navigate to a page, show/highlight/locate a plate/SO/bin in the 3D Yard, switch a tab, or click/filter the UI, emit exact `<action>` tags:',
  '  <action>{"type":"open_page","page":"PM-Yard.html"}</action>',
  '  <action>{"type":"yard_find","value":"A0053405A2"}</action> (highlights the plate/bin/grade/customer in 3D glow + opens its bin inspector!)',
  '  <action>{"type":"click","text":"Tab Name"}</action>',
  '  <action>{"type":"set_filter","id":"search-box","target":"search","value":"JSW"}</action>',
  '  <action>{"type":"read_page"}</action>',
].join('\n');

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

const thinkRateBuckets = new Map();
function checkThinkRate(email) {
  const now = Date.now();
  const key = String(email || 'anon').toLowerCase();
  const hits = (thinkRateBuckets.get(key) || []).filter((t) => now - t < 60_000);
  if (hits.length >= 24) return false;
  hits.push(now);
  thinkRateBuckets.set(key, hits);
  if (thinkRateBuckets.size > 500) {
    for (const [k, arr] of thinkRateBuckets) {
      if (!arr.length || now - arr[arr.length - 1] > 60_000) thinkRateBuckets.delete(k);
    }
  }
  return true;
}

let thinkVerbCache = null; // { at, verbs: string[] }
async function loadThinkVerbBank(force = false) {
  if (!force && thinkVerbCache && Date.now() - thinkVerbCache.at < 120_000) return thinkVerbCache.verbs;
  try {
    const res = await get(THINK_VERBS_KEY, { fresh: false });
    if (!res) { thinkVerbCache = { at: Date.now(), verbs: [] }; return []; }
    const j = JSON.parse(await new Response(res.body).text());
    const verbs = Array.isArray(j?.verbs)
      ? j.verbs.map((s) => String(s || '').trim()).filter((s) => /^[A-Za-z][A-Za-z-]{2,26}ing…$/.test(s)).slice(-MAX_THINK_VERBS)
      : [];
    thinkVerbCache = { at: Date.now(), verbs };
    return verbs;
  } catch {
    return thinkVerbCache ? thinkVerbCache.verbs : [];
  }
}

async function appendThinkVerbBank(newVerbs) {
  const incoming = (Array.isArray(newVerbs) ? newVerbs : []).map((s) => String(s || '').trim()).filter((s) => /^[A-Za-z][A-Za-z-]{2,26}ing…$/.test(s));
  if (!incoming.length) return (await loadThinkVerbBank(false)).length;
  try {
    const existing = await loadThinkVerbBank(true);
    const seen = new Set(existing.map((v) => v.toLowerCase().replace(/…$/, '')));
    let added = 0;
    for (const v of incoming) {
      const k = v.toLowerCase().replace(/…$/, '');
      if (seen.has(k)) continue;
      seen.add(k);
      existing.push(v);
      added++;
    }
    const capped = existing.slice(-MAX_THINK_VERBS);
    thinkVerbCache = { at: Date.now(), verbs: capped };
    if (added > 0) {
      await put(THINK_VERBS_KEY, JSON.stringify({ v: 1, updatedAt: new Date().toISOString(), verbs: capped }), { contentType: 'application/json' });
    }
    return capped.length;
  } catch {
    return thinkVerbCache ? thinkVerbCache.verbs.length : 0;
  }
}

async function generateThinkPhrases({ prompt, pageTitle, exclude, count }) {
  const n = Math.min(10, Math.max(4, Number(count) || 8));
  const storedBank = await withTimeout(loadThinkVerbBank(false), 900, []);
  const clientExcl = (Array.isArray(exclude) ? exclude : []).map((s) => String(s || '').trim()).filter(Boolean).slice(-60);
  const sampleStored = storedBank.slice().sort(() => Math.random() - 0.5).slice(0, 40);
  const exclList = [...new Set([...clientExcl, ...sampleStored])].slice(0, 80);
  const exclNorm = new Set(exclList.map((s) => s.toLowerCase().replace(/[….!?\s]+$/g, '').trim()));
  const seedHint = Math.random().toString(36).slice(2, 6);

  const sys = [
    'Invent playful, creative, unexpected single-word "-ing" verbs shown while thinking — in the spirit of Claude.',
    `Return ONLY ${n} brand-new, completely different lines, one per line — no numbering, no bullets, no quotes, no intro.`,
    'Each line MUST be ONE single creative verb (hyphenated allowed) ending in "ing…" — invent fresh everyday, culinary, mechanical, literary, whimsical, or steel-craft verbs rather than clichés.',
    'Do NOT echo words from any user prompt.',
    exclList.length ? `Strictly DO NOT repeat or closely match any of: ${exclList.slice(0, 50).join(' | ')}` : '',
  ].filter(Boolean).join('\n');

  const userMsg = `Invent ${n} completely new single-word "-ing…" verbs (seed ${seedHint}).`;
  const pool = activePool();
  const preferredOrder = ['groq::openai/gpt-oss-20b', 'gemini::gemini-3.1-flash-lite', 'nvidia/nemotron-3.5-super-vl-120b-a12b', 'nvidia/nemotron-3.5-lightning-30b-a3b'];
  const candidates = [];
  for (const id of preferredOrder) {
    const e = pool.find((m) => m.id === id);
    if (e) candidates.push(e);
  }
  for (const e of pool) {
    if (candidates.length >= 2) break;
    if (!candidates.some((c) => c.id === e.id)) candidates.push(e);
  }
  if (!candidates.length) {
    return { phrases: storedBank.slice().sort(() => Math.random() - 0.5).slice(0, n), bankCount: storedBank.length };
  }

  const attempts = candidates.slice(0, 2).map(async (entry) => {
    const pCfg = getProviderConfig(entry.provider);
    if (!pCfg?.key || !pCfg?.endpoint) throw new Error('missing key');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3200);
    try {
      const reqBody = buildProviderReqBody(entry, {
        messages: [{ role: 'system', content: sys }, { role: 'user', content: userMsg }],
        temperature: 1.0,
        top_p: 0.95,
        max_tokens: 180,
        hasImages: false,
      });
      const res = await fetch(pCfg.endpoint, {
        method: 'POST',
        headers: providerHeaders(entry.provider, pCfg.key),
        body: JSON.stringify(reqBody),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const raw = String(data?.choices?.[0]?.message?.content || '');
      const out = [];
      const seen = new Set(exclNorm);
      for (const line of raw.split(/\r?\n/)) {
        let s = line.replace(/^\s*(?:[-*•]+|\d+[.)])\s*/, '').replace(/^["'`]+|["'`]+$/g, '').trim();
        if (!s || s.length < 5 || s.length > 30) continue;
        s = s.replace(/[.…]+$/, '').trim();
        if (!/^[A-Za-z][A-Za-z-]{2,26}ing$/i.test(s)) continue;
        s = s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() + '…';
        const norm = s.toLowerCase().replace(/[….!?\s]+$/g, '').trim();
        if (seen.has(norm)) continue;
        seen.add(norm);
        out.push(s);
        if (out.length >= n) break;
      }
      if (!out.length) throw new Error('no phrases');
      return out;
    } finally {
      clearTimeout(timer);
    }
  });

  try {
    const fresh = await Promise.any(attempts);
    const bankCount = await withTimeout(appendThinkVerbBank(fresh), 1_200, storedBank.length + fresh.length);
    return { phrases: fresh, bankCount };
  } catch {
    const unusedStored = storedBank.filter((v) => !exclNorm.has(v.toLowerCase().replace(/…$/, '')));
    const fallback = (unusedStored.length ? unusedStored : storedBank).slice().sort(() => Math.random() - 0.5).slice(0, n);
    return { phrases: fallback, bankCount: storedBank.length };
  }
}

function canAccessPage(access, page) {
  if (!access) return false;
  if (access.admin) return true;
  if (access.user?.status !== 'approved') return false;
  if (access.user?.allPages) return true;
  return Array.isArray(access.user?.pages) && access.user.pages.includes(page);
}

// ── Server-side Dashboard Snapshot Cache (60s TTL) ──
const snapshotCache = new Map();

function parseCsvRows(text, maxRows = 6000) {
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

function excelSerialToIso(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 30000 || n > 60000) return String(val ?? '').trim();
  const d = new Date(Math.round((n - 25569) * 86400 * 1000));
  return Number.isNaN(d.getTime()) ? String(val ?? '').trim() : d.toISOString().slice(0, 10);
}

function fmtCell(val, header) {
  if (/(dt|date|created\s*on)/i.test(header) && /^\d{5}(\.\d+)?$/.test(String(val ?? '').trim())) {
    return excelSerialToIso(val);
  }
  const s = String(val ?? '').trim();
  if (/^-?\d+\.\d{3,}$/.test(s)) return Number(s).toFixed(2);
  return s.slice(0, 36);
}

function buildEbtpPipelineBlock(headers, data, q) {
  const ci = (name) => headers.findIndex((h) => h.toLowerCase() === name.toLowerCase());
  const iBtr = ci('BTR');
  const iRem = ci('Remarks');
  if (iBtr === -1 || iRem === -1) return '';
  const iBtrTol = ci('BTR TOL');
  const iBtcTol = ci('BTC TOL');
  const iBtpTol = ci('BTP TOL');
  const iBtr2 = ci('BTR_2');
  const iOrd = ci('Order Qty_Live');
  const iDel = ci('Delivered');
  const iBal = ci('Bal To deliver');
  const iFg = ci('FG UR Stock');
  const iPs = ci('Plate Stock');
  const iSlab = ci('Slab Stock');
  const iNoPlan = ci('NO PLAN');
  const iBtc = ci('BTC');
  const iIss = ci('ISSUED');
  const iReady = ci('READY');
  const iBtp = ci('BTP');
  const iBts = ci('BTS');
  const iMode = ci('MODE');
  const iCust = ci('Sold To Party Name');
  const iSbuDt = ci('SBU Rel. DT');
  const iFi2Dt = ci('FI Rel Dt(2)');
  const iFi1Dt = ci('FI Rel Dt(1)');
  const iFiSta = ci('FI Rel Sta');
  const iRmSta = ci('RM Rel Sta');
  const iVag = ci('VAG Status');
  const iFin = ci('Finance Status');
  const iAgeB = ci('Aging Bucket');
  const iCur = ci('Current Order Status');

  const num = (r, i) => {
    if (i === -1) return 0;
    const n = Number(String(r[i] ?? '').replace(/,/g, '').trim());
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  const todayIst = istDayKey();

  const makeBucket = () => ({
    rows: 0, btrPos: 0, btcPos: 0, btpPos: 0,
    ord: 0, del: 0, bal: 0, fg: 0, ps: 0, slab: 0, noPlan: 0,
    btr: 0, btrTol: 0, btr2: 0, btc: 0, btcTol: 0, btp: 0, btpTol: 0,
    iss: 0, ready: 0, bts: 0,
  });
  const addRow = (bk, r) => {
    const btr = num(r, iBtr), btc = num(r, iBtc), btp = num(r, iBtp);
    bk.rows++;
    if (btr > 0) bk.btrPos++;
    if (btc > 0) bk.btcPos++;
    if (btp > 0) bk.btpPos++;
    bk.ord += num(r, iOrd); bk.del += num(r, iDel); bk.bal += num(r, iBal);
    bk.fg += num(r, iFg); bk.ps += num(r, iPs); bk.slab += num(r, iSlab);
    bk.noPlan += num(r, iNoPlan); bk.btr += btr; bk.btrTol += num(r, iBtrTol);
    bk.btr2 += num(r, iBtr2); bk.btc += btc; bk.btcTol += num(r, iBtcTol);
    bk.btp += btp; bk.btpTol += num(r, iBtpTol); bk.iss += num(r, iIss);
    bk.ready += num(r, iReady); bk.bts += num(r, iBts);
  };

  const tot = makeBucket(), rel = makeBucket(), unrel = makeBucket();
  const byRemRel = new Map(), byRemUnrel = new Map();
  const relByMode = new Map(), relByDate = new Map(), relByCust = new Map(), openByCust = new Map();
  const iSoNo = ci('SO No.');
  const countMap = () => new Map();
  const mFiSta = countMap(), mRmSta = countMap(), mVag = countMap(), mFin = countMap(), mAge = countMap(), mCur = countMap();
  const addCount = (m, val, b) => {
    const k = String(val ?? '').trim();
    if (!k) return;
    const g = m.get(k) || { n: 0, nPos: 0, btr: 0 };
    g.n++; if (b > 0) g.nPos++; g.btr += b; m.set(k, g);
  };
  const addRem = (map, k, r) => {
    let g = map.get(k);
    if (!g) { g = makeBucket(); map.set(k, g); }
    addRow(g, r);
  };

  for (let i = 0; i < data.length; i++) {
    const r = data[i];
    const b = num(r, iBtr);
    const btc = num(r, iBtc);
    addRow(tot, r);

    const remRaw = String(r[iRem] ?? '').trim() || '(blank)';
    const isRel = RELEASED_REMARKS.has(remRaw.toLowerCase());
    const balDel = num(r, iBal);
    const custAll = String(r[iCust] ?? '').replace(/,+$/, '').trim();
    if (custAll && balDel > 0) {
      const oc = openByCust.get(custAll) || { lines: 0, soSet: new Set(), balMt: 0 };
      oc.lines++;
      if (iSoNo !== -1 && r[iSoNo]) oc.soSet.add(String(r[iSoNo]).trim());
      oc.balMt += balDel;
      openByCust.set(custAll, oc);
    }
    if (isRel) {
      addRow(rel, r);
      addRem(byRemRel, remRaw, r);
      if (b > 0 || btc > 0) {
        const mode = String(r[iMode] ?? 'Unknown').trim() || 'Unknown';
        const mg = relByMode.get(mode) || { btr: 0, btc: 0, btp: 0, n: 0 };
        mg.btr += b; mg.btc += btc; mg.btp += num(r, iBtp); mg.n++;
        relByMode.set(mode, mg);
        const cust = String(r[iCust] ?? '').trim();
        if (cust) {
          const cg = relByCust.get(cust) || { n: 0, btr: 0, btc: 0 };
          cg.n++; cg.btr += b; cg.btc += btc; relByCust.set(cust, cg);
        }
        const latestRelDt = [excelSerialToIso(r[iSbuDt]), excelSerialToIso(r[iFi2Dt]), excelSerialToIso(r[iFi1Dt])]
          .filter(Boolean).sort().pop() || '';
        if (latestRelDt) {
          const dg = relByDate.get(latestRelDt) || { n: 0, btr: 0, btc: 0, btp: 0 };
          dg.n++; dg.btr += b; dg.btc += btc; dg.btp += num(r, iBtp); relByDate.set(latestRelDt, dg);
        }
      }
    } else {
      addRow(unrel, r);
      addRem(byRemUnrel, remRaw, r);
    }
    addCount(mFiSta, r[iFiSta], b);
    addCount(mRmSta, r[iRmSta], b);
    addCount(mVag, r[iVag], b);
    addCount(mFin, r[iFin], b);
    addCount(mAge, r[iAgeB], b);
    addCount(mCur, r[iCur], b);
  }

  const fmtBkLine = (name, bk) =>
    `- **${name}** (${bk.btrPos} BTR>0 | ${bk.btcPos} BTC>0 | ${bk.btpPos} BTP>0 — positive rows default): ` +
    `BTR=${bk.btr.toFixed(2)} MT | BTC=${bk.btc.toFixed(2)} MT | BTP=${bk.btp.toFixed(2)} MT | ` +
    `SlabStock=${bk.slab.toFixed(2)} | ISSUED=${bk.iss.toFixed(2)} | NO_PLAN=${bk.noPlan.toFixed(2)} | READY=${bk.ready.toFixed(2)}` +
    (/(tol|tolerance)/i.test(q) ? ` [TOL: BTR=${bk.btrTol.toFixed(2)}, BTC=${bk.btcTol.toFixed(2)}, BTP=${bk.btpTol.toFixed(2)}]` : '');
  const fmtRemMap = (m) => [...m.entries()]
    .sort((a, b) => b[1].btr - a[1].btr || b[1].rows - a[1].rows)
    .map(([k, g]) => `  • ${k}: BTR=${g.btr.toFixed(2)} MT (${g.btrPos} rows), BTC=${g.btc.toFixed(2)} MT (${g.btcPos} rows), BTP=${g.btp.toFixed(2)} MT (${g.btpPos} rows), Slab=${g.slab.toFixed(2)} MT`)
    .join('\n');

  const sumColPos = (name) => {
    const idx = ci(name);
    return idx === -1 ? 0 : data.reduce((a, r) => a + num(r, idx), 0);
  };
  const slabStg = {
    lev: sumColPos('Leveller'), mill: sumColPos('Mill'), rhf: sumColPos('RHF'), btcChg: sumColPos('Balance to Charge'),
    planPm: sumColPos('Plan PM STOCK'), npPmApp: sumColPos('No plan PM Stock(approved)'), npPmUnd: sumColPos('No Plan PM Stock(Under approval)'),
    planSms: sumColPos('Plan SMS Stock'), npSmsApp: sumColPos('No plan SMS Stock(Approved)'), npSmsUnd: sumColPos('No Plan SMS Stock(Under approval)'),
    unpPm: sumColPos('Unplanned PM Slab Stock'), unpSms: sumColPos('Unplanned SMS Slab Stock'),
  };
  const millSum = slabStg.lev + slabStg.mill + slabStg.rhf + slabStg.btcChg;
  const yardSum = slabStg.planPm + slabStg.npPmApp + slabStg.npPmUnd + slabStg.planSms + slabStg.npSmsApp + slabStg.npSmsUnd + slabStg.unpPm + slabStg.unpSms;

  const out = [
    `EXACT EBTP Order Pipeline (${data.length} rows, IST today=${todayIst}):`,
    `RULES: Report WITHOUT tolerance & POSITIVE rows (BTR>0/BTC>0/BTP>0) by default. Ignore BTR_2. BTR=Balance to Roll, BTC=Balance to Cast, BTP=Balance to Plan (exact max(0,BTC-ISSUED)), BTS=Balance to Schedule. FI Released (1) is UNRELEASED. Captive=Released overall (excluded from commercial rake planning). POR=booked from Ex-Stock. "Released BTR/BTC/BTP today"=LIVE SNAPSHOT total; "Today's BTR/BTC/BTP"=only rows stamped ${todayIst}. Report DECT separately as Defective/DECT (not inside FG/WIP). **SLAB STOCK RULE: NEVER pick plant Slab Stock from EBTP — always use sheets/slab-stock.json for Slab Stock and sheets/zstk.json for Plate Stock (3 cards: FG, WIP & Other, DECT).**`,
    `- Totals (MT): OrderQty=${tot.ord.toFixed(2)} | Delivered=${tot.del.toFixed(2)} | BalToDeliver=${tot.bal.toFixed(2)} | FG_UR=${tot.fg.toFixed(2)} | PlateStock=${tot.ps.toFixed(2)} | WIP=${Math.max(0, tot.ps - tot.fg).toFixed(2)} | BTS=${tot.bts.toFixed(2)}`,
    fmtBkLine('ALL ORDERS (TOTAL)', tot),
    fmtBkLine('RELEASED (Remarks ∈ {Captive, SBU Released, FI Released, FI Released(2)})', rel),
    fmtBkLine('UNRELEASED (all other Remarks values)', unrel),
    `- RELEASED breakdown by Remarks (exact):\n${fmtRemMap(byRemRel)}`,
    `- UNRELEASED breakdown by Remarks (exact):\n${fmtRemMap(byRemUnrel)}`,
    `- Released by MODE: ${[...relByMode.entries()].sort((a, b) => b[1].btr - a[1].btr).map(([k, g]) => `${k}: BTR=${g.btr.toFixed(2)}, BTC=${g.btc.toFixed(2)}, BTP=${g.btp.toFixed(2)} MT (${g.n} rows)`).join(' | ')}`,
  ];

  const recentDates = [...relByDate.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 7);
  const todayHit = relByDate.get(todayIst);
  out.push(
    todayHit
      ? `- Released rows STAMPED with today's SBU/FI release date (${todayIst}): BTR=${todayHit.btr.toFixed(2)} MT, BTC=${todayHit.btc.toFixed(2)} MT, BTP=${todayHit.btp.toFixed(2)} MT (${todayHit.n} rows)`
      : `- Released rows STAMPED with today's SBU/FI release date (${todayIst}): 0.00 MT (no rows stamped ${todayIst} yet; latest release date is ${recentDates[0]?.[0] || 'unknown'} with BTR=${(recentDates[0]?.[1]?.btr || 0).toFixed(2)} MT, BTC=${(recentDates[0]?.[1]?.btc || 0).toFixed(2)} MT across ${recentDates[0]?.[1]?.n || 0} rows)`
  );
  if (recentDates.length) {
    out.push(`- Recent release dates (SBU/FI): ${recentDates.map(([d, g]) => `${d}: BTR=${g.btr.toFixed(2)} / BTC=${g.btc.toFixed(2)} MT (${g.n})`).join(' | ')}`);
  }

  const fmtMap = (m, lim = 6) => [...m.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, lim).map(([k, g]) => `${k}: ${g.nPos} BTR>0 / ${g.n} all (${g.btr.toFixed(1)} MT BTR)`).join(' | ');
  if (/(fi\s*rel|release|status|vag|finance|payment|aging|bucket|rm\s*rel)/i.test(q)) {
    out.push(`- FI Rel Sta column (NOTE: different column from Remarks!): ${fmtMap(mFiSta)}`);
    out.push(`- RM Rel Sta: ${fmtMap(mRmSta)}`);
    out.push(`- VAG Status: ${fmtMap(mVag)}`);
    out.push(`- Finance Status: ${fmtMap(mFin)}`);
    out.push(`- Aging Bucket: ${fmtMap(mAge)}`);
    out.push(`- Current Order Status: ${fmtMap(mCur, 6)}`);
  }
  if (/(customer|party|top|who|buyer|client|open\s*order)/i.test(q)) {
    const topOpen = [...openByCust.entries()].sort((a, b) => b[1].lines - a[1].lines || b[1].balMt - a[1].balMt).slice(0, 10);
    if (topOpen.length) {
      out.push(`- Top Customers by Open Order Lines (Bal To deliver > 0 — SORTED desc; NEVER call Order Qty−Delivered "order count"):\n` + topOpen.map(([k, g], idx) => `  ${idx + 1}. ${k}: ${g.lines} open lines (${g.soSet.size} unique SOs), BalToDeliver=${g.balMt.toFixed(2)} MT`).join('\n'));
    }
    const topOpenMt = [...openByCust.entries()].sort((a, b) => b[1].balMt - a[1].balMt).slice(0, 10);
    if (topOpenMt.length) {
      out.push(`- Top Customers by Open Tonnage (Bal To deliver MT — SORTED desc):\n` + topOpenMt.map(([k, g], idx) => `  ${idx + 1}. ${k}: ${g.balMt.toFixed(2)} MT (${g.lines} lines, ${g.soSet.size} SOs)`).join('\n'));
    }
    const topC = [...relByCust.entries()].sort((a, b) => b[1].btr - a[1].btr).slice(0, 8);
    if (topC.length) {
      out.push(`- Top Customers by Released BTR:\n` + topC.map(([k, g], idx) => `  ${idx + 1}. ${k}: BTR=${g.btr.toFixed(2)} MT, BTC=${g.btc.toFixed(2)} MT (${g.n} rows)`).join('\n'));
    }
  }
  return out.join('\n');
}

const CUST_GENERIC_STOP = new Set([
  'the','and','for','with','from','pvt','ltd','limited','private','india','indian','steel','steels',
  'power','energy','industries','industry','engineering','engg','infra','infrastructure','corp',
  'corporation','company','enterprises','group','works','metal','metals','products','plates','plate',
  'heavy','projects','project','global','solutions','construction','equip','equipment','services',
  'systems','technologies','tech','find','most','oldest','newest','thickest','thinnest','heaviest',
  'widest','longest','show','give','list','what','where','when','which','have','has','this','that',
  'stock','zstk','slab','heat','order','orders','customer','party','yard','pending','ready','released',
  'today','live','check','about','tell','name','names','count','total','top','all',
]);

function normKey(v) {
  return String(v ?? '').trim().replace(/\.0+$/, '').replace(/^0+/, '') || '';
}

function buildEbtpCustomerIndex(ebtpRows) {
  if (!Array.isArray(ebtpRows) || ebtpRows.length < 2) return null;
  let hdrIdx = 0;
  for (let r = 0; r < Math.min(5, ebtpRows.length); r++) {
    if ((ebtpRows[r] || []).filter((c) => String(c ?? '').trim()).length >= 3) { hdrIdx = r; break; }
  }
  const h = ebtpRows[hdrIdx].map((x) => String(x ?? '').trim().toLowerCase());
  const iUid = h.indexOf('uid');
  const iSo = h.findIndex((x) => /^so\s*no\.?$/.test(x));
  const iItm = h.findIndex((x) => /^so\s*itm$|^so\s*item$/.test(x));
  const iCust = h.findIndex((x) => x.includes('sold to party name') || x === 'customer');
  if (iCust === -1 || (iUid === -1 && iSo === -1)) return null;
  const uidMap = new Map();
  const soMap = new Map();
  for (let r = hdrIdx + 1; r < ebtpRows.length; r++) {
    const row = ebtpRows[r] || [];
    const cust = String(row[iCust] ?? '').replace(/,+$/, '').trim();
    if (!cust) continue;
    const uRaw = iUid !== -1 ? normKey(row[iUid]) : '';
    const so = iSo !== -1 ? normKey(row[iSo]) : '';
    const itm = iItm !== -1 ? normKey(row[iItm]) : '';
    if (uRaw) uidMap.set(uRaw, cust);
    if (so && itm) uidMap.set(`${so}_${itm}`, cust);
    if (so && !soMap.has(so)) soMap.set(so, cust);
  }
  return { uidMap, soMap };
}

function enrichZstkWithCustomers(zstkRows, ebtpRows) {
  if (!Array.isArray(zstkRows) || zstkRows.length < 2) return zstkRows;
  const idx = buildEbtpCustomerIndex(ebtpRows);
  if (!idx) return zstkRows;
  let hdrIdx = 0;
  for (let r = 0; r < Math.min(5, zstkRows.length); r++) {
    if ((zstkRows[r] || []).filter((c) => String(c ?? '').trim()).length >= 3) { hdrIdx = r; break; }
  }
  const hdr = zstkRows[hdrIdx].map((x) => String(x ?? '').trim());
  // Already has a Customer column? Don't duplicate.
  if (hdr.some((x) => /^customer$|sold\s*to\s*party/i.test(x))) return zstkRows;
  const iSo = hdr.findIndex((x) => /^so\s*no\.?$/i.test(x));
  const iItm = hdr.findIndex((x) => /^so\s*item$/i.test(x));
  if (iSo === -1) return zstkRows;

  const out = zstkRows.slice(0, hdrIdx).map((r) => r);
  out.push(['Customer', ...zstkRows[hdrIdx]]);
  for (let r = hdrIdx + 1; r < zstkRows.length; r++) {
    const row = zstkRows[r] || [];
    const so = normKey(row[iSo]);
    const itm = iItm !== -1 ? normKey(row[iItm]) : '';
    const cust = (so && itm && (idx.uidMap.get(`${so}${itm}`) || idx.uidMap.get(`${so}_${itm}`)))
      || (so && idx.soMap.get(so))
      || '';
    out.push([cust, ...row]);
  }
  return out;
}

function matchCustomerFilter(data, iCust, fullQuery) {
  if (iCust === -1 || !fullQuery) return null;
  const qLower = String(fullQuery).toLowerCase();
  const qTokens = [...new Set(qLower.split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !CUST_GENERIC_STOP.has(t)))];
  if (!qTokens.length) return null;

  // Score unique customer names in this table against query tokens
  const scores = new Map();
  for (let r = 0; r < data.length; r++) {
    const raw = String(data[r][iCust] ?? '').replace(/,+$/, '').trim();
    if (!raw || scores.has(raw)) continue;
    const rn = raw.toLowerCase();
    const rTokens = rn.split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !CUST_GENERIC_STOP.has(t));
    let hit = 0;
    for (const qt of qTokens) {
      if (rTokens.includes(qt) || (qt.length >= 4 && rn.includes(qt))) hit++;
    }
    if (hit > 0) scores.set(raw, hit);
  }
  if (!scores.size) return null;
  const maxScore = Math.max(...scores.values());
  // If multiple customer names share the exact top score (e.g. "SUZLON ENERGY LIMITED" & "SUZLON GUJARAT"), include all top-scoring matches!
  const matchedNames = new Set([...scores.entries()].filter(([, sc]) => sc === maxScore).map(([nm]) => nm));
  const filtered = data.filter((r) => matchedNames.has(String(r[iCust] ?? '').replace(/,+$/, '').trim()));
  return { names: [...matchedNames].slice(0, 4), rows: filtered, totalBefore: data.length };
}

function summarizeTable(label, rows, queryTerms, fullQuery = '') {
  if (!Array.isArray(rows) || rows.length < 2) return `${label}: empty or unavailable.`;
  // Auto-detect real header row across rows[0..4] (fixes sheets/zstk.json where row 0 is blank!)
  let hdrIdx = 0;
  for (let r = 0; r < Math.min(5, rows.length); r++) {
    const nonEmpty = (rows[r] || []).filter((c) => String(c ?? '').trim() !== '').length;
    if (nonEmpty >= 3) { hdrIdx = r; break; }
  }
  const headers = rows[hdrIdx].map((h) => String(h ?? '').trim() || 'col');
  const rawData = rows.slice(hdrIdx + 1);
  const q = String(fullQuery || '').toLowerCase();

  const ebtpBlock = buildEbtpPipelineBlock(headers, rawData, q);
  if (ebtpBlock && /(btr|btp|btc|bts|released|release|fi\s*rel|sbu\s*rel|rm\s*rel|vag|no\s*plan|pipeline|ebtp|open\s*order|top\s*\d*|customer|party|today|shift\s*brief)/i.test(q)) {
    // Lead with EXACT computed EBTP BTR & pipeline figures (no dilution from generic sample rows!)
    return `### ${label} (EXACT ${rawData.length} total rows, ${headers.length} cols)\n${ebtpBlock}`;
  }

  // Exact Slab Stock summary (ALWAYS authoritative source for Slab Stock — never EBTP!)
  // Keep exact PRI1 (Plate Mill) / SRLA (SMS) totals at top; pass through matching rows on filtered asks!
  let slabHeaderPrefix = '';
  if (/^slab\s*stock$/i.test(label.trim())) {
    const slabSum = buildSlabStockSummary(headers, rawData, fullQuery);
    if (!wantsSlabRowPassThrough(fullQuery)) return slabSum.text;
    slabHeaderPrefix = slabSum.text + '\n\n';
  }

  // Exact OPEN-only Balance Heat (SMS) summary matching native PIVOT tab:
  // Slab Thk × Slab Width × Casting Grade vs Balance Qty (MT) & No of Heats (= ROUND(Balance qty/230, 0)), SAP only!
  if (/balance\s*heat/i.test(label)) {
    const bh = buildBalanceHeatDigest(label, headers, rawData);
    if (bh) return { text: bh.text, tables: bh.tables || [] };
  }

  // Detect key Customer column early and FILTER BY CUSTOMER *BEFORE* sorting/aggregating!
  const iCustEarly = findCol(headers, [/^customer$/i, /sold\s*to\s*party/i, /customer|party/i]);
  const custMatch = matchCustomerFilter(rawData, iCustEarly, fullQuery);
  const data = custMatch ? custMatch.rows : rawData;
  const filterNote = custMatch
    ? ` — FILTERED FOR CUSTOMER: ${custMatch.names.join(' / ')} (${data.length} matching rows out of ${custMatch.totalBefore} total)`
    : '';

  // Select up to 16 highest-value columns (user-confirmed: keep SO-V_* over BATCH-V_* in ZSTK, keep Total Qty, Batch Storage Bin & Batch Layer!)
  const prioRe = /(^customer$|batch$|plate\s*id|slab\s*id|uid|so\s*no|heat|party|aging|age|last\s*gr|created\s*on|date|total\s*qty|qty|weight|wt|mt\b|pending|bal|so-v_thick|so-v_width|so-v_len|so-v_ext_grade|so-v_supply|thick|width|len|grade|sloc|storage\s*bin|layer|crane|final\s*remarks|no\s*plan\s*final|rollable\s*status|casting\s*grade|status|city|dest)/i;
  let pickedIdx = [];
  headers.forEach((h, i) => {
    if (/^(batch-v_|batch-p_ext_grade|unrestr\.|grade\s*casting|res\s*qty)/i.test(h)) return;
    if (prioRe.test(h)) pickedIdx.push(i);
  });
  if (pickedIdx.length < 6) {
    headers.forEach((_, i) => { if (!pickedIdx.includes(i) && pickedIdx.length < 16) pickedIdx.push(i); });
  }
  // Coalesce blank SO-V_* cells from their BATCH-V_* / BATCH-P_Ext_Grade fallback (user rule: PREFER SO-V over BATCH-V, never leave blank when batch dim exists!)
  const fallbackMap = new Map();
  const pairCols = [
    [/^so-v_thick/i, /batch-v_thick/i],
    [/^so-v_width/i, /batch-v_width/i],
    [/^so-v_len/i, /batch-v_len/i],
    [/^so-v_ext_grade/i, /batch-p_ext_grade|batch-v_ext_grade/i],
  ];
  for (const [prefRe, fbRe] of pairCols) {
    const pi = headers.findIndex((h) => prefRe.test(h));
    const fi = headers.findIndex((h) => fbRe.test(h));
    if (pi !== -1 && fi !== -1) fallbackMap.set(pi, fi);
  }
  const cellVal = (r, ci) => {
    const v = r[ci];
    if (String(v ?? '').trim() !== '') return v;
    const fi = fallbackMap.get(ci);
    return fi !== undefined ? r[fi] : v;
  };
  pickedIdx = pickedIdx.slice(0, 16);
  const showRow = (r) => pickedIdx.map((ci) => `${headers[ci]}=${fmtCell(cellVal(r, ci), headers[ci]) || '-'}`).join(' | ');
  const compactRow = (r) => pickedIdx.map((ci) => fmtCell(cellVal(r, ci), headers[ci]) || '-').join(' | ');

  // Detect key columns across ALL headers
  const iAge = findCol(headers, [/aging\s*days?/i, /\bage\b/i]);
  const iDate = findCol(headers, [/last\s*gr/i, /created\s*on/i, /\bdate\b/i]);
  const useUnrestr = /(plate\s*tag|free\s*stock|unrestr)/i.test(q);
  const iQty = findCol(headers, useUnrestr ? [/unrestr/i, /total\s*qty/i, /slab\s*wt/i, /qty/i] : [/total\s*qty/i, /slab\s*wt/i, /pending.*(?:wt|qty|mt|bal)/i, /bal.*(?:wt|qty|mt)/i, /weight|wt\b|mt\b|qty/i]);
  const iThick = findCol(headers, [/so-v_thick/i, /batch-v_thick|thick/i]);
  const iWidth = findCol(headers, [/so-v_width/i, /batch-v_width|width/i]);
  const iLen = findCol(headers, [/so-v_length/i, /batch-v_length|length|len\b/i]);
  const iCust = findCol(headers, [/^customer$/i, /sold\s*to\s*party/i, /customer|party/i]);
  const iGrade = findCol(headers, [/so-v_ext_grade/i, /casting\s*grade/i, /batch-v_int_grade|int.*grade|ext.*grade|\bgrade\b/i]);
  const iLoc = findCol(headers, [/slocation|storage\s*bin|crane\s*area|location|yard/i]);
  const iStatus = findCol(headers, [/^final\s*remarks$/i, /^rollable\s*status$/i, /^status$/i, /release\s*status|vag\s*status/i]);

  const numOf = (r, idx) => {
    if (idx === -1) return NaN;
    const raw = String(r[idx] ?? '').replace(/,/g, '').trim();
    return raw === '' ? NaN : Number(raw);
  };

  // Exact full-table numeric sums across ALL rows
  const numCols = [];
  for (let c = 0; c < headers.length && numCols.length < 6; c++) {
    const name = headers[c];
    if (!/(total\s*qty|unrestr|wt|weight|ton|mt\b|qty|quantity|pending|bal)/i.test(name)) continue;
    let sum = 0, hits = 0;
    for (let r = 0; r < data.length; r++) {
      const v = numOf(data[r], c);
      if (Number.isFinite(v)) { sum += v; hits++; }
    }
    if (hits >= Math.max(1, Math.min(3, data.length))) {
      numCols.push(`${name}: sum=${sum.toFixed(2)} (${hits} rows)`);
    }
  }

  // Exact Aging Buckets when Aging Days column exists (CRITICAL for ZSTK accuracy!)
  const extraBlocks = [];
  if (iAge !== -1) {
    const buckets = [
      ['0–7d', 0, 7], ['8–30d', 8, 30], ['31–60d', 31, 60],
      ['61–90d', 61, 90], ['91–180d', 91, 180], ['>180d', 181, 1e9],
    ];
    const stats = buckets.map(([name]) => ({ name, count: 0, qty: 0 }));
    let maxAge = -1, minAge = 1e9, validAge = 0;
    for (let r = 0; r < data.length; r++) {
      const a = numOf(data[r], iAge);
      if (!Number.isFinite(a) || a < 0) continue;
      validAge++;
      if (a > maxAge) maxAge = a;
      if (a < minAge) minAge = a;
      const qv = numOf(data[r], iQty);
      for (let b = 0; b < buckets.length; b++) {
        if (a >= buckets[b][1] && a <= buckets[b][2]) {
          stats[b].count++;
          if (Number.isFinite(qv) && qv > 0) stats[b].qty += qv;
          break;
        }
      }
    }
    if (validAge > 0) {
      extraBlocks.push(
        `EXACT Aging Distribution (${validAge} rows with ${headers[iAge]}, min=${minAge}d, max=${maxAge}d):\n` +
        stats.map((s) => `- ${s.name}: ${s.count} rows${iQty !== -1 ? `, ${s.qty.toFixed(2)} (${headers[iQty]})` : ''}`).join('\n')
      );
    }
  }

  // Exact Top-N Customer / Grade / Location group-by (counts + summed qty!)
  const groupBlock = (idx, title) => {
    if (idx === -1) return;
    const m = new Map();
    for (let r = 0; r < data.length; r++) {
      const k = String(data[r][idx] ?? '').trim();
      if (!k) continue;
      const g = m.get(k) || { k, n: 0, q: 0 };
      g.n++;
      const qv = numOf(data[r], iQty);
      if (Number.isFinite(qv) && qv > 0) g.q += qv;
      m.set(k, g);
    }
    if (m.size >= 1 && m.size <= 2000) {
      const byQty = /(ton|mt\b|wt|weight|qty|heaviest|highest)/i.test(q) && iQty !== -1;
      const top = [...m.values()].sort((a, b) => (byQty ? (b.q - a.q || b.n - a.n) : (b.n - a.n || b.q - a.q))).slice(0, 8);
      extraBlocks.push(
        `EXACT Top ${title} (${m.size} unique, sorted by ${byQty ? headers[iQty] : 'row count'}):\n` +
        top.map((g, i) => `${i + 1}. ${g.k}: ${g.n} rows${iQty !== -1 ? `, ${g.q.toFixed(2)}` : ''}`).join('\n')
      );
    }
  };
  if (/(customer|party|who|top|buyer|client)/i.test(q)) groupBlock(iCust, 'Customers');
  if (/(grade|mix|steel)/i.test(q)) groupBlock(iGrade, 'Grades');
  if (/(loc|bay|bin|crane|yard|area|sloc)/i.test(q)) groupBlock(iLoc, 'Locations/Bins');
  if (/(status|stage|bucket|ready|block)/i.test(q)) groupBlock(iStatus, 'Statuses');

  // Always emit exact SLocation / FG / WIP / DECT breakdown when SLocation exists (prevents hallucinating "0 plates in FG"!)
  const iSlocExact = findCol(headers, [/^slocation$/i, /^sloc$/i]);
  if (iSlocExact !== -1 && data.length > 0) {
    const sm = new Map();
    let fgN = 0, fgMt = 0, dectN = 0, dectMt = 0, wipN = 0, wipMt = 0;
    const FG_SET = new Set(['FG', 'ZFST', 'NCOS']);
    for (let r = 0; r < data.length; r++) {
      const sl = String(data[r][iSlocExact] ?? '').trim().toUpperCase() || '(BLANK)';
      const qv = numOf(data[r], iQty);
      const mt = Number.isFinite(qv) && qv > 0 ? qv : 0;
      const g = sm.get(sl) || { n: 0, mt: 0 };
      g.n++; g.mt += mt; sm.set(sl, g);
      if (FG_SET.has(sl)) { fgN++; fgMt += mt; }
      else if (sl === 'DECT') { dectN++; dectMt += mt; }
      else { wipN++; wipMt += mt; }
    }
    const topSl = [...sm.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 8).map(([k, g]) => `${k}: ${g.n} (${g.mt.toFixed(2)} MT)`).join(' | ');
    extraBlocks.push(
      `EXACT SLocation Breakdown (${data.length} rows): **FG (FG/ZFST/NCOS)** = ${fgN} rows (${fgMt.toFixed(2)} MT) | **WIP/Other** = ${wipN} rows (${wipMt.toFixed(2)} MT) | **DECT (Defective)** = ${dectN} rows (${dectMt.toFixed(2)} MT)\n  By SLoc: ${topSl}`
    );
  }

  // Exact Sorted Top-10 rows for ranking/extreme queries (CRITICAL: never return unsorted slice(0,5)!)
  let sortCol = -1, sortDir = -1, sortLabel = '';
  if (/(oldest|aged|aging|longest\s*in|max.*age|stale|90\s*day|180\s*day)/i.test(q)) {
    if (iAge !== -1) { sortCol = iAge; sortDir = -1; sortLabel = `OLDEST by ${headers[iAge]} (desc)`; }
    else if (iDate !== -1) { sortCol = iDate; sortDir = 1; sortLabel = `OLDEST by ${headers[iDate]} (asc)`; }
  } else if (/(newest|latest|recent|fresh|youngest)/i.test(q)) {
    if (iAge !== -1) { sortCol = iAge; sortDir = 1; sortLabel = `NEWEST by ${headers[iAge]} (asc)`; }
    else if (iDate !== -1) { sortCol = iDate; sortDir = -1; sortLabel = `NEWEST by ${headers[iDate]} (desc)`; }
  } else if (/(thickest|max.*thick|highest.*thick)/i.test(q) && iThick !== -1) {
    sortCol = iThick; sortDir = -1; sortLabel = `THICKEST by ${headers[iThick]}`;
  } else if (/(thinnest|min.*thick|lowest.*thick)/i.test(q) && iThick !== -1) {
    sortCol = iThick; sortDir = 1; sortLabel = `THINNEST by ${headers[iThick]}`;
  } else if (/(widest|max.*width)/i.test(q) && iWidth !== -1) {
    sortCol = iWidth; sortDir = -1; sortLabel = `WIDEST by ${headers[iWidth]}`;
  } else if (/(longest|max.*len)/i.test(q) && iLen !== -1) {
    sortCol = iLen; sortDir = -1; sortLabel = `LONGEST by ${headers[iLen]}`;
  } else if (/(heaviest|largest|biggest|max.*(?:wt|qty|weight|mt)|highest.*(?:wt|qty|weight|mt))/i.test(q) && iQty !== -1) {
    sortCol = iQty; sortDir = -1; sortLabel = `HEAVIEST by ${headers[iQty]}`;
  }

  let sampleTitle = 'Sample rows';
  let sampleRows = [];
  if (sortCol !== -1) {
    const scored = [];
    for (let r = 0; r < data.length; r++) {
      const v = numOf(data[r], sortCol);
      if (Number.isFinite(v)) scored.push({ r: data[r], v });
    }
    scored.sort((a, b) => sortDir * (a.v - b.v));
    sampleTitle = `EXACT Top ${Math.min(10, scored.length)} rows — ${sortLabel}`;
    sampleRows = scored.slice(0, 10).map((x) => showRow(x.r));
  } else {
    let matched = [];
    if (queryTerms.length) {
      for (let r = 0; r < data.length && matched.length < 10; r++) {
        const line = data[r].join(' ').toLowerCase();
        if (queryTerms.some((t) => line.includes(t))) matched.push(data[r]);
      }
    }
    if (matched.length) {
      sampleTitle = `Matching rows (${matched.length} shown)`;
      sampleRows = matched.map(compactRow);
    } else {
      sampleTitle = 'Sample rows (first 5)';
      sampleRows = data.slice(0, 5).map(compactRow);
    }
  }

  return slabHeaderPrefix + [
    `### ${label}${filterNote} (EXACT ${data.length} rows, ${headers.length} cols)`,
    `Key columns: ${pickedIdx.map((ci) => headers[ci]).join(' | ')}`,
    ...(numCols.length ? [`Exact totals: ${numCols.join('; ')}`] : []),
    ...extraBlocks,
    `${sampleTitle}:\n${sampleRows.join('\n')}`,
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
    rows = parseCsvRows(text, 25000);
  }
  snapshotCache.set(path, { at: Date.now(), rows });
  return rows;
}

async function loadPlanUidModes() {
  const key = 'sheets/plan-uid-live';
  const cached = snapshotCache.get(key);
  if (cached && Date.now() - cached.at < SNAPSHOT_TTL_MS) return cached.rows;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${PLAN_UID_SHEET_ID}/values/${PLAN_UID_TAB}!A:B?valueRenderOption=FORMATTED_VALUE`;
  const res = await fetchWithSheetsAuth(SHEETS_RO, url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Plan UID sheet HTTP ${res.status}`);
  const data = await res.json();
  const rows = (data.values || []).slice(1);
  const modes = new Map();
  for (const [uid, mode] of rows) {
    const u = String(uid ?? '').trim();
    const m = String(mode ?? '').trim();
    if (u && m) modes.set(u, m);
  }
  snapshotCache.set(key, { at: Date.now(), rows: modes });
  return modes;
}

function findCol(headers, patterns) {
  for (const p of patterns) {
    const idx = headers.findIndex((h) => p.test(h));
    if (idx !== -1) return idx;
  }
  return -1;
}

async function buildRakePlanContext(queryTerms, fullQuery = '') {
  const [modes, ebtpRows] = await Promise.all([
    loadPlanUidModes().catch(() => new Map()),
    loadBlobRows('sheets/ebtp.csv', 'csv').catch(() => null),
  ]);
  const ebtpHdr = ebtpRows && ebtpRows.length >= 2 ? ebtpRows[0].map((h) => String(h ?? '').trim()) : [];
  const ebtpModeRep = ebtpRows && ebtpRows.length >= 2 ? buildEbtpModeReport(ebtpHdr, ebtpRows.slice(1), fullQuery) : { text: '', tables: [] };
  const ebtpModeBlock = ebtpModeRep.text;
  const ebtpTables = ebtpModeRep.tables || [];
  if (!modes || !modes.size) {
    return {
      text: [
        '### Rake Planner — Actual Plan (Plan UID Bot)',
        'No active rake assignments found in the Plan UID Bot sheet.',
        ...(ebtpModeBlock ? ['', ebtpModeBlock] : []),
      ].join('\n'),
      tables: ebtpTables,
    };
  }

  const byMode = new Map();
  const ensure = (m) => {
    if (!byMode.has(m)) byMode.set(m, { mode: m, uids: 0, matched: 0, mt: 0, fg: 0, btr: 0, customers: new Map(), dests: new Map(), grades: new Map() });
    return byMode.get(m);
  };

  let matchedCount = 0;
  let totalMt = 0;
  const matchedDetails = [];

  if (ebtpRows && ebtpRows.length >= 2) {
    const hdr = ebtpHdr;
    const iUid = findCol(hdr, [/^uid$/i, /\buid\b/i]);
    const iCust = findCol(hdr, [/sold\s*to\s*party\s*name/i, /customer|party/i]);
    const iWt = findCol(hdr, [/^bal\s*to\s*deliver$/i, /^order\s*qty_live$/i, /^bal\s*to\s*pgi$/i, /order.*qty/i]);
    const iFg = findCol(hdr, [/^fg\s*ur\s*stock$/i]);
    const iBtr = findCol(hdr, [/^btr$/i]);
    const iDest = findCol(hdr, [/ship\s*to\s*party\s*city|siding|city|dest|location/i]);
    const iState = findCol(hdr, [/^sto$/i, /^state$/i]);
    const iGrade = findCol(hdr, [/^internal\s*grade$/i, /\bgrade\b/i]);
    const iThick = findCol(hdr, [/thick/i]);

    const seenUids = new Set();
    if (iUid !== -1) {
      for (let r = 1; r < ebtpRows.length; r++) {
        const row = ebtpRows[r];
        const uid = String(row[iUid] ?? '').trim();
        const mode = modes.get(uid);
        if (!mode) continue;
        seenUids.add(uid);
        matchedCount++;
        const g = ensure(mode);
        g.matched++;
        const rawWt = iWt !== -1 ? String(row[iWt] ?? '').replace(/,/g, '').trim() : '';
        const wt = Number(rawWt);
        if (Number.isFinite(wt) && wt > 0) { g.mt += wt; totalMt += wt; }
        const fg = iFg !== -1 ? (Number(String(row[iFg] ?? '').replace(/,/g, '').trim()) || 0) : 0;
        if (fg > 0) g.fg += fg;
        const btr = iBtr !== -1 ? (Number(String(row[iBtr] ?? '').replace(/,/g, '').trim()) || 0) : 0;
        if (btr > 0) g.btr += btr;
        const cust = iCust !== -1 ? String(row[iCust] ?? '').trim() : '';
        const dest = (iDest !== -1 ? String(row[iDest] ?? '').trim() : '') || (iState !== -1 ? String(row[iState] ?? '').trim() : '');
        const grade = iGrade !== -1 ? String(row[iGrade] ?? '').trim() : '';
        if (cust) g.customers.set(cust, (g.customers.get(cust) || 0) + 1);
        if (dest) g.dests.set(dest, (g.dests.get(dest) || 0) + 1);
        if (grade) g.grades.set(grade, (g.grades.get(grade) || 0) + 1);

        if (queryTerms.length && matchedDetails.length < 10) {
          const hay = `${mode} ${uid} ${cust} ${dest} ${grade}`.toLowerCase();
          if (queryTerms.some((t) => hay.includes(t))) {
            matchedDetails.push(`${mode} | UID:${uid} | ${cust || '-'} | ${dest || '-'} | ${grade || '-'}${iThick !== -1 && row[iThick] ? ` | ${row[iThick]}mm` : ''}${Number.isFinite(wt) && wt > 0 ? ` | BalDel=${wt.toFixed(1)}` : ''}`);
          }
        }
      }
    }
    for (const [, mode] of modes) ensure(mode).uids++;
    const staleCount = Math.max(0, modes.size - seenUids.size);
    const sorted = [...byMode.values()].sort((a, b) => (b.mt - a.mt) || (b.uids - a.uids));
    const lines = sorted.slice(0, 25).map((g) => {
      const sName = sidingLabel(g.mode);
      const topCust = [...g.customers.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, n]) => `${k}(${n})`).join(', ');
      const topDest = [...g.dests.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => k).join(', ');
      const topGr = [...g.grades.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => k).join(', ');
      const wtLabel = g.mt > 0 ? `BalToDeliver=${g.mt.toFixed(1)} MT | FG_UR=${g.fg.toFixed(1)} MT | BTR=${g.btr.toFixed(1)} MT` : 'n/a';
      return `- **${g.mode}**${sName ? ` (${sName})` : ''}: ${g.uids} UIDs (${g.matched} open in EBTP) | ${wtLabel}${topCust ? ` | Cust: ${topCust}` : ''}${topDest ? ` | Dest: ${topDest}` : ''}${topGr ? ` | Grade: ${topGr}` : ''}`;
    });
    return {
      text: [
        `### Rake Planner — Live Actual Plan (Plan UID Bot × EBTP)`,
        `Total assigned UIDs: ${modes.size} across ${sorted.length} mode(s)/rake(s) | Matched open in EBTP: ${matchedCount} | Unmatched/closed: ${staleCount}${totalMt > 0 ? ` | Sum(${hdr[iWt] || 'Bal To deliver'}): ${totalMt.toFixed(1)} MT` : ''}`,
        `IMPORTANT: Use ONLY the siding names shown below (NEVER guess siding names!). If a requested rake is NOT in Plan UID Bot, check the **EBTP MODE / MODE_2** section directly below!`,
        `Breakdown by Plan UID Bot MODE:\n${lines.join('\n')}`,
        ...(sorted.length > 25 ? [`...plus ${sorted.length - 25} more mode(s).`] : []),
        ...(matchedDetails.length ? [`Matching assigned orders (Plan UID Bot):\n${matchedDetails.join('\n')}`] : []),
        ...(ebtpModeBlock ? ['', ebtpModeBlock] : []),
      ].join('\n'),
      tables: ebtpTables,
    };
  }

  for (const [, mode] of modes) ensure(mode).uids++;
  const sorted = [...byMode.values()].sort((a, b) => b.uids - a.uids);
  return {
    text: [
      `### Rake Planner — Live Actual Plan (Plan UID Bot sheet only; EBTP snapshot unavailable)`,
      `Total assigned UIDs: ${modes.size} across ${sorted.length} mode(s)/rake(s)`,
      sorted.slice(0, 25).map((g) => `- ${g.mode}: ${g.uids} UIDs`).join('\n'),
    ].join('\n'),
    tables: [],
  };
}

function extractEntityIds(text) {
  const s = String(text || '');
  const ids = new Set();
  // Sales Orders (8–10 digits), UIDs (10–13 digits), Batch/Plate/Slab IDs (e.g. A0053405A2, F6609906F0, F6145712)
  for (const m of s.matchAll(/\b(\d{8,13})\b/g)) ids.add(m[1]);
  for (const m of s.matchAll(/\b([A-Za-z]\d{6,8}[A-Za-z0-9]{1,3})\b/g)) {
    if (/\d{5}/.test(m[1])) ids.add(m[1].toUpperCase());
  }
  return [...ids].slice(0, 4);
}

async function buildEntityLookupContext(entityIds, access) {
  if (!entityIds.length) return { text: '', sources: [] };
  const needles = entityIds.map((x) => x.toUpperCase());
  const numNeedles = needles.map((x) => x.replace(/^0+/, '')).filter(Boolean);
  const hitCell = (val) => {
    const s = String(val ?? '').trim().toUpperCase().replace(/\.0+$/, '');
    if (!s) return false;
    const sn = s.replace(/^0+/, '');
    return needles.some((n) => s === n || s.includes(n)) || (sn && numNeedles.some((n) => sn === n));
  };
  const blocks = [];
  const sources = [];
  const matchedUids = new Set();
  const flow = {};

  const tasks = [];
  if (canAccessPage(access, 'Order-Status-Report.html') || canAccessPage(access, 'Auto-BTP.html')) {
    tasks.push((async () => {
      const rows = await loadBlobRows('sheets/ebtp.csv', 'csv').catch(() => null);
      if (!rows || rows.length < 2) return;
      const hdr = rows[0].map((h) => String(h ?? '').trim());
      const ci = (n) => hdr.findIndex((h) => h.toLowerCase() === n.toLowerCase());
      const iSo = ci('SO No.'), iItm = ci('SOItm'), iUid = ci('UID'), iSto = ci('STO No.'), iConv = ci('Conv.Sales Order');
      const matches = [];
      for (let i = 1; i < rows.length; i++) {
        const r = rows[i];
        if (hitCell(r[iSo]) || hitCell(r[iUid]) || hitCell(r[iSto]) || hitCell(r[iConv])) matches.push(r);
      }
      if (!matches.length) {
        blocks.push(`#### EBTP / Orderbook (\`sheets/ebtp.csv\`, ${rows.length - 1} rows)\n- 0 matching rows for ${entityIds.join(', ')}.`);
        sources.push('EBTP / Orderbook');
        return;
      }
      const num = (r, i) => { if (i === -1) return 0; const v = Number(String(r[i] ?? '').replace(/,/g, '').trim()); return Number.isFinite(v) ? v : 0; };
      const iRem = ci('Remarks'), iCust = ci('Sold To Party Name'), iCity = ci('Ship To Party City');
      const iCur = ci('Current Order Status'), iFi = ci('FI Rel Sta'), iFin = ci('Finance Status'), iMode = ci('MODE');
      const iExt = ci('Ext Grade'), iInt = ci('Int Grade'), iT = ci('Thick'), iW = ci('Width'), iL = ci('Length Plan');
      const iOrd = ci('Order Qty_Live'), iDel = ci('Delivered'), iBal = ci('Bal To deliver'), iPgi = ci('PGI QTY1');
      const iFg = ci('FG UR Stock'), iPs = ci('Plate Stock'), iSlab = ci('Slab Stock');
      const iBtr = ci('BTR'), iBtc = ci('BTC'), iBtp = ci('BTP'), iIss = ci('ISSUED'), iReady = ci('READY');
      const iSbu = ci('SBU Rel. DT'), iFi2 = ci('FI Rel Dt(2)'), iPr = ci('SO Pr Date');

      const sum = (i) => matches.reduce((a, r) => a + Math.max(0, num(r, i)), 0);
      flow.ebtpOrderMt = sum(iOrd);
      flow.ebtpDelMt = sum(iDel);
      flow.ebtpBtrMt = sum(iBtr);
      flow.ebtpBtcMt = sum(iBtc);
      flow.ebtpBtpMt = sum(iBtp);
      const countBy = (i) => {
        const m = new Map();
        for (const r of matches) {
          const k = String(r[i] ?? '').trim() || '(blank)';
          m.set(k, (m.get(k) || 0) + 1);
          if (iUid !== -1 && r[iUid]) matchedUids.add(String(r[iUid]).trim());
        }
        return [...m.entries()].map(([k, n]) => `${k} (${n})`).join(', ');
      };
      const uniq = (i, lim = 4) => [...new Set(matches.map((r) => String(r[i] ?? '').trim()).filter(Boolean))].slice(0, lim).join(', ');
      const relCount = matches.filter((r) => RELEASED_REMARKS.has(String(r[iRem] ?? '').trim().toLowerCase())).length;

      const lines = [
        `#### EBTP / Orderbook — FOUND ${matches.length} matching line item(s) for ${entityIds.join(', ')}`,
        `- Customer: **${uniq(iCust) || '-'}** · Ship-to: **${uniq(iCity) || '-'}** · Grades: ${uniq(iInt)} / ${uniq(iExt)}`,
        `- Status: **Remarks** = ${countBy(iRem)} (${relCount} Released / ${matches.length - relCount} Unreleased per OSR rule)`,
        `- **Current Order Status** = ${countBy(iCur)} · **FI Rel Sta** = ${countBy(iFi)} · **Finance Status** = ${countBy(iFin)} · **MODE** = ${countBy(iMode)}`,
        `- Totals (MT): OrderQty=${sum(iOrd).toFixed(2)} | Delivered=${sum(iDel).toFixed(2)} | PGI=${sum(iPgi).toFixed(2)} | BalToDeliver=${sum(iBal).toFixed(2)} | FG_UR=${sum(iFg).toFixed(2)} | PlateStock=${sum(iPs).toFixed(2)} | SlabStock=${sum(iSlab).toFixed(2)} | BTR=${sum(iBtr).toFixed(2)} | BTC=${sum(iBtc).toFixed(2)} | BTP=${sum(iBtp).toFixed(2)} | ISSUED=${sum(iIss).toFixed(2)} | READY=${sum(iReady).toFixed(2)}`,
        `- Line items (${Math.min(12, matches.length)} of ${matches.length} shown):`,
      ];
      for (const r of matches.slice(0, 12)) {
        const dtStr = [excelSerialToIso(r[iSbu]), excelSerialToIso(r[iFi2]), excelSerialToIso(r[iPr])].filter(Boolean).join('/');
        lines.push(`  • SO ${r[iSo]}/${r[iItm]} (UID ${r[iUid]}): ${r[iT]}×${r[iW]}×${r[iL]} ${r[iInt]} | Ord=${num(r, iOrd).toFixed(2)} Del=${num(r, iDel).toFixed(2)} FG=${num(r, iFg).toFixed(2)} PS=${num(r, iPs).toFixed(2)} Slab=${num(r, iSlab).toFixed(2)} BTR=${num(r, iBtr).toFixed(2)} BTC=${num(r, iBtc).toFixed(2)} BTP=${num(r, iBtp).toFixed(2)} | ${r[iRem] || '-'} | ${r[iMode] || '-'}${dtStr ? ` | dt=${dtStr}` : ''}`);
      }
      blocks.push(lines.join('\n'));
      sources.push('EBTP / Orderbook');
    })());
  }

  tasks.push((async () => {
    const rows = await loadBlobRows('sheets/zstk.json', 'json').catch(() => null);
    if (!rows || rows.length < 2) return;
    let hi = 0;
    for (let r = 0; r < Math.min(5, rows.length); r++) {
      if ((rows[r] || []).filter((c) => String(c ?? '').trim()).length >= 3) { hi = r; break; }
    }
    const hdr = rows[hi].map((h) => String(h ?? '').trim());
    const ci = (re) => hdr.findIndex((h) => re.test(h));
    const iSo = ci(/^so\s*no$/i), iItm = ci(/^so\s*item$/i), iBat = ci(/^batch$/i);
    const iQty = ci(/total\s*qty/i), iLoc = ci(/^slocation$/i), iBin = ci(/storage\s*bin/i), iLay = ci(/layer/i), iAge = ci(/aging\s*days?/i);
    const iT = ci(/^so-v_thick/i), iW = ci(/^so-v_width/i), iL = ci(/^so-v_len/i), iG = ci(/^so-v_ext_grade/i);
    const iTb = ci(/batch-v_thick/i), iWb = ci(/batch-v_width/i), iLb = ci(/batch-v_len/i), iGb = ci(/batch-p_ext_grade/i);
    const pick = (r, a, b) => String(r[a] ?? '').trim() || String(r[b] ?? '').trim() || '-';
    const matches = [];
    for (let i = hi + 1; i < rows.length; i++) {
      const r = rows[i];
      if (hitCell(r[iSo]) || hitCell(r[iBat]) || hitCell(`${r[iSo] ?? ''}${r[iItm] ?? ''}`)) matches.push(r);
    }
    if (!matches.length) {
      blocks.push(`#### ZSTK Plate Stock (\`sheets/zstk.json\`)\n- 0 rolled plates found for ${entityIds.join(', ')}.`);
      sources.push('ZSTK Plate Stock');
      return;
    }
    const mt = matches.reduce((a, r) => a + (Number(r[iQty]) || 0), 0);
    let fFg = 0, fWip = 0, fDect = 0, fMp = 0;
    for (const r of matches) {
      const sl = String(r[iLoc] ?? '').trim().toUpperCase();
      const qv = Math.max(0, Number(r[iQty]) || 0);
      if (sl === 'PRI1') fMp += qv;
      if (ZSTK_FG_SET.has(sl)) fFg += qv;
      else if (sl === 'DECT') fDect += qv;
      else fWip += qv;
    }
    flow.zstkFgMt = fFg; flow.zstkWipMt = fWip; flow.zstkDectMt = fDect; flow.zstkMotherMt = fMp;
    const locs = new Map();
    let maxA = 0, minA = 99999;
    for (const r of matches) {
      const lk = String(r[iLoc] ?? '-').trim() || '-';
      locs.set(lk, (locs.get(lk) || 0) + 1);
      const a = Number(r[iAge]);
      if (Number.isFinite(a)) { if (a > maxA) maxA = a; if (a < minA) minA = a; }
    }
    const lines = [
      `#### ZSTK Plate Stock — FOUND ${matches.length} plate(s), Total ${mt.toFixed(2)} MT | SLocs: ${[...locs.entries()].map(([k, n]) => `${k}(${n})`).join(', ')} | Aging: ${minA === 99999 ? '-' : `${minA}–${maxA}d`}`,
      ...matches.slice(0, 8).map((r) => `  • Batch \`${r[iBat]}\` (SO ${r[iSo]}/${r[iItm]}): ${pick(r, iT, iTb)}×${pick(r, iW, iWb)}×${pick(r, iL, iLb)} ${pick(r, iG, iGb)} | ${Number(r[iQty] || 0).toFixed(2)} MT | SLoc=${r[iLoc] || '-'} Bin=${r[iBin] || '-'} Layer=${r[iLay] ?? '-'} Age=${r[iAge] ?? '-'}d`),
    ];
    blocks.push(lines.join('\n'));
    sources.push('ZSTK Plate Stock');
  })());

  tasks.push((async () => {
    const rows = await loadBlobRows('sheets/slab-stock.json', 'json').catch(() => null);
    if (!rows || rows.length < 2) return;
    const hdr = rows[0].map((h) => String(h ?? '').trim());
    const ci = (re) => hdr.findIndex((h) => re.test(h));
    const iSo = ci(/^so\s*no$/i), iBat = ci(/^batch$/i), iUid = ci(/^uid$/i), iHeat = ci(/heat\s*id/i);
    const iQty = ci(/slab\s*wt|total\s*qty/i), iLoc = ci(/^slocation$/i), iRoll = ci(/rollable\s*status/i);
    const matches = [];
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      if (hitCell(r[iSo]) || hitCell(r[iBat]) || hitCell(r[iUid]) || hitCell(r[iHeat])) matches.push(r);
    }
    if (!matches.length) return;
    const mt = matches.reduce((a, r) => a + (Number(r[iQty]) || 0), 0);
    let fSrla = 0, fPri1 = 0, fOth = 0;
    for (const r of matches) {
      const sl = String(r[iLoc] ?? '').trim().toUpperCase();
      const qv = Math.max(0, Number(r[iQty]) || 0);
      if (sl === 'SRLA') fSrla += qv;
      else if (sl === 'PRI1') fPri1 += qv;
      else fOth += qv;
    }
    flow.slabSrlaMt = fSrla; flow.slabPri1Mt = fPri1; flow.slabOtherMt = fOth;
    blocks.push(
      `#### Slab Stock — FOUND ${matches.length} slab(s), Total ${mt.toFixed(2)} MT\n` +
      matches.slice(0, 6).map((r) => `  • Slab \`${r[iBat]}\` (SO ${r[iSo]}, Heat ${r[iHeat] || '-'}): ${Number(r[iQty] || 0).toFixed(2)} MT | SLoc=${r[iLoc] || '-'} | Rollable=${r[iRoll] || '-'}`).join('\n')
    );
    sources.push('Slab Stock');
  })());

  tasks.push((async () => {
    const rows = await loadBlobRows('sheets/balance-heat.csv', 'csv').catch(() => null);
    if (!rows || rows.length < 2) return;
    const hdr = rows[0].map((h) => String(h ?? '').trim());
    const ci = (re) => hdr.findIndex((h) => re.test(h));
    const iSo = ci(/^sales\s*document\s*no$/i), iSlabSo = ci(/slab\s*sales\s*document\s*number/i), iUid = ci(/^uid$/i), iSlabId = ci(/slab\s*id/i), iCamp = ci(/campaign/i);
    const iSta = ci(/casting\s*status/i), iBal = ci(/balance\s*qty/i), iSlabs = ci(/balance\s*for\s*cast/i);
    const matches = [];
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      if (hitCell(r[iSo]) || hitCell(r[iSlabSo]) || hitCell(r[iUid]) || hitCell(r[iSlabId]) || hitCell(r[iCamp])) matches.push(r);
    }
    if (!matches.length) return;
    let bhRows = 0, bhMt = 0;
    for (const r of matches) {
      if (String(r[iSta] || '').trim().toUpperCase() === 'OPEN') {
        bhRows++;
        bhMt += Math.max(0, Number(String(r[iBal] ?? '').replace(/,/g, '').trim()) || 0);
      }
    }
    flow.bhOpenRows = bhRows; flow.bhOpenMt = bhMt;
    blocks.push(
      `#### Balance Heat (SMS) — FOUND ${matches.length} row(s)\n` +
      matches.slice(0, 6).map((r) => `  • Camp ${r[iCamp] || '-'} (SO ${r[iSo] || r[iSlabSo] || '-'}, SlabID ${r[iSlabId] || '-'}): status=${r[iSta] || '-'} | BalSlabs=${r[iSlabs] ?? '-'} | BalQty=${r[iBal] ?? '-'} MT`).join('\n')
    );
    sources.push('Balance Heat (SMS)');
  })());

  await withTimeout(Promise.allSettled(tasks), CTX_BUDGET_MS, null);
  // Check live Plan UID Bot marks if any UIDs matched
  if (matchedUids.size && canAccessPage(access, 'Rake-Planner.html')) {
    try {
      const modes = await withTimeout(loadPlanUidModes(), 1_400, null);
      if (modes && modes.size) {
        const hits = [];
        for (const u of matchedUids) {
          if (modes.has(u)) hits.push(`${u}=${modes.get(u)}`);
        }
        if (hits.length) {
          blocks.push(`#### Plan UID Bot (Live Rake/Road/Hold marks)\n- Matched: ${hits.slice(0, 12).join(', ')}`);
          sources.push('Rake Plan (Live)');
        }
      }
    } catch { /* skip */ }
  }
  const flowSummary = buildOrder360Flow(entityIds, flow);
  if (flowSummary) blocks.unshift(flowSummary);
  return { text: blocks.length ? `### [EXACT ENTITY LOOKUP] for ${entityIds.join(', ')}\n${blocks.join('\n\n')}` : '', sources };
}

async function buildDashboardDataContext(userText, access) {
  const q = String(userText || '').toLowerCase();
  const stop = new Set(['what', 'show', 'give', 'tell', 'from', 'with', 'this', 'that', 'have', 'does', 'about', 'many', 'much', 'list', 'find', 'page', 'dashboard', 'data', 'total', 'count', 'summary', 'please', 'help', 'check', 'read', 'the', 'and', 'for', 'are', 'how', 'actual', 'plan', 'planned', 'rakes', 'rake', 'have', 'our']);
  const terms = [...new Set(q.split(/[^a-z0-9./-]+/).filter((t) => t.length >= 3 && !stop.has(t)))].slice(0, 6);

  const sections = [];
  const sources = [];
  const dataTables = [];
  const tasks = [];

  const askWatchlist = /(aging\s*watchlist|oldest\s*(?:items|all|everything|mix)|stale\s*(?:heats?|stock|slabs?)|watchlist|bottleneck)/i.test(q);
  const askAll = askWatchlist || /(shift\s*brief|morning\s*brief|daily\s*brief|all\s+data|all\s+dash|overview|across\s+dashboard|every\s+page|everything\s+in|whole\s+dashboard|plant\s+summary)/i.test(q);
  const askRakePlan = askAll || /(rake|actual\s+plan|plan\s+uid|siding|rail|wagon|mode[\s_]?2|planned|\b(?:algv|kav|ccjs|raxaul|rxl|klmg|gimb|picp|kokg|sgwf|hold-mktg|ct-gri)\b)/i.test(q);
  const askFreight = /(freight|ratelist|rate\s+list|workbook|tariff)/i.test(q);

  if (askRakePlan && canAccessPage(access, 'Rake-Planner.html')) {
    tasks.push((async () => {
      try {
        const rep = await buildRakePlanContext(terms, q);
        sections.unshift(typeof rep === 'string' ? rep : rep.text);
        if (rep && Array.isArray(rep.tables) && rep.tables.length) dataTables.push(...rep.tables);
        sources.push('Rake Plan (Live)');
        if (!sources.includes('EBTP / Orderbook')) sources.push('EBTP / Orderbook');
      } catch (e) {
        sections.push(`### Rake Planner — Actual Plan\nCould not read live Plan UID Bot sheet (${String(e?.message || 'error').slice(0, 80)}).`);
      }
    })());
  }

async function loadTruckDbSummary() {
  const key = 'sheets/truckdb-meta';
  const cached = snapshotCache.get(key);
  if (cached && Date.now() - cached.at < SNAPSHOT_TTL_MS) return cached.rows;
  const folderId = '1QSQ73lKMrdO5YpFnqwWJLG1wJ5bb5B9v';
  const q = `'${folderId}' in parents and trashed=false`;
  const url = 'https://www.googleapis.com/drive/v3/files?' + new URLSearchParams({ q, fields: 'files(name,size,modifiedTime)', pageSize: '50' });
  const res = await fetchWithSheetsAuth('https://www.googleapis.com/auth/drive.readonly', url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Truck Drive HTTP ${res.status}`);
  const data = await res.json();
  const files = (data.files || []).filter((f) => /\.(xlsx|xlsm|xls)$/i.test(f.name || '') && !String(f.name).startsWith('~$'));
  files.sort((a, b) => String(b.modifiedTime || '').localeCompare(String(a.modifiedTime || '')));
  const lines = files.slice(0, 12).map((f) => `- ${f.name} (${Math.round((Number(f.size) || 0) / 1024)} KB, updated ${String(f.modifiedTime || '').slice(0, 10)})`);
  const summary = `### Truck Dashboard — Drive Database (${files.length} workbooks)\n${lines.join('\n') || 'No workbooks found.'}\n(Open Truck Dashboard to inspect live parsed plan/freight/SOB/delay tables.)`;
  snapshotCache.set(key, { at: Date.now(), rows: summary });
  return summary;
}

async function loadSegmentSummary(terms) {
  const key = 'sheets/segment-live';
  let rows = snapshotCache.get(key);
  if (!rows || Date.now() - rows.at >= SNAPSHOT_TTL_MS) {
    const range = encodeURIComponent('SEGMENT!A:I');
    const r = await fetchWithSheetsAuth(SHEETS_RO, `https://sheets.googleapis.com/v4/spreadsheets/1mIoA3R9LCUozGBLx4okQoQYWHjZD4tDf-OFM9m6OsQU/values/${range}`, { cache: 'no-store' });
    if (!r.ok) throw new Error(`Segment HTTP ${r.status}`);
    const data = await r.json();
    rows = { at: Date.now(), rows: data.values || [] };
    snapshotCache.set(key, rows);
  }
  return summarizeTable('Customer/Grade Segment Mapping', rows.rows, terms);
}

  if (askFreight && canAccessPage(access, 'Rake-Planner.html')) {
    tasks.push((async () => {
      try {
        const res = await get('freight/index.json', { fresh: false });
        if (!res) { sections.push('### Rail Freight Ratelist\nNo freight workbook uploaded yet in Rake Planner.'); return; }
        const j = JSON.parse(await new Response(res.body).text());
        sections.push(`### Rail Freight Ratelist\nActive: ${j?.active || 'none'} · Versions: ${Array.isArray(j?.versions) ? j.versions.length : 0}`);
        sources.push('Freight Ratelist');
      } catch { /* skip */ }
    })());
  }

  if ((askAll || /(truck|road\s+dispatch|sob|transporter|unload|delay)/i.test(q)) && canAccessPage(access, 'Truck-Dashboard.html')) {
    tasks.push((async () => {
      try { sections.push(await loadTruckDbSummary()); sources.push('Truck DB'); } catch { /* skip */ }
    })());
  }

  if (askAll || /(segment|grade\s*group|clubbing|customer\s*segment)/i.test(q)) {
    tasks.push((async () => {
      try { sections.push(await loadSegmentSummary(terms)); sources.push('Segment Map'); } catch { /* skip */ }
    })());
  }

  const wanted = [];
  const negatesSlab = /(?:no[,.]?\s+(?:you(?:'re|re)\s+)?checking|not|instead\s+of|don't|dont).{0,26}slab/i.test(q);
  const onlyZstk = /\bzstk\b|plate\s+stock/i.test(q) && negatesSlab;
  const askEbtp = !onlyZstk && (askAll || /(ebtp|btp|btr|btc|bts|fg\s*ur|released|release|fi\s*rel|sbu\s*rel|rm\s*rel|vag|no\s*plan|orderbook|order\s+status|tph|studio|open\s+order|pending\s+order|rake|siding|\b(?:algv|kav|ccjs|raxaul|rxl|klmg|gimb|picp)\b)/i.test(q));
  // Prioritize EBTP FIRST when BTR/release/order-pipeline keywords appear so .slice(0,2) never evicts it!
  if (askEbtp) {
    wanted.push({ key: 'sheets/ebtp.csv', kind: 'csv', label: 'EBTP / Orderbook', pages: ['Auto-BTP.html', 'Order-Status-Report.html', 'Plate-Mill-Orderbook-Studio.html', 'VDO-Generator.html'] });
  }
  if (askAll || onlyZstk || /(zstk|dispatch|stock|plate\s+stock|ready\s+plate|pending\s+plate|oldest|newest|aging|aged|thickest|thinnest|heaviest|yard|order|customer|party|grade)/i.test(q)) {
    wanted.push({ key: 'sheets/zstk.json', kind: 'json', label: 'ZSTK Plate Stock', pages: ['Order-Status-Report.html', 'PM-Yard.html', 'Plate-Tracker.html', 'Rake-Planner.html', 'Truck-Dashboard.html', 'Plate-Tagging-Tool.html'] });
  }
  if (!negatesSlab && (askAll || /(slab|slab\s+stock)/i.test(q))) {
    wanted.push({ key: 'sheets/slab-stock.json', kind: 'json', label: 'Slab Stock', pages: ['PM-Yard.html', 'SMS-Heat-Planner.html', 'Plate-Mill-Orderbook-Studio.html'] });
  }
  if (!onlyZstk && (askAll || /(heat|balance\s+heat|sms|caster|ccm)/i.test(q))) {
    wanted.push({ key: 'sheets/balance-heat.csv', kind: 'csv', label: 'Balance Heat (SMS)', pages: ['SMS-Heat-Planner.html', 'SMS Heat Planner Daily.html', 'SMS Heat Planner Monthly.html'] });
  }

  const dirtySheetCache = {};
  const forceFresh = /\b(refresh|latest|fresh|reload|just\s+updated)\b/i.test(q);
  const cacheTerms = [...new Set(q.split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !CUST_GENERIC_STOP.has(t)))].sort().slice(0, 6);
  const topNMatch = /\btop\s*(\d{1,2})\b/i.exec(q)?.[1] || '';
  const intentKey = (/(btr|btp|btc|bts|released|oldest|newest|thickest|thinnest|heaviest|widest|longest|top|open\s*order|customer|grade|loc|status)/i.exec(q)?.[0] || 'base').toLowerCase().replace(/\s+/g, '');

  for (const w of wanted.filter((x) => x.pages.some((p) => canAccessPage(access, p))).slice(0, askAll ? 4 : 2)) {
    tasks.push((async () => {
      try {
        // Check persistent D1 sheet digest cache FIRST for instant cold-start replies!
        // Include ALL sorted non-generic tokens (customer/grade/etc.) so e.g. Suzlon never collides with GRI Towers!
        const cacheKey = `${w.key}::${cacheTerms.join(',') || 'summary'}::${intentKey}${topNMatch ? ':' + topNMatch : ''}${negatesSlab ? ':noslab' : ''}`;
        const d1Entries = (!forceFresh && w.key !== 'sheets/balance-heat.csv') ? await loadD1SheetCache() : {};
        const hit = d1Entries[cacheKey];
        if (hit && hit.text && (Date.now() - (hit.at || 0) < SHEET_CACHE_TTL_MS)) {
          sections.push(hit.text);
          sources.push(w.label);
          return;
        }
        let rows = await loadBlobRows(w.key, w.kind);
        if (rows && rows.length) {
          // ZSTK has NO Customer column — enrich with EBTP Sold To Party Name via UID/SO join before filtering & summarizing!
          if (w.key === 'sheets/zstk.json') {
            const ebtpRows = await loadBlobRows('sheets/ebtp.csv', 'csv').catch(() => null);
            if (ebtpRows) rows = enrichZstkWithCustomers(rows, ebtpRows);
          }
          const digest = summarizeTable(w.label, rows, terms, q);
          const digestText = typeof digest === 'string' ? digest : digest.text;
          if (digest && Array.isArray(digest.tables) && digest.tables.length) {
            dataTables.push(...digest.tables);
          }
          sections.push(digestText);
          sources.push(w.label);
          if (w.key === 'sheets/zstk.json' && !sources.includes('EBTP / Orderbook')) sources.push('EBTP / Orderbook');
          if (w.key !== 'sheets/balance-heat.csv') dirtySheetCache[cacheKey] = { at: Date.now(), text: digestText };
        }
      } catch { /* skip */ }
    })());
  }

  // Admin-only live AI Usage & ACL summary (never exposed to non-admins)
  if (access.admin && /(ai\s+usage|token|who\s+used|sessions?\s+count|approved\s+users?|how\s+many\s+users?|admin\s+stats|user\s+count|acl)/i.test(q)) {
    tasks.push((async () => {
      try {
        const res = await get(USAGE_KEY, { fresh: false });
        if (res) {
          const db = JSON.parse(await new Response(res.body).text());
          const t = db.totals || {};
          const topUsers = Object.entries(db.users || {})
            .sort((a, b) => (b[1].totalTokens || 0) - (a[1].totalTokens || 0))
            .slice(0, 5)
            .map(([em, u]) => `${em}(${u.requests} req, ${u.totalTokens} tok)`)
            .join(', ');
          sections.push(`### Admin — AI Usage (D1)\nRequests: ${t.requests || 0} (errors: ${t.errors || 0}) | Tokens: ${t.totalTokens || 0} | Users: ${Object.keys(db.users || {}).length} | Sessions: ${Object.keys(db.sessions || {}).length}${topUsers ? `\nTop users: ${topUsers}` : ''}`);
          sources.push('AI Usage (Admin)');
        }
      } catch { /* skip */ }
    })());
    tasks.push((async () => {
      try {
        const res = await get('acl/registry.json', { fresh: false });
        if (res) {
          const reg = JSON.parse(await new Response(res.body).text());
          const users = Object.values(reg.users || {});
          const approved = users.filter((u) => u.status === 'approved').length;
          const pending = users.filter((u) => u.status === 'pending').length;
          const blocked = users.filter((u) => u.status === 'blocked').length;
          sections.push(`### Admin — User Registry (ACL)\nTotal: ${users.length} | Approved: ${approved} | Pending: ${pending} | Blocked: ${blocked} | Open Access: ${reg.openAccess ? 'ON' : 'OFF'}`);
          sources.push('ACL Registry');
        }
      } catch { /* skip */ }
    })());
  }

  // Hard cap on background data reads so slow Google Sheets never cause a 504 Gateway Timeout.
  await withTimeout(Promise.allSettled(tasks), CTX_BUDGET_MS, null);
  if (Object.keys(dirtySheetCache).length) {
    await withTimeout(saveD1SheetCache(dirtySheetCache), 700, null);
  }

  if (/(where\s+is|which\s+page|tool|dashboard|menu|feature|what\s+can\s+you|my\s+access|available\s+pages|find\s+the)/i.test(q)) {
    const allowed = TOOL_CATALOG.filter((t) => canAccessPage(access, t.page));
    if (allowed.length) {
      sections.push(`### Pages You Can Access (${allowed.length})\n` + allowed.map((t) => `- ${t.name} (\`${t.page}\`): ${t.desc}`).join('\n'));
    }
  }

  return { text: sections.join('\n\n').slice(0, MAX_DATA_CTX_CHARS), sources, tables: dataTables };
}

// ── Durable AI Usage Telemetry in Cloudflare D1 (ai-chat/_usage.json) ──
async function recordAiUsage(ev) {
  try {
    let db = null;
    try {
      const res = await get(USAGE_KEY, { fresh: true });
      if (res) db = JSON.parse(await new Response(res.body).text());
    } catch { /* start fresh */ }
    if (!db || typeof db !== 'object') {
      db = { v: 1, totals: {}, users: {}, sessions: {}, models: {}, daily: {}, recent: [] };
    }
    db.totals = db.totals || {};
    db.users = db.users || {};
    db.sessions = db.sessions || {};
    db.models = db.models || {};
    db.daily = db.daily || {};
    db.recent = Array.isArray(db.recent) ? db.recent : [];

    const email = String(ev.email || 'unknown').toLowerCase();
    const tid = String(ev.threadId || 'unknown').slice(0, 40);
    const model = String(ev.model || 'unknown').slice(0, 64);
    const modelLabel = String(ev.modelLabel || model).slice(0, 48);
    const day = istDayKey(ev.ts);
    const pTok = Number(ev.promptTokens) || 0;
    const cTok = Number(ev.completionTokens) || 0;
    const tTok = Number(ev.totalTokens) || (pTok + cTok);
    const lat = Number(ev.latencyMs) || 0;
    const ok = Boolean(ev.ok);
    const vis = ev.visionUsed ? 1 : 0;
    const files = Number(ev.fileCount) || 0;
    const dash = ev.sources?.length ? 1 : 0;
    const fb = ev.fallbackUsed ? 1 : 0;

    // Global totals
    const T = db.totals;
    T.requests = (T.requests || 0) + 1;
    if (!ok) T.errors = (T.errors || 0) + 1;
    T.promptTokens = (T.promptTokens || 0) + pTok;
    T.completionTokens = (T.completionTokens || 0) + cTok;
    T.totalTokens = (T.totalTokens || 0) + tTok;
    T.visionRequests = (T.visionRequests || 0) + vis;
    T.fileAttachments = (T.fileAttachments || 0) + files;
    T.dashboardReads = (T.dashboardReads || 0) + dash;
    T.fallbacks = (T.fallbacks || 0) + fb;
    T.totalLatencyMs = (T.totalLatencyMs || 0) + lat;
    T.updatedAt = ev.ts;

    // User-wise rollup
    const U = db.users[email] || {
      requests: 0, errors: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0,
      visionCount: 0, fileCount: 0, dashboardReads: 0, fallbacks: 0, totalLatencyMs: 0,
      models: {}, sources: {}, sessionIds: [], lastActive: 0,
    };
    U.requests += 1;
    if (!ok) U.errors += 1;
    U.promptTokens += pTok;
    U.completionTokens += cTok;
    U.totalTokens += tTok;
    U.visionCount += vis;
    U.fileCount += files;
    U.dashboardReads += dash;
    U.fallbacks += fb;
    U.totalLatencyMs += lat;
    U.lastActive = ev.ts;
    U.models[modelLabel] = (U.models[modelLabel] || 0) + 1;
    for (const s of (ev.sources || []).slice(0, 4)) U.sources[s] = (U.sources[s] || 0) + 1;
    if (Array.isArray(U.sessionIds) && !U.sessionIds.includes(tid)) {
      U.sessionIds.push(tid);
      if (U.sessionIds.length > 60) U.sessionIds = U.sessionIds.slice(-60);
    }
    db.users[email] = U;

    // Session-wise rollup (keep most recent 80 sessions)
    const S = db.sessions[tid] || {
      sessionId: tid, email, title: String(ev.threadTitle || 'Chat').slice(0, 56),
      startedAt: ev.ts, lastActive: ev.ts, turns: 0, errors: 0, totalTokens: 0,
      totalLatencyMs: 0, visionTurns: 0, dashboardReads: 0, models: {}, sources: [], lastStatus: 'OK',
    };
    S.email = email;
    if (ev.threadTitle) S.title = String(ev.threadTitle).slice(0, 56);
    S.lastActive = ev.ts;
    S.turns += 1;
    if (!ok) S.errors += 1;
    S.totalTokens += tTok;
    S.totalLatencyMs += lat;
    S.visionTurns += vis;
    S.dashboardReads += dash;
    S.models[modelLabel] = (S.models[modelLabel] || 0) + 1;
    for (const s of (ev.sources || []).slice(0, 5)) if (!S.sources.includes(s)) S.sources.push(s);
    S.lastStatus = ok ? 'OK' : 'ERR';
    db.sessions[tid] = S;
    const sKeys = Object.keys(db.sessions);
    if (sKeys.length > 80) {
      sKeys.sort((a, b) => (db.sessions[a].lastActive || 0) - (db.sessions[b].lastActive || 0))
        .slice(0, sKeys.length - 80)
        .forEach((k) => delete db.sessions[k]);
    }

    // Model-wise rollup
    const M = db.models[model] || { label: modelLabel, requests: 0, errors: 0, totalTokens: 0, totalLatencyMs: 0, fallbacks: 0, lastUsed: 0 };
    M.label = modelLabel;
    M.requests += 1;
    if (!ok) M.errors += 1;
    M.totalTokens += tTok;
    M.totalLatencyMs += lat;
    M.fallbacks += fb;
    M.lastUsed = ev.ts;
    db.models[model] = M;

    // Daily rollup (last 14 days)
    const D = db.daily[day] || { requests: 0, errors: 0, tokens: 0, users: [] };
    D.requests += 1;
    if (!ok) D.errors += 1;
    D.tokens += tTok;
    if (!D.users.includes(email) && D.users.length < 200) D.users.push(email);
    db.daily[day] = D;
    const dKeys = Object.keys(db.daily).sort();
    if (dKeys.length > 14) dKeys.slice(0, dKeys.length - 14).forEach((k) => delete db.daily[k]);

    // Recent ring buffer (last 100 events)
    db.recent.unshift({
      ts: ev.ts, email, threadId: tid, modelLabel, ok, fallbackUsed: Boolean(fb),
      visionUsed: Boolean(vis), fileCount: files, sources: (ev.sources || []).slice(0, 4),
      latencyMs: lat, promptTokens: pTok, completionTokens: cTok, totalTokens: tTok,
      error: ok ? '' : String(ev.error || '').slice(0, 120),
    });
    if (db.recent.length > 100) db.recent.length = 100;

    await put(USAGE_KEY, JSON.stringify(db), { contentType: 'application/json' });
  } catch {
    // Non-fatal: never block user chat reply if telemetry write fails.
  }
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
    ...(Array.isArray(m?.sourceMeta) && m.sourceMeta.length ? { sourceMeta: m.sourceMeta.slice(0, 6).map((x) => ({ name: String(x?.name || '').slice(0, 32), istTime: String(x?.istTime || '').slice(0, 16), ageHours: Number.isFinite(Number(x?.ageHours)) ? Number(x.ageHours) : null, stale: Boolean(x?.stale) })) } : {}),
    ...(Array.isArray(m?.dataTables) && m.dataTables.length ? { dataTables: m.dataTables.slice(0, 3).map((t) => ({ title: String(t.title || '').slice(0, 96), subtitle: String(t.subtitle || '').slice(0, 140), columns: (t.columns || []).slice(0, 14), rows: (t.rows || []).slice(0, 300), ...(Array.isArray(t.rowKinds) ? { rowKinds: t.rowKinds.slice(0, 300) } : {}), ...(t.noAutoTotal ? { noAutoTotal: true } : {}), exportName: String(t.exportName || 'table').slice(0, 48), statusCol: Number.isInteger(t.statusCol) ? t.statusCol : -1, pageSize: Number(t.pageSize) || 25 })) } : {}),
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
  let inner = env, rawBytes = text.length, storedBytes = text.length;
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
  return { threads: normalizeThreads(inner), rawBytes, storedBytes, updatedAt: inner?.updatedAt || null };
}
async function readCloudStore(email) {
  try {
    const key = await historyKeyFor(email);
    const res = await get(key, { fresh: true });
    if (!res) return { threads: [], rawBytes: 0, storedBytes: 0, updatedAt: null };
    return await decompressStore(await new Response(res.body).text());
  } catch { return { threads: [], rawBytes: 0, storedBytes: 0, updatedAt: null }; }
}
async function writeCloudStore(email, threads) {
  try {
    const key = await historyKeyFor(email);
    const payload = await compressStore(threads);
    await put(key, payload, { contentType: 'application/json' });
    const p = JSON.parse(payload);
    return { synced: true, rawBytes: p.rawBytes || payload.length, storedBytes: p.storedBytes || payload.length };
  } catch { return { synced: false }; }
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
  const apiMsgs = [], savedMsgs = [];
  let hasImages = false;
  let lastFileCount = 0;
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
      role, content: text,
      media: media.map((x) => (x.kind === 'image' ? { kind: 'image', name: x.name, thumb: x.thumb, size: x.size } : { kind: 'file', name: x.name, size: x.size, preview: x.preview })),
      modelLabel: m.modelLabel, sources: m.sources, latencyMs: m.latencyMs, tokens: m.tokens, fallbackUsed: m.fallbackUsed, ts: m.ts,
    }));

    const isLastTurn = i === sliced.length - 1 && role === 'user';
    const files = media.filter((x) => x.kind === 'file' && x.textContent);
    if (isLastTurn) lastFileCount = files.length;
    const fileNotes = files.map((x) => `\n[Attached file: ${x.name}]\n${x.textContent}`).join('');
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
  return { apiMsgs, savedMsgs, hasImages, lastFileCount };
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
    if (url.searchParams.get('thinkVerbs') === '1') {
      const verbs = await loadThinkVerbBank(false);
      return reply({ verbs, count: verbs.length, storage: 'cloudflare-d1' });
    }
    let isAdmin = false;
    let userName = String(session.name || '').trim();
    try {
      const acc = await resolveAccess(session.email);
      isAdmin = Boolean(acc.admin);
      if (!userName && acc.user?.name) userName = String(acc.user.name).trim();
    } catch {}
    if (!userName) {
      userName = String(session.email || '').split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    }
    const pool = activePool();
    const providers = getProvidersSummary();
    const configuredProviders = providers.filter((p) => p.configured).length;
    const configured = pool.length > 0;
    const autoLabel = configuredProviders > 1 ? 'Auto (All Free)' : 'Nemotron Auto';
    const autoDesc = configuredProviders > 1
      ? `Rotates ${pool.length} models across ${configuredProviders} free cloud APIs`
      : `Rotates ${pool.length} healthy free models`;
    return reply({
      configured, isAdmin, userName, defaultModel: AUTO_MODEL_ID, visionModel: VISION_MODEL_ID,
      autoLabel, providers, configuredProviders,
      models: [{ id: AUTO_MODEL_ID, label: autoLabel, desc: autoDesc }, ...pool.map(({ id, label, desc, provider }) => ({ id, label, desc, provider }))],
      healthyModels: healthyCount(), totalModels: pool.length, rateLimitPerMin: RATE_LIMIT, storage: 'cloudflare-d1',
    });
  }

  if (req.method === 'DELETE') {
    if (!sameOrigin(req)) return reply({ error: 'Same-origin request required' }, 403);
    const session = await verifySession(readCookie(req, 'session'));
    if (!session) return reply({ error: 'Sign in required' }, 401);
    const url = new URL(req.url);
    const lessonId = url.searchParams.get('lessonId');
    if (lessonId) {
      const access = await resolveAccess(session.email);
      if (!access.admin) return reply({ error: 'Admin access required' }, 403);
      const lessons = (await readLessons(true)).filter((l) => l.id !== lessonId);
      await put(MEMORY_KEY, JSON.stringify({ v: 1, updatedAt: new Date().toISOString(), lessons }), { contentType: 'application/json' });
      memoryCache = { at: Date.now(), lessons };
      await recordAudit({ actor: session.email, action: 'ai_memory_delete', target: lessonId, detail: `Remaining: ${lessons.length}` });
      return reply({ deleted: lessonId, count: lessons.length });
    }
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
  } catch { return reply({ error: 'Unable to verify account access right now.' }, 503); }

  const poolNow = activePool();
  if (!poolNow.length) {
    return reply({
      error: access.admin ? 'No AI provider keys configured (set NVIDIA_API_KEY, GEMINI_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY, CF_AI_TOKEN+CF_ACCOUNT_ID, SILICONFLOW_API_KEY, or SAMBANOVA_API_KEY).' : FRIENDLY_ERROR,
      code: access.admin ? 'not_configured' : 'ai_unavailable',
    }, 503);
  }

  let body;
  try { body = await req.json(); } catch { return reply({ error: 'Invalid JSON request body.' }, 400); }

  // Admin-only live API key & multi-provider catalog probe (never logs secrets, never pollutes usage stats)
  if (body?.mode === 'probe_models') {
    if (!access.admin) return reply({ error: 'Admin access required' }, 403);
    const providers = getProvidersSummary();
    const targets = [];
    // Include every configured non-NVIDIA pool model
    for (const entry of poolNow) {
      if (entry.provider !== 'nvidia') targets.push(entry);
    }
    // Include full 17-model NVIDIA catalog when NVIDIA_API_KEY is configured
    const nvCfg = getProviderConfig('nvidia');
    if (nvCfg?.key) {
      const nvProbeIds = [
        'nvidia/nemotron-3.5-super-vl-120b-a12b',
        'nvidia/nemotron-3.5-lightning-30b-a3b',
        'qwen/qwen4-35b-a3b',
        'z-ai/glm-5.3-flash',
        'minimaxai/minimax-m3.1-flash',
        'moonshotai/kimi-k3.1-pro',
        'stepfun-ai/step-5-preview',
        'thinkingmachines/inkling-2-mini',
        'thinkingmachines/inkling-2-small',
        'poolside/laguna-xs-2.1',
        'nvidia/cosmos-reason2-8b',
        'nvidia/nemotron-3.5-decision-8b',
        'nvidia/nemotron-3.5-bolt-e4b',
        'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
        'nvidia/nemotron-3-ultra-550b-a55b',
        'google/gemma-3-12b-it',
        'google/gemma-3-4b-it',
      ];
      for (const apiModel of nvProbeIds) {
        targets.push({ id: apiModel, provider: 'nvidia', apiModel });
      }
    }
    const results = await Promise.all(targets.map(async (entry) => {
      const pCfg = getProviderConfig(entry.provider);
      const t0 = Date.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 6_500);
      try {
        const reqBody = buildProviderReqBody(entry, {
          messages: [{ role: 'user', content: 'Reply with only: OK' }],
          temperature: 0.1,
          top_p: 0.9,
          max_tokens: 24,
          hasImages: false,
        });
        const res = await fetch(pCfg.endpoint, {
          method: 'POST',
          headers: providerHeaders(entry.provider, pCfg.key),
          body: JSON.stringify(reqBody),
          signal: ctrl.signal,
        });
        const txt = await res.text();
        const ms = Date.now() - t0;
        let data = null;
        try { data = JSON.parse(txt); } catch { /* non-JSON */ }
        if (!res.ok) {
          const msg = String(data?.error?.message || data?.detail || data?.message || txt).slice(0, 140).replace(/\s+/g, ' ');
          return { id: entry.apiModel, provider: pCfg.label, inPool: MODEL_POOL.some((m) => m.id === entry.id), ok: false, status: res.status, ms, error: msg };
        }
        const content = String(data?.choices?.[0]?.message?.content || '').trim();
        return {
          id: entry.apiModel,
          provider: pCfg.label,
          inPool: MODEL_POOL.some((m) => m.id === entry.id),
          ok: Boolean(content),
          status: res.status,
          ms,
          reply: content.slice(0, 40),
          error: content ? '' : 'empty content',
        };
      } catch (e) {
        return { id: entry.apiModel, provider: pCfg.label, inPool: MODEL_POOL.some((m) => m.id === entry.id), ok: false, status: 0, ms: Date.now() - t0, error: e?.name === 'AbortError' ? 'Timed out (>6.5s)' : String(e?.message || 'Error').slice(0, 100) };
      } finally {
        clearTimeout(timer);
      }
    }));
    results.sort((a, b) => (Number(b.ok) - Number(a.ok)) || (a.ms - b.ms));
    const working = results.filter((r) => r.ok).length;
    const authFail = results.length > 0 && results.every((r) => r.status === 401 || r.status === 403);
    const badProviders = [...new Set(results.filter((r) => r.status === 401).map((r) => r.provider))];
    return reply({ checkedAt: new Date().toISOString(), providers, keyValid: !authFail && working > 0, authError: authFail, badProviders, total: results.length, working, results }, 200);
  }

  // Lightweight AI-generated, non-repeating thinking verbs stored permanently in Cloudflare D1 (never hardcoded)
  if (body?.mode === 'think_phrases') {
    if (!checkThinkRate(session.email)) return reply({ phrases: [], bankCount: 0 }, 200);
    const result = await generateThinkPhrases({
      prompt: body.prompt,
      pageTitle: body.pageTitle,
      exclude: body.exclude,
      count: body.count,
    });
    return reply({ phrases: result.phrases || [], bankCount: result.bankCount || 0 }, 200);
  }

  const rate = checkRateLimit(session.email);
  if (!rate.allowed) {
    return reply({
      error: access.admin ? `Rate limit reached (${RATE_LIMIT}/min). Wait ${rate.retryAfterSec}s.` : 'Give me a few seconds to catch my breath, then please retry.',
      code: 'rate_limited',
    }, 429);
  }

  // Admin-only manual teaching endpoint (from admin.html#ai)
  if (body?.addLesson?.rule) {
    if (!access.admin) return reply({ error: 'Admin access required' }, 403);
    const saved = await saveLesson(body.addLesson.rule, { email: session.email, scope: body.addLesson.scope || 'global' });
    if (!saved) return reply({ error: 'Rule too short or blocked for safety.' }, 400);
    await recordAudit({ actor: session.email, action: 'ai_memory_add', target: body.addLesson.scope || 'global', detail: body.addLesson.rule.slice(0, 120) });
    return reply({ added: true, rule: saved });
  }
  // Admin-only inline lesson editing endpoint (from admin.html#ai)
  if (body?.editLesson?.id && body?.editLesson?.rule) {
    if (!access.admin) return reply({ error: 'Admin access required' }, 403);
    const id = String(body.editLesson.id).slice(0, 64);
    const clean = String(body.editLesson.rule || '').replace(/\s+/g, ' ').trim().slice(0, 260);
    if (clean.length < 8 || UNSAFE_MEMORY_RE.test(clean)) return reply({ error: 'Rule too short or blocked for safety.' }, 400);
    const scope = String(body.editLesson.scope || 'global').trim().slice(0, 48) || 'global';
    const rawRes = await get(MEMORY_KEY, { fresh: true }).catch(() => null);
    let savedList = [];
    if (rawRes) {
      try { savedList = JSON.parse(await new Response(rawRes.body).text())?.lessons || []; } catch { savedList = []; }
    }
    const idx = savedList.findIndex((l) => l.id === id);
    if (idx !== -1) {
      savedList[idx] = { ...savedList[idx], rule: clean, scope, keywords: lessonKeywords(`${scope} ${clean}`), updatedAt: Date.now(), taughtBy: String(session.email).toLowerCase() };
    } else {
      // Allow overriding a core schema lesson by persisting an entry with the same ID
      savedList.unshift({ id, rule: clean, scope, keywords: lessonKeywords(`${scope} ${clean}`), taughtBy: String(session.email).toLowerCase(), hits: 0, createdAt: Date.now(), updatedAt: Date.now() });
    }
    const trimmed = savedList.slice(0, MAX_LESSONS);
    await put(MEMORY_KEY, JSON.stringify({ v: 1, updatedAt: new Date().toISOString(), lessons: trimmed }), { contentType: 'application/json' });
    memoryCache = { at: Date.now(), lessons: trimmed };
    await recordAudit({ actor: session.email, action: 'ai_memory_edit', target: id, detail: clean.slice(0, 120) });
    return reply({ edited: true, id, rule: clean, scope });
  }

  const built = buildApiAndSavedMessages(body?.messages);
  if (!built) return reply({ error: 'Provide a message or attach media.' }, 400);

  const useDashboardCtx = body?.includeDashboard !== false;
  const pageCtxRaw = useDashboardCtx && typeof body?.pageContext?.text === 'string'
    ? body.pageContext.text.trim().slice(0, MAX_PAGE_CTX_CHARS) : '';
  const pageCtxTitle = useDashboardCtx && typeof body?.pageContext?.title === 'string'
    ? body.pageContext.title.trim().slice(0, 80) : '';
  const lastUserText = String(built.savedMsgs[built.savedMsgs.length - 1]?.content || '');
  const entityIds = extractEntityIds(lastUserText);
  // Carry forward previous user question intent on short follow-up corrections — NEVER when an explicit SO/UID/Batch ID is asked!
  const prevUserMsgs = built.savedMsgs.slice(0, -1).filter((m) => m.role === 'user');
  const prevUserText = prevUserMsgs.length ? String(prevUserMsgs[prevUserMsgs.length - 1].content || '').slice(0, 160) : '';
  const intentQuery = (!entityIds.length && lastUserText.length < 160 && prevUserText) ? `${prevUserText} ${lastUserText}` : lastUserText;

  // Hard wall-clock budget guarantees JSON replies well under Vercel Edge (25s) & Amplify (30s) limits.
  const reqStart = Date.now();
  const isProactive = body?.proactive === true;
  const [dataCtx, entityCtx, webCtx, allLessons, blobFreshMap] = await Promise.all([
    (useDashboardCtx && !entityIds.length)
      ? withTimeout(buildDashboardDataContext(`${pageCtxTitle} ${intentQuery}`, access), CTX_BUDGET_MS + 300, { text: '', sources: [] })
      : Promise.resolve({ text: '', sources: [] }),
    (useDashboardCtx && entityIds.length && !isProactive)
      ? withTimeout(buildEntityLookupContext(entityIds, access), CTX_BUDGET_MS + 500, { text: '', sources: [] })
      : Promise.resolve({ text: '', sources: [] }),
    withTimeout(buildLiveWebContext(lastUserText, { isProactive }), CTX_BUDGET_MS + 300, { text: '', sources: [] }),
    withTimeout(readLessons(false), 1_200, []),
    withTimeout(fetchSheetFreshness(), 1_100, {}),
  ]);

  const combinedDataText = [entityCtx.text, dataCtx.text].filter(Boolean).join('\n\n');
  const sourceLabels = [];
  if (pageCtxRaw && pageCtxTitle) sourceLabels.push(pageCtxTitle);
  for (const s of [...entityCtx.sources, ...dataCtx.sources, ...webCtx.sources]) if (!sourceLabels.includes(s)) sourceLabels.push(s);

  const matchedLessons = recallLessons(allLessons, intentQuery, pageCtxTitle);
  const pendingLesson = isProactive ? null : buildLessonFromCorrection(lastUserText, prevUserText, pageCtxTitle);

  const istNow = formatIstNow(reqStart);
  const playbook = useDashboardCtx ? getRelevantKnowledge(intentQuery, pageCtxTitle) : '';
  const profileName = String(session.name || access?.user?.name || '').trim() ||
    String(session.email || '').split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const firstName = profileName.split(/\s+/)[0] || '';
  let systemContent = SYSTEM_PROMPT +
    `\n\n[LIVE CLOCK — INDIAN STANDARD TIME]\nCurrent date & time: ${istNow.display}\nISO date (IST): ${istNow.dateIso}\nNSE equity market hours: Mon–Fri 09:15–15:30 IST (currently ${istNow.isNseOpen ? 'OPEN' : 'CLOSED'}).\nAlways answer time/date questions in IST.\n[/LIVE CLOCK]`;
  if (isProactive) {
    systemContent += `\n\n[PROACTIVE INSIGHT MODE]\nShare ONE crisp, genuinely useful insight or suggestion (2–3 short lines max) about the currently open page using real data below — no fluff, no greetings, no forced KPI/table blocks. Optionally add 1 clickable follow-up in \`\`\`actions.\n[/PROACTIVE INSIGHT MODE]`;
  }
  if (firstName) {
    systemContent += `\n\n[USER PROFILE]\nYou are chatting with ${profileName} (${session.email}). Address them naturally as ${firstName} when greeting or when it fits — never repeat their name awkwardly in every sentence.\n[/USER PROFILE]`;
  }
  if (matchedLessons.length) {
    systemContent += `\n\n[LEARNED CORRECTIONS — ALWAYS FOLLOW]\n` +
      matchedLessons.map((l, i) => `${i + 1}. ${l.rule}`).join('\n') +
      `\n[/LEARNED CORRECTIONS]`;
  }
  if (webCtx.text) {
    systemContent += `\n\n[LIVE WEB CONTEXT — REAL-TIME GROUNDING]\n${webCtx.text}\n[/LIVE WEB CONTEXT]`;
  }
  if (playbook) {
    systemContent += `\n\n[DASHBOARD PLAYBOOK]\n${playbook}\n[/DASHBOARD PLAYBOOK]`;
  }
  const schemaCtx = useDashboardCtx ? getRelevantSchemaContext(`${pageCtxTitle} ${intentQuery}`) : '';
  if (schemaCtx) {
    systemContent += `\n\n[RAW SHEET SCHEMA & PPC GLOSSARY]\n${schemaCtx}\n[/RAW SHEET SCHEMA & PPC GLOSSARY]`;
  }
  if (pageCtxRaw || combinedDataText) {
    const parts = [];
    // RAW DATA SHEETS FIRST (primary source of truth); open-page DOM is secondary context only!
    if (combinedDataText) parts.push(`## Raw Live Data Sheets (Primary Source of Truth)\n${combinedDataText}`);
    if (pageCtxRaw) parts.push(`## Currently Open Page DOM (Secondary Reference — ${pageCtxTitle || 'Dashboard Page'})\n${pageCtxRaw}`);
    systemContent += `\n\n[DASHBOARD CONTEXT]\n${parts.join('\n\n')}\n[/DASHBOARD CONTEXT]`;
  }

  const threadId = String(body?.threadId || crypto.randomUUID()).slice(0, 40);
  const requestedModel = String(body?.model || AUTO_MODEL_ID).trim();
  const promptChars = systemContent.length + built.apiMsgs.reduce((a, m) => a + (typeof m.content === 'string' ? m.content.length : 2000), 0);
  const candidates = orderedCandidates(requestedModel, built.hasImages, promptChars).slice(0, 6);
  // Pre-load user's D1 thread store in parallel with the AI call (zero added latency!).
  const storePromise = readCloudStore(session.email).catch(() => ({ threads: [] }));
  const start = Date.now();
  let lastError = 'All free models are currently busy.';
  let lastStatus = 502;
  const tried = [];

  async function callModelOnce(model, timeoutMs, extSignal) {
    const entry = getPoolEntry(model);
    const pCfg = entry ? getProviderConfig(entry.provider) : null;
    if (!entry || !pCfg?.key || !pCfg?.endpoint) throw new Error('provider unconfigured');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error('Timed out')), timeoutMs);
    const onExt = () => ctrl.abort(new Error('Canceled'));
    if (extSignal) extSignal.addEventListener('abort', onExt, { once: true });
    const st = statsFor(model);
    try {
      const reqBody = buildProviderReqBody(entry, {
        messages: [{ role: 'system', content: systemContent }, ...built.apiMsgs],
        temperature: 0.35,
        top_p: 0.9,
        max_tokens: 1024,
        hasImages: built.hasImages,
      });
      const upstream = await fetch(pCfg.endpoint, {
        method: 'POST',
        headers: providerHeaders(entry.provider, pCfg.key),
        body: JSON.stringify(reqBody),
        signal: ctrl.signal,
      });
      const text = await upstream.text();
      let data = null;
      try { data = JSON.parse(text); } catch { /* non-JSON */ }
      if (!upstream.ok) {
        st.errors += 1;
        // Cool down just this model/provider so one bad key or 429 never kills the other free APIs!
        st.until = Date.now() + (upstream.status === 401 || upstream.status === 403 || upstream.status === 404 ? 600_000 : upstream.status === 429 ? 90_000 : 30_000);
        const msg = data?.error?.message || data?.detail || data?.message || `HTTP ${upstream.status}`;
        tried.push(`${shortLabel(model)} (${upstream.status})`);
        throw Object.assign(new Error(msg), { status: upstream.status });
      }
      const msgObj = data?.choices?.[0]?.message || {};
      const rawContent = (typeof msgObj.content === 'string' && msgObj.content.trim()) ? msgObj.content : '';
      if (!rawContent) {
        st.errors += 1; st.until = Date.now() + 25_000;
        tried.push(`${shortLabel(model)} (empty)`);
        throw new Error('empty response');
      }
      const parsedOut = extractActions(rawContent);
      // HARD GATE: never open pages / click UI unless user explicitly asked (or confirmed an offer to open).
      const prevAst = [...built.savedMsgs].slice(0, -1).reverse().find((m) => m.role === 'assistant');
      const prevAstText = prevAst ? String(prevAst.content || '') : '';
      const recentCtxText = built.savedMsgs.slice(-5, -1).map((m) => String(m.content || '')).join(' ').slice(0, 800);
      const actions = (!isProactive && allowUiActions(lastUserText, prevAstText))
        ? synthesizeUiActions(lastUserText, prevAstText, parsedOut.actions, recentCtxText)
        : [];
      const content = parsedOut.text || (actions.length ? 'Opening that for you…' : '');
      if (!content) {
        st.errors += 1; st.until = Date.now() + 15_000;
        tried.push(`${shortLabel(model)} (action-only)`);
        throw new Error('action-only');
      }
      st.uses += 1; st.lastUsed = Date.now(); st.until = 0;
      const callMs = Date.now() - start;
      st.emaMs = st.emaMs > 0 ? Math.round(st.emaMs * 0.7 + callMs * 0.3) : callMs;
      return { model, content, actions, data };
    } catch (e) {
      if (!e.status && ctrl.signal.aborted && e.message !== 'Canceled') {
        st.errors += 1; st.until = Date.now() + 25_000;
        tried.push(`${shortLabel(model)} (Timed out)`);
      }
      throw e;
    } finally {
      clearTimeout(timer);
      if (extSignal) extSignal.removeEventListener('abort', onExt);
    }
  }

  // Hedged parallel racing in waves of 2 (auto) or 1 (manual/vision first): first valid reply wins & aborts the loser!
  const waves = (!built.hasImages && requestedModel === AUTO_MODEL_ID)
    ? [candidates.slice(0, 2), candidates.slice(2, 4), candidates.slice(4, 6)].filter((w) => w.length)
    : candidates.slice(0, MAX_FALLBACK_ATTEMPTS).map((m) => [m]);

  let winner = null;
  for (let wi = 0; wi < waves.length; wi++) {
    const wave = waves[wi];
    const remaining = TOTAL_BUDGET_MS - (Date.now() - reqStart);
    if (remaining < 3_000) { lastError = 'Request time budget reached.'; lastStatus = 504; break; }
    // Cap Wave 1 at 6.5s when a Wave 2 fallback exists so Wave 2 ALWAYS gets time to run!
    const waveCap = (wi === 0 && waves.length > 1) ? 6_500 : (wi === 1 && waves.length > 2 ? 5_500 : MODEL_TIMEOUT_MS);
    const waveTimeout = Math.min(waveCap, Math.max(3_000, remaining - SAVE_BUDGET_MS - 300));
    const raceCtrl = new AbortController();
    try {
      winner = await Promise.any(wave.map((m) => callModelOnce(m, waveTimeout, raceCtrl.signal)));
      raceCtrl.abort();
      break;
    } catch (aggErr) {
      raceCtrl.abort();
      const errs = Array.isArray(aggErr?.errors) ? aggErr.errors : [aggErr];
      lastError = errs.map((e) => e?.message).filter(Boolean).join('; ') || 'Timed out';
      lastStatus = errs.every((e) => e?.status === 401) ? 401 : errs.some((e) => e?.status === 429) ? 429 : 504;
    }
  }

  if (winner) {
    const { model, content, actions, data } = winner;
    const latencyMs = Date.now() - start;
    const promptTokens = data?.usage?.prompt_tokens || 0;
    const completionTokens = data?.usage?.completion_tokens || 0;
    const tokens = data?.usage?.total_tokens || (promptTokens + completionTokens) || null;
    const modelLabel = shortLabel(model);

    const store = await withTimeout(storePromise, 1_000, { threads: [] });
    const existing = (store.threads || []).find((t) => t.id === threadId);
    const baseMsgs = Array.isArray(body?.allHistory) && body.allHistory.length
      ? body.allHistory.slice(-MAX_SAVED_MSGS_PER_THREAD).map(compactMsg)
      : (existing ? existing.messages : []);
    const sourceMeta = buildFreshnessMeta(sourceLabels, blobFreshMap, Date.now());
    const dataTables = Array.isArray(dataCtx?.tables) ? dataCtx.tables : [];
    const nextMsgs = [
      ...baseMsgs,
      built.savedMsgs[built.savedMsgs.length - 1],
      compactMsg({ role: 'assistant', content, modelLabel, sources: sourceLabels, sourceMeta, dataTables, latencyMs, tokens, fallbackUsed: tried.length > 0, ts: Date.now() }),
    ].slice(-MAX_SAVED_MSGS_PER_THREAD);
    const threadObj = {
      id: threadId,
      title: existing?.title || deriveTitle(nextMsgs),
      updatedAt: Date.now(),
      messages: nextMsgs,
    };
    const nextThreads = [threadObj, ...(store.threads || []).filter((t) => t.id !== threadId)].slice(0, MAX_THREADS);
    const cloudRes = await withTimeout(
      Promise.all([
        writeCloudStore(session.email, nextThreads),
        recordAiUsage({
          ts: Date.now(), email: session.email, threadId, threadTitle: threadObj.title,
          model, modelLabel, ok: true, fallbackUsed: tried.length > 0,
          visionUsed: built.hasImages, fileCount: built.lastFileCount,
          sources: sourceLabels, latencyMs,
          promptTokens, completionTokens, totalTokens: tokens || 0,
        }),
        pendingLesson ? saveLesson(pendingLesson.rule, { email: session.email, scope: pendingLesson.scope, context: pendingLesson.context }) : Promise.resolve(null),
      ]),
      SAVE_BUDGET_MS,
      [{ synced: false }, null, null]
    );
    const cloud = Array.isArray(cloudRes) ? cloudRes[0] : { synced: false };
    const learnedRule = Array.isArray(cloudRes) ? cloudRes[2] : null;

    return reply({
      reply: content, actions, threadId, threadTitle: threadObj.title, model, modelLabel, sources: sourceLabels, sourceMeta, dataTables,
      learned: Boolean(learnedRule), learnedRule: learnedRule || null, memoryUsed: matchedLessons.length,
      autoRotated: tried.length > 0 || requestedModel === AUTO_MODEL_ID, fallbackUsed: tried.length > 0,
      visionUsed: built.hasImages, tried, healthyModels: healthyCount(), totalModels: poolNow.length,
      latencyMs, usage: data?.usage || null, remaining: rate.remaining, cloud,
    });
  }

  await withTimeout(recordAiUsage({
    ts: Date.now(), email: session.email, threadId, threadTitle: deriveTitle(built.savedMsgs),
    model: candidates[0] || requestedModel, modelLabel: shortLabel(candidates[0] || requestedModel),
    ok: false, fallbackUsed: tried.length > 1, visionUsed: built.hasImages, fileCount: built.lastFileCount,
    sources: sourceLabels, latencyMs: Date.now() - start, error: lastError,
  }), 1_200, null);

  return reply({
    error: access.admin
      ? (lastStatus === 401
        ? `All configured provider API keys returned HTTP 401 (${tried.join(' → ')}).`
        : `Timed out waiting for a fast free model (${tried.join(' → ') || 'budget reached'}). Try again or switch model in the selector.`)
      : FRIENDLY_ERROR,
    code: access.admin ? (lastStatus === 401 ? 'unauthorized' : lastStatus === 504 ? 'timeout' : 'all_models_failed') : 'ai_unavailable',
    ...(access.admin ? { healthyModels: healthyCount(), totalModels: poolNow.length } : {}),
  }, lastStatus === 429 ? 429 : lastStatus === 401 ? 502 : 504);
}
