import { readCookie, verifySession } from '../_session.js';
import { resolveAccess, getRegistry, ADMIN_EMAILS } from '../_acl.js';
import { cfBlobConfig } from '../_blob.js';

export const config = { runtime: 'edge' };

// Lightweight in-memory cache keeps repeated clicks/refreshes from hammering
// Cloudflare's free quotas. Bypassed only with ?force=1 after a 5s cooldown.
const CACHE_TTL_MS = 15000;
const FORCE_COOLDOWN_MS = 5000;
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
      signal: AbortSignal.timeout(6000),
    });
    const latencyMs = Date.now() - start;
    const status = res.status;
    // Any 2xx/3xx, or 401 when the endpoint requires Bearer auth, means UP.
    const up = (status >= 200 && status < 400) || (expectAuth && status === 401);
    const server = res.headers.get('server') || '';
    const poweredBy = res.headers.get('x-vercel-id')
      ? 'Vercel Edge'
      : res.headers.get('x-amz-cf-pop')
        ? `CloudFront (${res.headers.get('x-amz-cf-pop')})`
        : res.headers.get('cf-ray')
          ? `Cloudflare (${String(res.headers.get('cf-ray')).split('-').pop()})`
          : server || 'OK';
    return { id, label, platform, env, url, up, status, latencyMs, edge: poweredBy, error: null };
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
      error: e?.name === 'TimeoutError' ? 'Timed out (>6s)' : String(e?.message || 'Unreachable'),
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
      signal: AbortSignal.timeout(6000),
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
        freeLimitBytes: 5 * 1024 * 1024 * 1024, // 5 GB D1 free storage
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
        freeLimitKeys: 1000, // soft indicator for daily write headroom
        freeLimitBytes: 1024 * 1024 * 1024, // 1 GB KV free storage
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
      error: e?.name === 'TimeoutError' ? 'Timed out (>6s)' : String(e?.message || 'Storage read failed'),
    };
  }
}

async function fetchCloudflareAnalytics() {
  const token = process.env.CF_API_TOKEN || '';
  const accountId = process.env.CF_ACCOUNT_ID || '';
  if (!token || !accountId) {
    return { configured: false };
  }
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const until = new Date().toISOString();
  const query = `query($accountTag: string!, $since: Time!, $until: Time!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        workersInvocationsAdaptive(limit: 20, filter: { datetime_geq: $since, datetime_leq: $until }) {
          dimensions { scriptName }
          sum { requests errors subrequests }
        }
        d1AnalyticsAdaptiveGroups(limit: 10, filter: { datetime_geq: $since, datetime_leq: $until }) {
          sum { readQueries writeQueries rowsRead rowsWritten }
        }
        kvOperationsAdaptiveGroups(limit: 10, filter: { datetime_geq: $since, datetime_leq: $until }) {
          sum { requests }
          dimensions { actionType }
        }
      }
    }
  }`;
  try {
    const res = await fetch('https://api.cloudflare.com/client/v4/graphql', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query, variables: { accountTag: accountId, since, until } }),
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return { configured: true, ok: false, error: `HTTP ${res.status}` };
    const body = await res.json();
    if (body.errors?.length) {
      return { configured: true, ok: false, error: body.errors[0].message || 'GraphQL error' };
    }
    const acct = body?.data?.viewer?.accounts?.[0] || {};
    const workers = (acct.workersInvocationsAdaptive || []).map((w) => ({
      name: w.dimensions?.scriptName || 'worker',
      requests: Number(w.sum?.requests) || 0,
      errors: Number(w.sum?.errors) || 0,
      subrequests: Number(w.sum?.subrequests) || 0,
    }));
    const d1Sum = (acct.d1AnalyticsAdaptiveGroups || []).reduce((acc, g) => ({
      readQueries: acc.readQueries + (Number(g.sum?.readQueries) || 0),
      writeQueries: acc.writeQueries + (Number(g.sum?.writeQueries) || 0),
      rowsRead: acc.rowsRead + (Number(g.sum?.rowsRead) || 0),
      rowsWritten: acc.rowsWritten + (Number(g.sum?.rowsWritten) || 0),
    }), { readQueries: 0, writeQueries: 0, rowsRead: 0, rowsWritten: 0 });
    const kvOps = {};
    for (const g of acct.kvOperationsAdaptiveGroups || []) {
      const k = g.dimensions?.actionType || 'other';
      kvOps[k] = (kvOps[k] || 0) + (Number(g.sum?.requests) || 0);
    }
    return { configured: true, ok: true, window: '24h', workers, d1: d1Sum, kv: kvOps };
  } catch (e) {
    return { configured: true, ok: false, error: String(e?.message || 'Analytics query failed') };
  }
}

async function fetchVercelDeployments() {
  const token = process.env.VERCEL_API_TOKEN || '';
  if (!token) return { configured: false, plan: 'hobby' };
  const teamId = process.env.VERCEL_TEAM_ID || '';
  const project = process.env.VERCEL_PROJECT_NAME || 'dashboard-one';
  const qs = new URLSearchParams({ projectId: project, limit: '6' });
  if (teamId) qs.set('teamId', teamId);
  try {
    const res = await fetch(`https://api.vercel.com/v6/deployments?${qs}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return { configured: true, ok: false, plan: 'hobby', error: `HTTP ${res.status}` };
    const body = await res.json();
    const deployments = (body.deployments || []).map((d) => ({
      id: d.uid,
      url: d.url ? `https://${d.url}` : '',
      target: d.target || 'preview',
      state: d.readyState || d.state || 'UNKNOWN',
      branch: d.meta?.githubCommitRef || '',
      message: (d.meta?.githubCommitMessage || '').split('\n')[0].slice(0, 90),
      createdAt: d.created || d.createdAt || null,
    }));
    return { configured: true, ok: true, plan: 'hobby', deployments };
  } catch (e) {
    return { configured: true, ok: false, plan: 'hobby', error: String(e?.message || 'Vercel API failed') };
  }
}

function summarizeUsers(registry) {
  const usersMap = (registry && registry.users) || {};
  const list = Object.values(usersMap);
  const now = Date.now();
  const dayAgo = now - 24 * 3600 * 1000;
  const weekAgo = now - 7 * 24 * 3600 * 1000;
  let approved = 0, pending = 0, blocked = 0, admins = 0, devAccess = 0, active24h = 0, active7d = 0;
  for (const u of list) {
    if (u.status === 'approved') approved++;
    else if (u.status === 'blocked') blocked++;
    else pending++;
    if (u.role === 'admin') admins++;
    if (u.devAccess) devAccess++;
    const ts = u.lastLogin ? Date.parse(u.lastLogin) : NaN;
    if (Number.isFinite(ts)) {
      if (ts >= dayAgo) active24h++;
      if (ts >= weekAgo) active7d++;
    }
  }
  return {
    total: list.length,
    approved,
    pending,
    blocked,
    promotedAdmins: admins,
    primaryAdmins: ADMIN_EMAILS.length,
    devAccess,
    active24h,
    active7d,
    openAccess: Boolean(registry?.settings?.openAccess?.enabled),
  };
}

export default async function handler(req) {
  if (req.method !== 'GET') return json({ error: 'GET required' }, 405);
  const auth = await requireAdmin(req);
  if (!auth) return json({ error: 'Admin access required' }, 403);

  const url = new URL(req.url);
  const force = url.searchParams.get('force') === '1';
  const now = Date.now();
  if (cache) {
    const age = now - cache.at;
    if ((!force && age < CACHE_TTL_MS) || (force && age < FORCE_COOLDOWN_MS)) {
      return json({ ...cache.payload, cached: true, cacheAgeMs: age });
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
  if (cfCfg?.url) {
    targets.push({ id: 'cf-blob', label: 'Cloudflare Blob Store', platform: 'Cloudflare', env: 'D1 + KV', url: `${cfCfg.url}/`, expectAuth: true });
  }
  if (relayUrl) {
    targets.push({ id: 'cf-relay', label: 'Cloudflare Relay', platform: 'Cloudflare', env: 'Worker', url: `${relayUrl}/`, expectAuth: true });
  }

  const [endpoints, storage, cfAnalytics, vercel] = await Promise.all([
    Promise.all(targets.map(probeEndpoint)),
    fetchCloudflareStorage(),
    fetchCloudflareAnalytics(),
    fetchVercelDeployments(),
  ]);

  const isAmplify = Boolean(process.env.AMPLIFY_APP_NAME || process.env.AMPLIFY_DEPLOYMENT_ID);
  const runtime = {
    host: isAmplify ? 'AWS Amplify Gen 3' : process.env.VERCEL ? 'Vercel' : 'Local / Node',
    region: isAmplify ? 'ap-south-1' : (process.env.VERCEL_REGION || 'edge'),
    appName: process.env.AMPLIFY_APP_NAME || 'dashboard-one',
    env: process.env.AMPLIFY_ENVIRONMENT_NAME || process.env.VERCEL_ENV || 'production',
    deploymentId: process.env.AMPLIFY_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) || '',
    zeroCostMode: true,
  };

  const payload = {
    generatedAt: new Date().toISOString(),
    cached: false,
    cacheAgeMs: 0,
    runtime,
    users: summarizeUsers(auth.registry),
    endpoints,
    cloudflare: { storage, analytics: cfAnalytics },
    vercel,
    amplify: {
      region: 'ap-south-1',
      plan: 'Basic (free tier)',
      apps: [
        { name: 'pmppc', branch: 'main', url: 'https://pmppc.amplify.app', consoleUrl: 'https://ap-south-1.console.aws.amazon.com/amplifygen3/apps/pmppc' },
        { name: 'pmppc-dev', branch: 'dev', url: 'https://pmppc-dev.amplify.app', consoleUrl: 'https://ap-south-1.console.aws.amazon.com/amplifygen3/apps/pmppc-dev' },
      ],
      billingUrl: 'https://settings.aws.amazon.com/billing',
      cloudwatchEnabled: false,
    },
    links: {
      cloudflare: 'https://dash.cloudflare.com/',
      vercel: 'https://vercel.com/jindal-steel-plate-mill-ppc/dashboard-one',
      amplifyProd: 'https://ap-south-1.console.aws.amazon.com/amplifygen3/apps/pmppc',
      amplifyDev: 'https://ap-south-1.console.aws.amazon.com/amplifygen3/apps/pmppc-dev',
    },
  };

  cache = { at: Date.now(), payload };
  return json(payload);
}
