import { readCookie, verifySession } from '../_session.js';
import { resolveAccess, getRegistry, ADMIN_EMAILS, KNOWN_PAGES } from '../_acl.js';
import { cfBlobConfig, get as blobGet } from '../_blob.js';
import { readAudit } from '../_audit.js';

export const config = { runtime: 'edge' };

// Fast 3s cache keeps rapid polling smooth while protecting free quotas.
const CACHE_TTL_MS = 3000;
const FORCE_COOLDOWN_MS = 1500;
let cache = null; // { at, payload }

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

async function requireAdmin(req) {
  const session = await verifySession(readCookie(req, 'session'));
  if (!session) return null;
  const { admin, registry } = await resolveAccess(session.email);
  if (!admin) return null;
  if (registry) return { session, registry };
  try {
    return { session, registry: await getRegistry() };
  } catch {
    return { session, registry: { users: {} } };
  }
}

async function probeEndpoint({ id, label, platform, env, url, expectAuth }) {
  const start = Date.now();
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    });
    const latencyMs = Date.now() - start;
    const status = res.status;
    const up = (status >= 200 && status < 400) || (expectAuth && status === 401);
    const server = res.headers.get('server') || '';
    const poweredBy = res.headers.get('x-vercel-id')
      ? `Vercel (${String(res.headers.get('x-vercel-id')).split('::')[0]})`
      : res.headers.get('x-amz-cf-pop')
        ? `CloudFront (${res.headers.get('x-amz-cf-pop')})`
        : res.headers.get('cf-ray')
          ? `Cloudflare (${String(res.headers.get('cf-ray')).split('-').pop()})`
          : server || 'OK';
    const contentLength = Number(res.headers.get('content-length') || 0) || null;
    const cacheStatus = res.headers.get('x-vercel-cache') || res.headers.get('x-cache') || res.headers.get('cf-cache-status') || '';
    return { id, label, platform, env, url, up, status, latencyMs, edge: poweredBy, cacheStatus, contentLength, error: null };
  } catch (e) {
    return {
      id,
      label,
      platform,
      env,
      url,
      up: false,
      status: 0,
      latencyMs: Date.now() - start,
      edge: '',
      cacheStatus: '',
      contentLength: null,
      error: e?.name === 'TimeoutError' ? 'Timed out (>4s)' : String(e?.message || 'Unreachable'),
    };
  }
}

async function fetchCloudflareStorage() {
  const cf = cfBlobConfig();
  if (!cf) {
    return { configured: false, ok: false, error: 'BLOB_STORE_URL / BLOB_STORE_TOKEN not configured' };
  }
  const start = Date.now();
  try {
    const res = await fetch(`${cf.url}/`, {
      headers: { authorization: `Bearer ${cf.token}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return { configured: true, ok: false, status: res.status, latencyMs, error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    const state = Array.isArray(data.state) ? data.state : [];
    const blobs = Array.isArray(data.blobs) ? data.blobs : [];
    const d1Bytes = state.reduce((sum, r) => sum + (Number(r.size) || 0), 0);
    const kvBytes = blobs.reduce((sum, b) => sum + (Number(b.size) || 0), 0);
    return {
      configured: true,
      ok: true,
      url: cf.url,
      latencyMs,
      d1: {
        rows: state.length,
        bytes: d1Bytes,
        freeLimitBytes: 5 * 1024 * 1024 * 1024,
        items: state.map((r) => ({
          key: r.key,
          size: Number(r.size) || 0,
          contentType: r.content_type || 'application/json',
          updatedAt: r.updated_at || null,
        })),
      },
      kv: {
        keys: blobs.length,
        bytes: kvBytes,
        freeLimitKeys: 1000,
        freeLimitBytes: 1024 * 1024 * 1024,
        items: blobs.map((b) => ({
          key: b.key,
          size: Number(b.size) || 0,
          contentType: b.contentType || b.content_type || 'application/octet-stream',
          updatedAt: b.updatedAt || b.updated_at || null,
        })),
      },
    };
  } catch (e) {
    return {
      configured: true,
      ok: false,
      latencyMs: Date.now() - start,
      error: e?.name === 'TimeoutError' ? 'Timed out (>4s)' : String(e?.message || 'Storage read failed'),
    };
  }
}

async function fetchCloudflareAnalytics() {
  const token = process.env.CF_API_TOKEN || '';
  const accountId = process.env.CF_ACCOUNT_ID || '';
  if (!token || !accountId) return { configured: false };

  const since24 = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const since7d = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  const until = new Date().toISOString();
  const query = `query($accountTag: string!, $since24: Time!, $since7d: Time!, $until: Time!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        w24: workersInvocationsAdaptive(limit: 20, filter: { datetime_geq: $since24, datetime_leq: $until }) {
          dimensions { scriptName }
          sum { requests errors subrequests }
          quantiles { cpuTimeP50 cpuTimeP99 }
        }
        w7d: workersInvocationsAdaptive(limit: 20, filter: { datetime_geq: $since7d, datetime_leq: $until }) {
          dimensions { scriptName }
          sum { requests errors }
        }
        d1: d1AnalyticsAdaptiveGroups(limit: 10, filter: { datetime_geq: $since24, datetime_leq: $until }) {
          sum { readQueries writeQueries rowsRead rowsWritten }
        }
        kv: kvOperationsAdaptiveGroups(limit: 10, filter: { datetime_geq: $since24, datetime_leq: $until }) {
          sum { requests }
          dimensions { actionType }
        }
      }
    }
  }`;
  try {
    const res = await fetch('https://api.cloudflare.com/client/v4/graphql', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables: { accountTag: accountId, since24, since7d, until } }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { configured: true, ok: false, error: `HTTP ${res.status}` };
    const body = await res.json();
    if (body.errors?.length) return { configured: true, ok: false, error: body.errors[0].message || 'GraphQL error' };
    const acct = body?.data?.viewer?.accounts?.[0] || {};
    const workers24 = (acct.w24 || []).map((w) => ({
      name: w.dimensions?.scriptName || 'worker',
      requests: Number(w.sum?.requests) || 0,
      errors: Number(w.sum?.errors) || 0,
      subrequests: Number(w.sum?.subrequests) || 0,
      cpuP50Us: Math.round(Number(w.quantiles?.cpuTimeP50) || 0),
      cpuP99Us: Math.round(Number(w.quantiles?.cpuTimeP99) || 0),
    }));
    const workers7d = (acct.w7d || []).map((w) => ({
      name: w.dimensions?.scriptName || 'worker',
      requests: Number(w.sum?.requests) || 0,
      errors: Number(w.sum?.errors) || 0,
    }));
    const d1Sum = (acct.d1 || []).reduce((acc, g) => ({
      readQueries: acc.readQueries + (Number(g.sum?.readQueries) || 0),
      writeQueries: acc.writeQueries + (Number(g.sum?.writeQueries) || 0),
      rowsRead: acc.rowsRead + (Number(g.sum?.rowsRead) || 0),
      rowsWritten: acc.rowsWritten + (Number(g.sum?.rowsWritten) || 0),
    }), { readQueries: 0, writeQueries: 0, rowsRead: 0, rowsWritten: 0 });
    const kvOps = {};
    for (const g of acct.kv || []) {
      const k = g.dimensions?.actionType || 'other';
      kvOps[k] = (kvOps[k] || 0) + (Number(g.sum?.requests) || 0);
    }
    return { configured: true, ok: true, workers24, workers7d, d1: d1Sum, kv: kvOps };
  } catch (e) {
    return { configured: true, ok: false, error: String(e?.message || 'Analytics query failed') };
  }
}

async function fetchVercelData() {
  const token = process.env.VERCEL_API_TOKEN || '';
  const quotas = {
    fastDataTransferGb: 100,
    functionInvocations: 100000,
    edgeRequests: 1000000,
    buildHours: 4,
    bandwidthNote: 'Hobby free tier limits (monthly)',
  };
  if (!token) return { configured: false, plan: 'hobby', quotas };

  const teamId = process.env.VERCEL_TEAM_ID || 'team_LQZpglzpdbUrKni7qBGLIyKX';
  const project = process.env.VERCEL_PROJECT_NAME || 'dashboard-one';
  const headers = { Authorization: `Bearer ${token}` };
  const qsDep = new URLSearchParams({ projectId: project, limit: '10' });
  const qsProj = new URLSearchParams();
  if (teamId) { qsDep.set('teamId', teamId); qsProj.set('teamId', teamId); }

  const monthStart = new Date();
  monthStart.setUTCDate(1); monthStart.setUTCHours(0, 0, 0, 0);
  const baseUsage = { from: monthStart.toISOString(), to: new Date().toISOString() };
  if (teamId) baseUsage.teamId = teamId;
  const qsReqUsage = new URLSearchParams({ ...baseUsage, type: 'requests' });
  const qsBuildUsage = new URLSearchParams({ ...baseUsage, type: 'builds' });

  const [depRes, projRes, reqUsageRes, buildUsageRes] = await Promise.allSettled([
    fetch(`https://api.vercel.com/v6/deployments?${qsDep}`, { headers, signal: AbortSignal.timeout(4500) }),
    fetch(`https://api.vercel.com/v9/projects/${encodeURIComponent(project)}${qsProj.toString() ? `?${qsProj}` : ''}`, { headers, signal: AbortSignal.timeout(4500) }),
    fetch(`https://api.vercel.com/v2/usage?${qsReqUsage}`, { headers, signal: AbortSignal.timeout(4500) }),
    fetch(`https://api.vercel.com/v2/usage?${qsBuildUsage}`, { headers, signal: AbortSignal.timeout(4500) }),
  ]);

  let deployments = [];
  let depErr = null;
  if (depRes.status === 'fulfilled' && depRes.value.ok) {
    const body = await depRes.value.json();
    deployments = (body.deployments || []).map((d) => ({
      id: d.uid,
      url: d.url ? `https://${d.url}` : '',
      target: d.target || 'preview',
      state: d.readyState || d.state || 'UNKNOWN',
      branch: d.meta?.githubCommitRef || '',
      sha: String(d.meta?.githubCommitSha || '').slice(0, 7),
      message: (d.meta?.githubCommitMessage || '').split('\n')[0].slice(0, 80),
      createdAt: d.created || d.createdAt || null,
      readyAt: d.ready || null,
      buildMs: (d.buildingAt && d.ready) ? Math.max(0, d.ready - d.buildingAt) : null,
    }));
  } else {
    depErr = depRes.status === 'fulfilled' ? `HTTP ${depRes.value.status}` : String(depRes.reason?.message || 'failed');
  }

  let projectInfo = null;
  if (projRes.status === 'fulfilled' && projRes.value.ok) {
    const p = await projRes.value.json();
    const envKeys = Array.isArray(p.env) ? [...new Set(p.env.map((e) => String(e?.key || '')).filter(Boolean))].sort() : [];
    projectInfo = {
      name: p.name,
      nodeVersion: p.nodeVersion || '',
      envCount: Array.isArray(p.env) ? p.env.length : null,
      envKeys,
      updatedAt: p.updatedAt || null,
    };
  }

  let usage = null;
  let usageError = null;
  const totals = { requests: 0, bandwidthBytes: 0, buildSeconds: 0, fnInvocations: 0, buildsCompleted: 0, buildsFailed: 0 };
  let gotUsage = false;
  if (reqUsageRes.status === 'fulfilled' && reqUsageRes.value.ok) {
    const u = await reqUsageRes.value.json();
    const data = Array.isArray(u.data) ? u.data : [];
    for (const row of data) {
      totals.requests += Number(row.request_hit_count || 0) + Number(row.request_miss_count || 0);
      totals.bandwidthBytes += Number(row.bandwidth_outgoing_bytes || 0) + Number(row.bandwidth_incoming_bytes || 0);
      totals.fnInvocations += Number(row.function_invocation_successful_count || 0)
        + Number(row.function_invocation_error_count || 0)
        + Number(row.function_invocation_timeout_count || 0)
        + Number(row.function_invocation_throttle_count || 0);
    }
    gotUsage = true;
  } else {
    usageError = reqUsageRes.status === 'fulfilled' ? `Requests HTTP ${reqUsageRes.value.status}` : 'Unavailable';
  }
  if (buildUsageRes.status === 'fulfilled' && buildUsageRes.value.ok) {
    const b = await buildUsageRes.value.json();
    const data = Array.isArray(b.data) ? b.data : [];
    for (const row of data) {
      totals.buildSeconds += Number(row.build_build_seconds || 0);
      totals.buildsCompleted += Number(row.build_completed_count || 0);
      totals.buildsFailed += Number(row.build_failed_count || 0);
    }
    gotUsage = true;
  } else if (!usageError) {
    usageError = buildUsageRes.status === 'fulfilled' ? `Builds HTTP ${buildUsageRes.value.status}` : 'Unavailable';
  }
  if (gotUsage) usage = totals;

  return {
    configured: true,
    ok: !depErr,
    error: depErr,
    plan: 'hobby',
    quotas,
    project: projectInfo,
    deployments,
    usage,
    usageError,
  };
}

function summarizeUsers(registry) {
  const usersMap = (registry && registry.users) || {};
  const entries = Object.entries(usersMap);
  const now = Date.now();
  const dayAgo = now - 24 * 3600 * 1000;
  const weekAgo = now - 7 * 24 * 3600 * 1000;
  let approved = 0, pending = 0, blocked = 0, admins = 0, devAccess = 0, active24h = 0, active7d = 0;
  const pageCounts = {};
  for (const p of KNOWN_PAGES) pageCounts[p] = 0;
  const recentLogins = [];

  for (const [email, u] of entries) {
    if (u.status === 'approved') approved++;
    else if (u.status === 'blocked') blocked++;
    else pending++;
    if (u.role === 'admin') admins++;
    if (u.devAccess) devAccess++;
    if (u.status === 'approved') {
      const granted = u.allPages ? KNOWN_PAGES : (Array.isArray(u.pages) ? u.pages : []);
      for (const p of granted) {
        if (p in pageCounts) pageCounts[p] += 1;
      }
    }
    const ts = u.lastLogin ? Date.parse(u.lastLogin) : NaN;
    if (Number.isFinite(ts)) {
      if (ts >= dayAgo) active24h++;
      if (ts >= weekAgo) active7d++;
      recentLogins.push({ email, name: u.name || email.split('@')[0], status: u.status || 'pending', role: u.role || 'user', lastLogin: u.lastLogin, ts });
    }
  }
  recentLogins.sort((a, b) => b.ts - a.ts);
  const pageDistribution = Object.entries(pageCounts)
    .map(([page, count]) => ({ page: page.replace(/\.html$/i, ''), count }))
    .sort((a, b) => b.count - a.count);

  return {
    total: entries.length,
    approved,
    pending,
    blocked,
    promotedAdmins: admins,
    primaryAdmins: ADMIN_EMAILS.length,
    devAccess,
    active24h,
    active7d,
    openAccess: Boolean(registry?.settings?.openAccess?.enabled),
    pageDistribution,
    recentLogins: recentLogins.slice(0, 8),
  };
}

function getRuntimeMetrics() {
  const m = globalThis.__d1Metrics;
  let mem = null;
  try {
    if (typeof process !== 'undefined' && typeof process.memoryUsage === 'function') {
      const u = process.memoryUsage();
      mem = { rssMb: +(u.rss / 1048576).toFixed(1), heapUsedMb: +(u.heapUsed / 1048576).toFixed(1), heapTotalMb: +(u.heapTotal / 1048576).toFixed(1) };
    }
  } catch { /* edge runtime has no memoryUsage */ }
  if (!m) return { available: false, mem };
  const topRoutes = [...m.routes.entries()]
    .map(([route, v]) => ({ route, hits: v.hits, errors: v.errors, avgMs: v.hits ? Math.round(v.totalMs / v.hits) : 0 }))
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 10);
  return {
    available: true,
    uptimeSec: Math.floor((Date.now() - m.startedAt) / 1000),
    requests: m.requests,
    byStatus: m.byStatus,
    topRoutes,
    mem,
  };
}

export default async function handler(req) {
  const fnStart = Date.now();
  if (req.method !== 'GET') return json({ error: 'GET required' }, 405);
  const auth = await requireAdmin(req);
  if (!auth) return json({ error: 'Admin access required' }, 403);

  const url = new URL(req.url);
  // One-click full D1 configuration backup JSON (zero secrets — ACL, AI memory, think verbs, freight meta, audit log)
  if (url.searchParams.get('backup') === '1') {
    const safeJson = async (key) => {
      try {
        const r = await blobGet(key, { fresh: true });
        return r ? JSON.parse(await new Response(r.body).text()) : null;
      } catch { return null; }
    };
    const [aclRegistry, aiMemory, thinkVerbs, freightIndex, auditLog] = await Promise.all([
      safeJson('acl/registry.json'),
      safeJson('ai-chat/_memory.json'),
      safeJson('ai-chat/_think_verbs.json'),
      safeJson('freight/index.json'),
      readAudit(150),
    ]);
    return new Response(JSON.stringify({
      exportedAt: new Date().toISOString(),
      host: url.host,
      aclRegistry, aiMemory, thinkVerbs, freightIndex, auditLog,
    }, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename="dashboard-one-d1-backup-${new Date().toISOString().slice(0, 10)}.json"`,
      },
    });
  }
  const force = url.searchParams.get('force') === '1';
  const now = Date.now();
  if (cache) {
    const age = now - cache.at;
    if ((!force && age < CACHE_TTL_MS) || (force && age < FORCE_COOLDOWN_MS)) {
      return json({
        ...cache.payload,
        cached: true,
        cacheAgeMs: age,
        selfMs: Date.now() - fnStart,
        runtimeMetrics: getRuntimeMetrics(),
      });
    }
  }

  const cfCfg = cfBlobConfig();
  const relayUrl = (process.env.AUTOMATION_RELAY_URL || '').replace(/\/+$/, '');
  const targets = [
    { id: 'aws-prod', label: 'AWS Amplify · Prod', platform: 'AWS Amplify', env: 'main', url: 'https://pmppc.amplify.app/', expectAuth: false },
    { id: 'aws-dev', label: 'AWS Amplify · Dev', platform: 'AWS Amplify', env: 'dev', url: 'https://pmppc-dev.amplify.app/', expectAuth: false },
    { id: 'vercel-prod', label: 'Vercel · Prod', platform: 'Vercel', env: 'main', url: 'https://pmppc.vercel.app/', expectAuth: false },
    { id: 'vercel-dev', label: 'Vercel · Dev', platform: 'Vercel', env: 'dev', url: 'https://pmppc-dev.vercel.app/', expectAuth: false },
  ];
  if (cfCfg?.url) targets.push({ id: 'cf-blob', label: 'Cloudflare Blob Store', platform: 'Cloudflare', env: 'D1 + KV', url: `${cfCfg.url}/`, expectAuth: true });
  if (relayUrl) targets.push({ id: 'cf-relay', label: 'Cloudflare Relay', platform: 'Cloudflare', env: 'Worker', url: `${relayUrl}/`, expectAuth: true });

async function fetchAiUsage() {
  try {
    const [res, memRes] = await Promise.all([
      blobGet('ai-chat/_usage.json', { fresh: true }),
      blobGet('ai-chat/_memory.json', { fresh: true }).catch(() => null),
    ]);
    let lessons = [];
    if (memRes) {
      try { const m = JSON.parse(await new Response(memRes.body).text()); lessons = Array.isArray(m?.lessons) ? m.lessons : []; } catch {}
    }
    if (!res) {
      return { configured: Boolean((process.env.NVIDIA_API_KEY || '').trim()), hasData: false, totals: {}, users: [], sessions: [], models: [], daily: [], recent: [], lessons };
    }
    const db = JSON.parse(await new Response(res.body).text());
    const t = db.totals || {};
    const users = Object.entries(db.users || {}).map(([email, u]) => ({
      email,
      requests: u.requests || 0,
      errors: u.errors || 0,
      promptTokens: u.promptTokens || 0,
      completionTokens: u.completionTokens || 0,
      totalTokens: u.totalTokens || 0,
      visionCount: u.visionCount || 0,
      fileCount: u.fileCount || 0,
      dashboardReads: u.dashboardReads || 0,
      fallbacks: u.fallbacks || 0,
      avgLatencyMs: u.requests ? Math.round((u.totalLatencyMs || 0) / u.requests) : 0,
      sessions: Array.isArray(u.sessionIds) ? u.sessionIds.length : 0,
      topModel: Object.entries(u.models || {}).sort((a, b) => b[1] - a[1])[0]?.[0] || '—',
      models: u.models || {},
      sources: u.sources || {},
      lastActive: u.lastActive || 0,
    })).sort((a, b) => b.totalTokens - a.totalTokens || b.requests - a.requests);

    const sessions = Object.values(db.sessions || {}).map((s) => ({
      sessionId: s.sessionId,
      email: s.email,
      title: s.title || 'Chat',
      turns: s.turns || 0,
      errors: s.errors || 0,
      totalTokens: s.totalTokens || 0,
      avgLatencyMs: s.turns ? Math.round((s.totalLatencyMs || 0) / s.turns) : 0,
      visionTurns: s.visionTurns || 0,
      dashboardReads: s.dashboardReads || 0,
      models: s.models || {},
      sources: Array.isArray(s.sources) ? s.sources : [],
      startedAt: s.startedAt || 0,
      lastActive: s.lastActive || 0,
      lastStatus: s.lastStatus || 'OK',
    })).sort((a, b) => b.lastActive - a.lastActive);

    const models = Object.entries(db.models || {}).map(([id, m]) => ({
      id,
      label: m.label || id,
      requests: m.requests || 0,
      errors: m.errors || 0,
      totalTokens: m.totalTokens || 0,
      avgLatencyMs: m.requests ? Math.round((m.totalLatencyMs || 0) / m.requests) : 0,
      fallbacks: m.fallbacks || 0,
      lastUsed: m.lastUsed || 0,
    })).sort((a, b) => b.requests - a.requests);

    const daily = Object.entries(db.daily || {}).sort((a, b) => a[0].localeCompare(b[0])).map(([day, d]) => ({
      day,
      requests: d.requests || 0,
      errors: d.errors || 0,
      tokens: d.tokens || 0,
      uniqueUsers: Array.isArray(d.users) ? d.users.length : 0,
    }));

    return {
      configured: Boolean((process.env.NVIDIA_API_KEY || '').trim()),
      hasData: (t.requests || 0) > 0,
      totals: {
        requests: t.requests || 0,
        errors: t.errors || 0,
        promptTokens: t.promptTokens || 0,
        completionTokens: t.completionTokens || 0,
        totalTokens: t.totalTokens || 0,
        visionRequests: t.visionRequests || 0,
        fileAttachments: t.fileAttachments || 0,
        dashboardReads: t.dashboardReads || 0,
        fallbacks: t.fallbacks || 0,
        avgLatencyMs: t.requests ? Math.round((t.totalLatencyMs || 0) / t.requests) : 0,
        uniqueUsers: users.length,
        totalSessions: sessions.length,
        updatedAt: t.updatedAt || null,
      },
      users,
      sessions,
      models,
      daily,
      recent: Array.isArray(db.recent) ? db.recent.slice(0, 80) : [],
      lessons,
    };
  } catch (e) {
    return { configured: Boolean((process.env.NVIDIA_API_KEY || '').trim()), hasData: false, error: String(e?.message || 'Read failed'), totals: {}, users: [], sessions: [], models: [], daily: [], recent: [], lessons: [] };
  }
}

  const [endpoints, storage, cfAnalytics, vercel, aiUsage] = await Promise.all([
    Promise.all(targets.map(probeEndpoint)),
    fetchCloudflareStorage(),
    fetchCloudflareAnalytics(),
    fetchVercelData(),
    fetchAiUsage(),
  ]);

  const isAmplify = Boolean(process.env.AMPLIFY_APP_NAME || process.env.AMPLIFY_DEPLOYMENT_ID);
  const rtMetrics = getRuntimeMetrics();
  // Zero-extra-read AI Memory & Storage breakdown derived from existing D1 listing + aiUsage summary
  const d1Items = (storage && storage.ok && storage.d1 && Array.isArray(storage.d1.items)) ? storage.d1.items : [];
  const d1TotalBytes = Number(storage?.d1?.bytes) || 0;
  const aiItems = d1Items.filter((r) => String(r.key || '').startsWith('ai-chat/'));
  const bucketOf = (k) => {
    if (k === 'ai-chat/_memory.json') return 'memory';
    if (k === 'ai-chat/_schema_catalog.json') return 'schema';
    if (k.startsWith('ai-chat/_sheet_cache')) return 'sheetCache';
    if (k === 'ai-chat/_usage.json') return 'usageLog';
    return 'threads';
  };
  const buckets = {
    memory: { label: 'Learned Memory (user rules)', bytes: 0, keys: 0 },
    schema: { label: 'Schema & KPI Catalog', bytes: 0, keys: 0 },
    sheetCache: { label: 'Sheet Digest Cache', bytes: 0, keys: 0 },
    usageLog: { label: 'AI Usage Telemetry Log', bytes: 0, keys: 0 },
    threads: { label: 'Compressed Chat History', bytes: 0, keys: 0 },
  };
  let aiTotalBytes = 0;
  for (const it of aiItems) {
    const b = bucketOf(String(it.key || ''));
    buckets[b].bytes += Number(it.size) || 0;
    buckets[b].keys += 1;
    aiTotalBytes += Number(it.size) || 0;
  }
  const aiStorage = {
    totalBytes: aiTotalBytes,
    totalKeys: aiItems.length,
    d1TotalBytes,
    d1FreeLimitBytes: Number(storage?.d1?.freeLimitBytes) || (5 * 1024 * 1024 * 1024),
    shareOfD1Pct: d1TotalBytes > 0 ? +((aiTotalBytes / d1TotalBytes) * 100).toFixed(1) : 0,
    lessonsCount: Array.isArray(aiUsage?.lessons) ? aiUsage.lessons.length : 0,
    sessionsCount: Array.isArray(aiUsage?.sessions) ? aiUsage.sessions.length : 0,
    usersCount: Array.isArray(aiUsage?.users) ? aiUsage.users.length : 0,
    requestsLogged: Number(aiUsage?.totals?.requests) || 0,
    buckets: Object.entries(buckets).map(([id, v]) => ({ id, ...v })),
    items: aiItems.slice().sort((a, b) => (b.size || 0) - (a.size || 0)),
    runtimeMem: rtMetrics?.mem || null,
  };
  const payload = {
    generatedAt: new Date().toISOString(),
    cached: false,
    cacheAgeMs: 0,
    selfMs: Date.now() - fnStart,
    runtime: {
      host: isAmplify ? 'AWS Amplify Gen 3' : process.env.VERCEL ? 'Vercel' : 'Local / Node',
      region: isAmplify ? 'ap-south-1' : (process.env.VERCEL_REGION || 'edge'),
      appName: process.env.AMPLIFY_APP_NAME || 'dashboard-one',
      env: process.env.AMPLIFY_ENVIRONMENT_NAME || process.env.VERCEL_ENV || 'production',
      deploymentId: process.env.AMPLIFY_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) || '',
      zeroCostMode: true,
    },
    runtimeMetrics: rtMetrics,
    users: summarizeUsers(auth.registry),
    endpoints,
    aiUsage,
    aiStorage,
    cloudflare: {
      storage,
      analytics: cfAnalytics,
      quotas: { workerReqDay: 100000, d1ReadDay: 5000000, d1WriteDay: 100000, kvReadDay: 100000, kvWriteDay: 1000 },
    },
    vercel,
    amplify: {
      region: 'ap-south-1',
      plan: 'Basic (free tier)',
      quotas: { buildMinMonth: 1000, servedGbMonth: 15, storedGbMonth: 5 },
      apps: [
        { name: 'pmppc', branch: 'main', url: 'https://pmppc.amplify.app', consoleUrl: 'https://ap-south-1.console.aws.amazon.com/amplifygen3/apps/pmppc' },
        { name: 'pmppc-dev', branch: 'dev', url: 'https://pmppc-dev.amplify.app', consoleUrl: 'https://ap-south-1.console.aws.amazon.com/amplifygen3/apps/pmppc-dev' },
      ],
      billingUrl: 'https://settings.aws.amazon.com/billing',
      cloudwatchEnabled: false,
    },
    // Boolean-only env readiness flags (never exposes secret values).
    configChecks: [
      { key: 'BLOB_STORE_URL', set: Boolean(process.env.BLOB_STORE_URL), group: 'Storage', required: true },
      { key: 'BLOB_STORE_TOKEN', set: Boolean(process.env.BLOB_STORE_TOKEN), group: 'Storage', required: true },
      { key: 'GOOGLE_CLIENT_ID', set: Boolean(process.env.GOOGLE_CLIENT_ID), group: 'Auth', required: true },
      { key: 'GOOGLE_CLIENT_SECRET', set: Boolean(process.env.GOOGLE_CLIENT_SECRET), group: 'Auth', required: true },
      { key: 'SESSION_SECRET', set: Boolean(process.env.SESSION_SECRET), group: 'Auth', required: true },
      { key: 'ALLOWED_DOMAIN', set: Boolean(process.env.ALLOWED_DOMAIN), group: 'Auth', required: true },
      { key: 'ADMIN_EMAILS', set: Boolean(process.env.ADMIN_EMAILS), group: 'Auth', required: true },
      { key: 'AUTOMATION_RELAY_URL', set: Boolean(process.env.AUTOMATION_RELAY_URL), group: 'Relay', required: true },
      { key: 'AUTOMATION_RELAY_SECRET', set: Boolean(process.env.AUTOMATION_RELAY_SECRET), group: 'Relay', required: true },
      { key: 'SHEETS_SA_CLIENT_EMAIL', set: Boolean(process.env.SHEETS_SA_CLIENT_EMAIL), group: 'Sheets', required: false },
      { key: 'SHEETS_SA_PRIVATE_KEY', set: Boolean(process.env.SHEETS_SA_PRIVATE_KEY), group: 'Sheets', required: false },
      { key: 'GEOAPIFY_API_KEY', set: Boolean(process.env.GEOAPIFY_API_KEY), group: 'Maps', required: false },
      { key: 'GOOGLE_SA_CLIENT_EMAIL', set: Boolean(process.env.GOOGLE_SA_CLIENT_EMAIL), group: 'Email/Dir', required: false },
      { key: 'NVIDIA_API_KEY', set: Boolean(process.env.NVIDIA_API_KEY), group: 'AI Chat', required: false },
      { key: 'GEMINI_API_KEY', set: Boolean(process.env.GEMINI_API_KEY), group: 'AI Chat', required: false },
      { key: 'GROQ_API_KEY', set: Boolean(process.env.GROQ_API_KEY), group: 'AI Chat', required: false },
      { key: 'OPENROUTER_API_KEY', set: Boolean(process.env.OPENROUTER_API_KEY), group: 'AI Chat', required: false },
      { key: 'CF_AI_TOKEN', set: Boolean(process.env.CF_AI_TOKEN), group: 'AI Chat', required: false },
      { key: 'CF_ACCOUNT_ID', set: Boolean(process.env.CF_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID), group: 'AI Chat', required: false },
      { key: 'CF_API_TOKEN', set: Boolean(process.env.CF_API_TOKEN), group: 'Stats (opt)', required: false },
      { key: 'VERCEL_API_TOKEN', set: Boolean(process.env.VERCEL_API_TOKEN), group: 'Stats (opt)', required: false },
    ],
    envDrift: (() => {
      const vercelKeys = Array.isArray(vercel?.project?.envKeys) ? vercel.project.envKeys : [];
      const legacyRe = /^OMNIROUTE_/i;
      const missingOnHost = vercelKeys.filter((k) => !legacyRe.test(k) && k !== 'CRON_SECRET' && k !== 'VERCEL_ENV' && !process.env[k]);
      const legacyOnVercel = vercelKeys.filter((k) => legacyRe.test(k));
      return { vercelKeysChecked: vercelKeys.length, missingOnHost, legacyOnVercel };
    })(),
    auditLog: await readAudit(60),
    links: {
      cloudflare: 'https://dash.cloudflare.com/',
      vercel: 'https://vercel.com/jindal-steel-plate-mill-ppc/dashboard-one',
      vercelUsage: 'https://vercel.com/jindal-steel-plate-mill-ppc/~/usage',
      amplifyProd: 'https://ap-south-1.console.aws.amazon.com/amplifygen3/apps/pmppc',
      amplifyDev: 'https://ap-south-1.console.aws.amazon.com/amplifygen3/apps/pmppc-dev',
      googleOAuth: 'https://console.cloud.google.com/auth/clients/22325911821-c1s5qg85afin5hdikm9mlon77ac0ggtq.apps.googleusercontent.com?project=sonic-harbor-448010-j8',
    },
  };

  cache = { at: Date.now(), payload };
  return json(payload);
}
