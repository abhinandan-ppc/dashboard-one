import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import middleware, { config as middlewareConfig } from './middleware.js';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const API_DIR = path.join(ROOT_DIR, 'api');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

// Zero-cost in-memory runtime metrics (no DB writes, no CloudWatch calls).
const metrics = (globalThis.__d1Metrics = {
  startedAt: Date.now(),
  requests: 0,
  byStatus: { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 },
  routes: new Map(), // route -> { hits, errors, totalMs }
});
function recordMetric(pathname, status, ms) {
  metrics.requests += 1;
  const bucket = status >= 500 ? '5xx' : status >= 400 ? '4xx' : status >= 300 ? '3xx' : '2xx';
  metrics.byStatus[bucket] = (metrics.byStatus[bucket] || 0) + 1;
  const key = pathname.startsWith('/public/') ? '/public/*' : pathname.length > 60 ? pathname.slice(0, 60) : pathname;
  let r = metrics.routes.get(key);
  if (!r) {
    if (metrics.routes.size > 200) return; // bound memory strictly
    r = { hits: 0, errors: 0, totalMs: 0 };
    metrics.routes.set(key, r);
  }
  r.hits += 1;
  if (status >= 400) r.errors += 1;
  r.totalMs += ms;
}

// Folders and files that must never be served as static assets.
const BLOCKED_PREFIXES = [
  'api/',
  'database/',
  'docs/',
  'local-gateway/',
  'node_modules/',
  'scripts/',
  'sheets-schema/',
  'test/',
  'tests/',
  'tools/',
  'automation-relay/',
  'blob-worker/',
  'db_upload/',
];

const BLOCKED_FILES = new Set([
  'aws-server.mjs',
  'amplify.jsonc',
  'package.json',
  'package-lock.json',
  'vercel.json',
  'middleware.js',
  'local-auth.mjs',
  'parse-env.cjs',
  'service-account.json',
  'skills-lock.json',
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.pdf': 'application/pdf',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.wasm': 'application/wasm',
};

// Build middleware matcher regexes matching Vercel's matcher syntax.
const MATCHER_PATTERNS = (middlewareConfig?.matcher || []).map((pattern) => {
  if (typeof pattern === 'string') return new RegExp(`^${pattern}$`);
  return new RegExp(`^${pattern.source}$`);
});

function shouldRunMiddleware(pathname) {
  if (!MATCHER_PATTERNS.length) return false;
  return MATCHER_PATTERNS.some((re) => re.test(pathname));
}

function getRequestUrl(req) {
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim();
  return new URL(req.url || '/', `${proto}://${host}`);
}

function nodeHeadersToWeb(nodeHeaders) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(nodeHeaders || {})) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const v of value) headers.append(key, v);
    } else {
      headers.set(key, String(value));
    }
  }
  return headers;
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function applyGlobalHeaders(res, pathname) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (pathname.startsWith('/public/assets/')) {
    res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=2592000');
  } else if (/^\/public\/(css|js)\//.test(pathname)) {
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
  } else if (pathname === '/api/zstk-proxy') {
    res.setHeader('X-Middleware-Updated', '2026-12-10');
  }
}

async function sendWebResponse(res, webRes, pathname) {
  applyGlobalHeaders(res, pathname);
  res.statusCode = webRes.status;

  // Preserve multiple Set-Cookie headers cleanly.
  const setCookies = typeof webRes.headers.getSetCookie === 'function'
    ? webRes.headers.getSetCookie()
    : [];
  webRes.headers.forEach((value, key) => {
    if (key.toLowerCase() === 'set-cookie') return;
    res.setHeader(key, value);
  });
  if (setCookies.length) {
    res.setHeader('Set-Cookie', setCookies);
  }

  if (!webRes.body) {
    res.end();
    return;
  }
  const arrayBuffer = await webRes.arrayBuffer();
  res.end(Buffer.from(arrayBuffer));
}

function createNodeResShim(res, pathname) {
  applyGlobalHeaders(res, pathname);
  const shim = {
    statusCode: 200,
    setHeader(name, value) {
      res.setHeader(name, value);
      return shim;
    },
    getHeader(name) {
      return res.getHeader(name);
    },
    status(code) {
      res.statusCode = code;
      shim.statusCode = code;
      return shim;
    },
    json(data) {
      if (!res.headersSent) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
      }
      res.end(JSON.stringify(data));
      return shim;
    },
    send(data) {
      if (typeof data === 'object' && data !== null && !Buffer.isBuffer(data)) {
        return shim.json(data);
      }
      res.end(data);
      return shim;
    },
    end(data) {
      res.end(data);
      return shim;
    },
  };
  return shim;
}

const moduleCache = new Map();
async function loadApiModule(filePath) {
  if (moduleCache.has(filePath)) return moduleCache.get(filePath);
  const mod = await import(pathToFileURL(filePath).href);
  moduleCache.set(filePath, mod);
  return mod;
}

async function resolveApiFile(pathname) {
  const rel = pathname.replace(/^\/api\//, '');
  if (!rel || rel.includes('..') || rel.includes('\\')) return null;
  const parts = rel.split('/').filter(Boolean);
  if (parts.some((p) => p.startsWith('_') || p.startsWith('.'))) return null;

  const candidate = path.resolve(API_DIR, ...parts);
  if (!candidate.startsWith(API_DIR + path.sep)) return null;

  for (const file of [candidate, `${candidate}.js`, path.join(candidate, 'index.js')]) {
    try {
      const stat = await fs.stat(file);
      if (stat.isFile() && file.endsWith('.js')) return file;
    } catch {
      // try next candidate
    }
  }
  return null;
}

async function handleApi(req, res, url) {
  const apiFile = await resolveApiFile(url.pathname);
  if (!apiFile) {
    applyGlobalHeaders(res, url.pathname);
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Not found' }));
    return;
  }

  const mod = await loadApiModule(apiFile);
  const handler = mod?.default;
  if (typeof handler !== 'function') {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Invalid API handler' }));
    return;
  }

  const method = (req.method || 'GET').toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const rawBody = hasBody ? await readRawBody(req) : undefined;

  // Run Web Standard Edge handlers with Request -> Response.
  if (mod?.config?.runtime === 'edge') {
    const webReq = new Request(url.toString(), {
      method,
      headers: nodeHeadersToWeb(req.headers),
      body: hasBody && rawBody.length ? rawBody : undefined,
    });
    const webRes = await handler(webReq);
    if (webRes instanceof Response) {
      await sendWebResponse(res, webRes, url.pathname);
      return;
    }
    res.statusCode = 500;
    res.end('Handler did not return a Response');
    return;
  }

  // Run Node-style (req, res) handlers (e.g. api/automation.js, api/plate-tracker/ticket.js).
  let parsedBody = rawBody?.length ? rawBody.toString('utf-8') : undefined;
  if (parsedBody && String(req.headers['content-type'] || '').includes('application/json')) {
    try {
      parsedBody = JSON.parse(parsedBody);
    } catch {
      // keep raw string
    }
  }
  const reqShim = {
    method,
    url: req.url,
    headers: req.headers,
    query: Object.fromEntries(url.searchParams.entries()),
    body: parsedBody,
  };
  const resShim = createNodeResShim(res, url.pathname);
  await handler(reqShim, resShim);
}

function isBlockedStaticPath(relPath) {
  const normalized = relPath.replace(/^\/+/, '');
  if (!normalized) return false;
  if (normalized.split('/').some((seg) => seg.startsWith('.'))) return true;
  if (BLOCKED_FILES.has(normalized)) return true;
  if (BLOCKED_PREFIXES.some((prefix) => normalized.startsWith(prefix))) return true;
  return false;
}

async function resolveStaticFile(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }

  const rel = decoded.replace(/^\/+/, '');
  if (isBlockedStaticPath(rel)) return null;

  const candidates = rel === ''
    ? ['index.html']
    : path.extname(rel)
      ? [rel]
      : [rel, `${rel}.html`, path.join(rel, 'index.html')];

  for (const c of candidates) {
    const abs = path.resolve(ROOT_DIR, c);
    if (!abs.startsWith(ROOT_DIR + path.sep) && abs !== ROOT_DIR) continue;
    try {
      const stat = await fs.stat(abs);
      if (stat.isFile()) return abs;
    } catch {
      // try next candidate
    }
  }
  return null;
}

async function serveStatic(req, res, url) {
  // Match vercel.json trailingSlash: false for non-root paths.
  if (url.pathname.length > 1 && url.pathname.endsWith('/')) {
    const clean = url.pathname.replace(/\/+$/, '') + url.search;
    res.statusCode = 308;
    res.setHeader('Location', clean);
    res.end();
    return;
  }

  const filePath = await resolveStaticFile(url.pathname);
  if (!filePath) {
    applyGlobalHeaders(res, url.pathname);
    res.statusCode = 404;
    try {
      const notFoundHtml = await fs.readFile(path.join(ROOT_DIR, '404.html'));
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(notFoundHtml);
    } catch {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Not found');
    }
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const data = await fs.readFile(filePath);
  applyGlobalHeaders(res, url.pathname);
  res.statusCode = 200;
  res.setHeader('Content-Type', contentType);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(data);
}

const server = http.createServer(async (req, res) => {
  const reqStart = Date.now();
  let reqPath = '/';
  res.once('finish', () => recordMetric(reqPath, res.statusCode || 200, Date.now() - reqStart));
  try {
    const url = getRequestUrl(req);
    reqPath = url.pathname;

    // Run Vercel-compatible middleware before gated routes.
    if (shouldRunMiddleware(url.pathname)) {
      const webReq = new Request(url.toString(), {
        method: req.method || 'GET',
        headers: nodeHeadersToWeb(req.headers),
      });
      const mwRes = await middleware(webReq);
      if (mwRes instanceof Response) {
        await sendWebResponse(res, mwRes, url.pathname);
        return;
      }
    }

    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
      return;
    }

    await serveStatic(req, res, url);
  } catch (err) {
    console.error('Request error:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'Internal server error' }));
    } else {
      res.end();
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Dashboard One AWS server listening on http://${HOST}:${PORT}`);
});
