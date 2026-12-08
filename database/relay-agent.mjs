import { appendFileSync } from 'node:fs';
import net from 'node:net';
import WebSocket from 'ws';

// The agent writes its own log (timestamped) so concurrent launchers never fight
// over a shell redirect. database/agent.log is gitignored.
const logFile = new URL('./agent.log', import.meta.url);
for (const level of ['log', 'error']) {
  const original = console[level].bind(console);
  console[level] = (...parts) => {
    original(...parts);
    try { appendFileSync(logFile, `${new Date().toISOString()} ${parts.join(' ')}
`); } catch { /* logging is best-effort */ }
  };
}

const relayValue = process.env.AUTOMATION_RELAY_URL;
const agentSecret = process.env.DATABASE_AGENT_SECRET;
const gatewayToken = process.env.PLATE_TRACKER_GATEWAY_TOKEN;
const gateway = new URL(process.env.PLATE_TRACKER_GATEWAY_URL || 'http://127.0.0.1:3200');

if (!relayValue || !agentSecret || !gatewayToken) {
  console.error('AUTOMATION_RELAY_URL, DATABASE_AGENT_SECRET, and PLATE_TRACKER_GATEWAY_TOKEN are required.');
  process.exit(1);
}
if (gateway.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(gateway.hostname)) {
  console.error('PLATE_TRACKER_GATEWAY_URL must point to a loopback HTTP gateway.');
  process.exit(1);
}

const relay = new URL(relayValue);
if (relay.protocol !== 'https:' && relay.protocol !== 'http:') {
  console.error('AUTOMATION_RELAY_URL must use HTTPS.');
  process.exit(1);
}
relay.protocol = relay.protocol === 'https:' ? 'wss:' : 'ws:';
relay.pathname = '/database-connect';
relay.search = '';

// Single instance: the relay keeps only ONE database agent and a newer connection
// replaces the older, so two agents on one PC would knock each other offline.
// Holding a loopback port is the lock; exit code 3 tells the run loop to stop.
const lockPort = Number(process.env.PLATE_TRACKER_AGENT_LOCK_PORT || 3201);
const lock = net.createServer();
lock.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.log('Another relay agent is already running on this PC; exiting.');
    process.exit(3);
  }
  console.error(`Agent lock failed: ${error.message}`);
});
await new Promise((resolve) => lock.listen(lockPort, '127.0.0.1', resolve));

let stopped = false;
let retryDelay = 1000;
let reconnectTimer;
const running = new Set();

function send(socket, value) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value));
}

async function handleQuery(socket, message) {
  if (message.query?.kind !== 'status' && message.query?.kind !== 'orders') {
    send(socket, { type: 'databaseResult', requestId: message.requestId, status: 400, body: { error: 'invalid_query' } });
    return;
  }

  const url = new URL(`/api/plate-tracker/v1/${message.query.kind}`, gateway);
  if (message.query.kind === 'orders') {
    const { limit, q, cursor } = message.query;
    if (limit !== undefined) url.searchParams.set('limit', String(limit));
    if (q) url.searchParams.set('q', String(q));
    if (cursor) url.searchParams.set('cursor', String(cursor));
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${gatewayToken}`, Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    });
    const text = await response.text();
    if (text.length > 300000) {
      send(socket, { type: 'databaseResult', requestId: message.requestId, status: 502, body: { error: 'response_too_large' } });
      return;
    }
    let body;
    try { body = JSON.parse(text); }
    catch { body = { error: 'gateway_invalid_response' }; }
    send(socket, { type: 'databaseResult', requestId: message.requestId, status: response.status, body });
  } catch (error) {
    send(socket, {
      type: 'databaseResult',
      requestId: message.requestId,
      status: 503,
      body: { error: error.name === 'AbortError' ? 'database_query_timeout' : 'database_gateway_unavailable' },
    });
  } finally {
    clearTimeout(timeout);
  }
}

function connect() {
  if (stopped) return;
  const socket = new WebSocket(relay);
  let alive = true;
  // Protocol-level keepalive: idle sockets are dropped silently by proxies, which
  // would leave the relay thinking the host is up (or us thinking we are).
  const heartbeat = setInterval(() => {
    if (!alive) { socket.terminate(); return; }
    alive = false;
    try { socket.ping(); } catch { socket.terminate(); }
  }, 25000);
  socket.on('pong', () => { alive = true; });
  socket.on('open', () => { retryDelay = 1000; console.log('Relay connected; waiting for challenge.'); });
  socket.on('message', (raw) => {
    if (raw.length > 400000) { socket.close(1009, 'Message too large'); return; }
    let message;
    try { message = JSON.parse(raw.toString()); }
    catch { socket.close(1007, 'Invalid JSON'); return; }

    if (message.type === 'databaseChallenge' && typeof message.nonce === 'string') {
      send(socket, { type: 'databaseAuthenticate', nonce: message.nonce, secret: agentSecret });
      return;
    }
    if (message.type === 'databaseReady') {
      console.log('Relay accepted the agent; database host is online.');
      return;
    }
    if (message.type === 'databaseQuery' && typeof message.requestId === 'string') {
      const task = handleQuery(socket, message).finally(() => running.delete(task));
      running.add(task);
    }
  });
  socket.on('close', (code, reason) => {
    clearInterval(heartbeat);
    console.log(`Relay connection closed (${code}${reason?.length ? ` ${reason}` : ''}); retrying in ${retryDelay} ms.`);
    if (String(reason) === 'Database agent replaced') {
      console.log('Another agent took over the relay; exiting to avoid a reconnect fight.');
      process.exit(3);
    }
    if (stopped) return;
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 30000);
  });
  socket.on('unexpected-response', (_request, response) => console.error(`Relay rejected the connection: HTTP ${response.statusCode}.`));
  socket.on('error', (error) => console.error(`Relay connection error: ${error.message}`));
}

function shutdown() {
  stopped = true;
  clearTimeout(reconnectTimer);
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
connect();
console.log('Plate Tracker database relay agent started.');