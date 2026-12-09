import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import pg from 'pg';

const { Pool } = pg;
const host = '127.0.0.1';
const port = Number(process.env.PLATE_TRACKER_DB_PORT || 3200);
const gatewayToken = process.env.PLATE_TRACKER_GATEWAY_TOKEN;
// Local testing only: lets the page on an allowed loopback origin read /api/plate-tracker/local/*
// directly, without the relay or bearer token. Never enable on a shared/on-prem host.
const localPreview = process.env.PLATE_TRACKER_LOCAL_PREVIEW === '1';
const allowedOrigins = new Set(
  (process.env.PLATE_TRACKER_ALLOWED_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
);

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL must point to the local Plate Tracker PostgreSQL database.');
  process.exit(1);
}
if (!gatewayToken) {
  console.error('PLATE_TRACKER_GATEWAY_TOKEN must be configured before starting the database gateway.');
  process.exit(1);
}
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('PLATE_TRACKER_DB_PORT must be a valid TCP port.');
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 8,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 30000,
  statement_timeout: 15000,
});

function sendJson(response, status, value, origin) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, private',
    'X-Content-Type-Options': 'nosniff',
    ...(origin ? {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin',
    } : {}),
  });
  response.end(status === 204 ? undefined : JSON.stringify(value));
}

function hasValidGatewayToken(header) {
  const prefix = 'Bearer ';
  if (!header?.startsWith(prefix)) return false;
  const provided = Buffer.from(header.slice(prefix.length));
  const expected = Buffer.from(gatewayToken);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

const server = createServer(async (request, response) => {
  const origin = request.headers.origin;
  if (origin && !allowedOrigins.has(origin) && !(localPreview && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) {
    sendJson(response, 403, { error: 'origin_not_allowed' });
    return;
  }
  if (request.method === 'OPTIONS') {
    if (!origin) {
      sendJson(response, 204, {});
      return;
    }
    sendJson(response, 204, {}, origin);
    return;
  }
  if (request.method !== 'GET') {
    sendJson(response, 405, { error: 'method_not_allowed' }, origin);
    return;
  }

  const url = new URL(request.url || '/', `http://${host}:${port}`);
  const isLocalRoute = localPreview && url.pathname.startsWith('/api/plate-tracker/local/');
  if (isLocalRoute) {
    if (!origin) { sendJson(response, 403, { error: 'origin_required' }); return; }
    url.pathname = url.pathname.replace('/api/plate-tracker/local/', '/api/plate-tracker/v1/');
  }
  if (url.pathname === '/api/plate-tracker/ticket') {
    const relayValue = process.env.AUTOMATION_RELAY_URL;
    const relaySecret = process.env.AUTOMATION_RELAY_SECRET;
    if (!relayValue || !relaySecret) {
      sendJson(response, 503, { error: 'database_relay_not_configured' }, origin);
      return;
    }

    let relay;
    try { relay = new URL(relayValue); }
    catch {
      sendJson(response, 503, { error: 'database_relay_not_configured' }, origin);
      return;
    }
    if (relay.protocol !== 'https:') {
      sendJson(response, 503, { error: 'database_relay_must_use_https' }, origin);
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const upstream = await fetch(new URL('/control', relay), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${relaySecret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'plate-tracker-ticket', requestedBy: 'local-preview' }),
        cache: 'no-store',
        signal: controller.signal,
      });
      const body = await upstream.json().catch(() => null);
      if (!upstream.ok || typeof body?.ticket !== 'string') {
        sendJson(response, upstream.ok ? 502 : upstream.status, {
          error: upstream.ok ? 'database_relay_invalid_response' : 'database_relay_unavailable',
        }, origin);
        return;
      }
      sendJson(response, 200, { ticket: body.ticket, relay: relay.origin }, origin);
    } catch (error) {
      sendJson(response, error.name === 'AbortError' ? 504 : 502, {
        error: error.name === 'AbortError' ? 'database_relay_timeout' : 'database_relay_unavailable',
      }, origin);
    } finally {
      clearTimeout(timeout);
    }
    return;
  }
  if (url.pathname.startsWith('/api/plate-tracker/v1/') && !isLocalRoute &&
      !hasValidGatewayToken(request.headers.authorization)) {
    sendJson(response, 401, { error: 'unauthorized' }, origin);
    return;
  }
  if (url.pathname === '/health/live') {
    sendJson(response, 200, { status: 'ok' }, origin);
    return;
  }

  try {
    if (url.pathname === '/health/ready') {
      await pool.query('SELECT 1');
      sendJson(response, 200, { status: 'ready' }, origin);
      return;
    }

    if (url.pathname === '/api/plate-tracker/v1/status') {
      const result = await pool.query(`
        SELECT source.source_code, source.label,
               snapshot.snapshot_id, snapshot.status, snapshot.imported_at,
               snapshot.source_row_count, snapshot.accepted_record_count,
               snapshot.rejected_row_count
        FROM tracker_source AS source
        LEFT JOIN active_source_snapshot AS active
          ON active.source_code = source.source_code
        LEFT JOIN source_snapshot AS snapshot
          ON snapshot.snapshot_id = active.snapshot_id
         AND snapshot.source_code = active.source_code
        WHERE source.source_kind = 'production'
        ORDER BY source.source_code
      `);
      sendJson(response, 200, { sources: result.rows }, origin);
      return;
    }

    if (url.pathname === '/api/plate-tracker/v1/orders') {
      const requestedLimit = url.searchParams.get('limit') || '50';
      if (!/^\d+$/.test(requestedLimit)) {
        sendJson(response, 400, { error: 'invalid_limit' }, origin);
        return;
      }
      const limit = Number(requestedLimit);
      if (limit < 1 || limit > 100) {
        sendJson(response, 400, { error: 'limit_out_of_range', max: 100 }, origin);
        return;
      }
      const search = (url.searchParams.get('q') || '').trim();
      if (search.length > 100) {
        sendJson(response, 400, { error: 'search_too_long', maxLength: 100 }, origin);
        return;
      }

      const parameters = [search
        ? `%${search.replace(/[!%_]/g, (character) => `!${character}`)}%`
        : null];
      let cursorClause = '';
      const encodedCursor = url.searchParams.get('cursor');
      if (encodedCursor) {
        let cursor;
        try {
          cursor = JSON.parse(Buffer.from(encodedCursor, 'base64url').toString('utf8'));
        } catch {
          sendJson(response, 400, { error: 'invalid_cursor' }, origin);
          return;
        }
        if (!Array.isArray(cursor) || cursor.length !== 3 ||
            typeof cursor[0] !== 'string' || typeof cursor[1] !== 'string' ||
            typeof cursor[2] !== 'string' || !/^\d+$/.test(cursor[2])) {
          sendJson(response, 400, { error: 'invalid_cursor' }, origin);
          return;
        }
        parameters.push(cursor[0], cursor[1], cursor[2]);
        cursorClause = `AND (line.so_key, line.line_item_key, line.order_line_id) > ($2, $3, $4::bigint)`;
      }
      parameters.push(limit + 1);
      const limitParameter = `$${parameters.length}`;

      // Query-based paging: walk order lines in (so_key, line_item_key) index
      // order and total production records per line through the order_line_id
      // index, stopping after one page. Nothing is aggregated across the table.
      // (so_key, line_item_key) is unique, so it alone defines the page order.
      const result = await pool.query(`
        SELECT line.order_line_id, line.so_display, line.line_item_display,
               line.so_key, line.line_item_key,
               stage.casting_count::integer AS casting_count,
               stage.rolling_count::integer AS rolling_count,
               stage.finishing_count::integer AS finishing_count,
               stage.dispatch_count::integer AS dispatch_count,
               stage.first_production_date, stage.last_production_date,
               stage.slab_ids, stage.batch_ids
        FROM order_line AS line
        CROSS JOIN LATERAL (
          SELECT count(*) AS total,
                 count(*) FILTER (WHERE record.source_code = 'casting') AS casting_count,
                 count(*) FILTER (WHERE record.source_code = 'rolling') AS rolling_count,
                 count(*) FILTER (WHERE record.source_code = 'finishing') AS finishing_count,
                 count(*) FILTER (WHERE record.source_code = 'dispatch') AS dispatch_count,
                 min(record.event_date)::text AS first_production_date,
                 max(record.event_date)::text AS last_production_date,
                 array_remove(array_agg(DISTINCT record.slab_id_key) FILTER (WHERE record.source_code IN ('casting', 'rolling')), NULL) AS slab_ids,
                 array_remove(array_agg(DISTINCT record.batch_key) FILTER (WHERE record.source_code IN ('finishing', 'dispatch')), NULL) AS batch_ids
          FROM production_record AS record
          JOIN source_row AS source_row
            ON source_row.source_row_id = record.source_row_id
          JOIN tracker_source AS source
            ON source.source_code = record.source_code
           AND source.source_kind = 'production'
          JOIN active_source_snapshot AS active
            ON active.source_code = record.source_code
           AND active.snapshot_id = source_row.snapshot_id
          WHERE record.order_line_id = line.order_line_id
        ) AS stage
        WHERE stage.total > 0
          AND ($1::text IS NULL OR line.so_key ILIKE $1 ESCAPE '!'
           OR line.line_item_key ILIKE $1 ESCAPE '!')
          ${cursorClause}
        ORDER BY line.so_key, line.line_item_key
        LIMIT ${limitParameter}
      `, parameters);

      // The relay agent drops responses over 300 KB, and a few order lines carry
      // thousands of slab/plate ids. Shorten the page (never a single line) until
      // it fits; the cursor then resumes from the last line actually returned.
      const maxPayloadChars = 240000;
      const pageRows = result.rows.slice(0, limit);
      const toRecord = (row) => ({
        orderLineId: row.order_line_id,
        so: row.so_display,
        lineItem: row.line_item_display,
        stages: {
          casting: row.casting_count,
          rolling: row.rolling_count,
          finishing: row.finishing_count,
          dispatch: row.dispatch_count,
        },
        slabIds: row.slab_ids || [],
        batchIds: row.batch_ids || [],
        firstProductionDate: row.first_production_date ? String(row.first_production_date).slice(0, 10) : null,
        lastProductionDate: row.last_production_date ? String(row.last_production_date).slice(0, 10) : null,
      });
      const records = [];
      let payloadChars = 0;
      for (const row of pageRows) {
        const record = toRecord(row);
        const size = JSON.stringify(record).length;
        if (records.length && payloadChars + size > maxPayloadChars) break;
        records.push(record);
        payloadChars += size;
      }
      const hasMore = result.rows.length > records.length;
      const last = pageRows[records.length - 1];
      const nextCursor = hasMore && last
        ? Buffer.from(JSON.stringify([last.so_key, last.line_item_key, String(last.order_line_id)]), 'utf8').toString('base64url')
        : null;
      sendJson(response, 200, { records, hasMore, nextCursor }, origin);
      return;
    }

    sendJson(response, 404, { error: 'not_found' }, origin);
  } catch (error) {
    console.error('Plate Tracker database request failed:', error.message);
    sendJson(response, 503, { error: 'database_unavailable' }, origin);
  }
});

server.listen(port, host, () => {
  console.log(`Plate Tracker database gateway listening on http://${host}:${port}`);
});

async function shutdown() {
  server.close();
  await pool.end();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);