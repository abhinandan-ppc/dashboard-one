// Import a production workbook (casting or rolling) into the database as a new
// snapshot.
//
//   node --env-file=.env.database database/import-production.mjs <casting|rolling|finishing>
//        [file] [--dry-run] [--replace] [--through <YYYY-MM-DD|today>]
//
// --replace  make the new snapshot active; the previously active snapshot is
//            kept in the database as 'superseded' (nothing is deleted).
// --keep-unallocated  also keep rows with no SO + line item (order_line_id NULL);
//            they remain traceable through their batch / slab id.
// --through  skip records dated after the given day (IST for "today") and
//            report how many were skipped.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import pg from 'pg';
import { readFirstSheetRows } from './xlsx-stream.mjs';
import {
  isSourceAcceptable, normalizeKey, resolveColumns, rowToRecords,
} from '../plate-tracker-core.mjs';

const { Client } = pg;
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const SOURCES = {
  casting: {
    file: 'db_upload/tcm-full.xlsx',
    sheet: '2025',
    detailTable: 'casting_detail',
    detailColumns: ['mid', 'route', 'charging', 'sloc', 'shift', 'sequence_no', 'hold_reason'],
    detail: (r) => [r.mid, r.route, r.charging, r.sloc, r.shift, r.seq, r.holdReason],
  },
  rolling: {
    file: 'db_upload/roll-full.xlsx',
    sheet: 'Reconsile',
    detailTable: 'rolling_detail',
    detailColumns: ['rolling_status', 'yield_pct', 'ut_level', 'edge_condition', 'rake_point'],
    detail: (r) => [r.status, r.yieldPct, r.utLevel, r.edgeCondition, r.rakePoint],
  },
  finishing: {
    file: 'db_upload/fg-full.xlsx',
    sheet: 'FY',
    stream: true, // the sheet is ~450 MB of XML, beyond what SheetJS can parse
    detailTable: 'finishing_detail',
    detailColumns: ['material_document', 'movement_type', 'from_sloc', 'to_sloc', 'ut_status', 'quality_remark'],
    detail: (r) => [r.materialDoc, r.movementType, r.fromSloc, r.toSloc, r.utStatus, r.qualityRemark],
  },
};

const args = process.argv.slice(2);
const flagValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const sourceCode = args[0];
const config = SOURCES[sourceCode];
if (!config) {
  console.error(`Usage: import-production.mjs <${Object.keys(SOURCES).join('|')}> [file] [--dry-run] [--replace] [--through <date|today>] [--keep-unallocated]`);
  process.exit(2);
}
const throughArg = flagValue('--through');
const positional = args.slice(1).filter((arg, i, all) => !arg.startsWith('--') && all[i - 1] !== '--through');
const workbookPath = path.resolve(root, positional[0] || config.file);
const dryRun = args.includes('--dry-run');
const replace = args.includes('--replace');
const keepUnallocated = args.includes('--keep-unallocated');
const batchSize = 250;
const parserVersion = 'plate-tracker-core-v20261208-1';
const schemaVersion = '001_initial_schema';
const lockKey = 73512026;

function istToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}
const through = throughArg === 'today' ? istToday() : throughArg || null;
if (through && !/^\d{4}-\d{2}-\d{2}$/.test(through)) {
  console.error('--through must be YYYY-MM-DD or "today".');
  process.exit(2);
}

function loadXlsxParser(source) {
  const context = { console, Buffer, process, setTimeout, clearTimeout, Date };
  vm.createContext(context);
  vm.runInContext(source, context, { timeout: 30000 });
  if (!context.XLSX?.read) throw new Error('Could not initialize the bundled SheetJS parser.');
  return context.XLSX;
}

const isBlankRow = (row) => !row.some((v) => v !== null && v !== undefined && v !== '');

function insertStatement(table, columns, rows, returning = '') {
  const values = [];
  const tuples = rows.map((row) => `(${row.map((value) => { values.push(value); return `$${values.length}`; }).join(', ')})`);
  return {
    text: `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${tuples.join(', ')}${returning ? ` RETURNING ${returning}` : ''}`,
    values,
  };
}
async function insertBatches(client, table, columns, rows, returning = '') {
  const returned = [];
  for (let offset = 0; offset < rows.length; offset += batchSize) {
    const statement = insertStatement(table, columns, rows.slice(offset, offset + batchSize), returning);
    returned.push(...(await client.query(statement.text, statement.values)).rows);
  }
  return returned;
}

const workbookBytes = await readFile(workbookPath);
const contentHash = createHash('sha256').update(workbookBytes).update(`|through=${through || ''}|unallocated=${keepUnallocated}`).digest('hex');
let sheetName;
let rows;
if (config.stream) {
  ({ sheetName, rows } = await readFirstSheetRows(workbookPath));
} else {
  const XLSX = loadXlsxParser(await readFile(path.join(root, 'plate-tracker-xlsx.js'), 'utf8'));
  const workbook = XLSX.read(workbookBytes, { type: 'buffer', cellDates: true });
  if (workbook.SheetNames.length !== 1) {
    throw new Error(`Expected a single sheet for ${sourceCode}; found: ${workbook.SheetNames.join(', ') || '(none)'}.`);
  }
  sheetName = workbook.SheetNames[0];
  rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, raw: true, defval: null });
}
if (sheetName !== config.sheet) {
  throw new Error(`Expected the "${config.sheet}" sheet for ${sourceCode}; found: ${sheetName || '(none)'}.`);
}
const headers = (rows[0] || []).map((v) => String(v ?? '').trim());
const resolved = resolveColumns(headers, sourceCode);
if (!isSourceAcceptable(resolved)) {
  throw new Error(`Missing required ${sourceCode} columns: ${resolved.missing.filter((m) => m.required).map((m) => m.header).join(', ')}`);
}
const headerIndex = new Map(headers.map((h, i) => [h, i]));
const mappedColumns = Object.entries(resolved.mapping)
  .map(([field, header]) => ({ field, header, index: headerIndex.get(header) }))
  .filter((c) => c.index !== undefined)
  .sort((a, b) => a.index - b.index);
const mappedHeaders = mappedColumns.map((c) => c.header);

const stats = {
  sourceRows: 0, acceptedRows: 0, acceptedRecords: 0, rejectedRows: 0,
  clubbedRows: 0, invalidDates: 0, skippedAfterCutoff: 0, unallocatedRecords: 0,
};
// Rows whose records are all dated after the cutoff are skipped, not rejected.
function recordsFor(raw) {
  const mapped = {};
  for (const c of mappedColumns) mapped[c.header] = raw[c.index];
  const all = rowToRecords(mapped, sourceCode, resolved.mapping, { allowUnallocated: keepUnallocated });
  if (!through) return { records: all, skipped: 0 };
  const kept = all.filter((r) => !r.date || r.date <= through);
  return { records: kept, skipped: all.length - kept.length };
}
const rowKey = (r) => JSON.stringify([r.so, r.lineItem]);

const lineItems = new Map();
const parsedRows = [];
for (let i = 1; i < rows.length; i += 1) {
  const raw = rows[i];
  if (!Array.isArray(raw) || isBlankRow(raw)) continue;
  stats.sourceRows += 1;
  const { records, skipped } = recordsFor(raw);
  stats.skippedAfterCutoff += skipped;
  if (!records.length) {
    if (skipped) continue;
    stats.rejectedRows += 1;
    parsedRows.push({ sourceRowNumber: i + 1, raw, records });
    continue;
  }
  stats.acceptedRows += 1;
  stats.acceptedRecords += records.length;
  if (records.length > 1) stats.clubbedRows += 1;
  for (const r of records) {
    if (!r.key) stats.unallocatedRecords += 1;
    if (!r.date) stats.invalidDates += 1;
    const key = rowKey(r);
    if (r.key && !lineItems.has(key)) lineItems.set(key, { soKey: r.so, lineItemKey: r.lineItem });
  }
  parsedRows.push({ sourceRowNumber: i + 1, raw, records });
}

const report = {
  source: sourceCode, workbook: path.relative(root, workbookPath), sheet: sheetName,
  through, contentSha256: contentHash, mappedHeaders,
  missingOptionalColumns: resolved.missing.filter((m) => !m.required).map((m) => m.header),
  uniqueOrderLines: lineItems.size, ...stats,
};
if (dryRun) {
  console.log(JSON.stringify({ mode: 'dry-run', ...report }, null, 2));
  process.exit(0);
}
if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is missing. Run npm run db:setup or set it in .env.database.');
}

const client = new Client({ connectionString: process.env.DATABASE_URL });
try {
  await client.connect();
  await client.query('SELECT pg_advisory_lock($1)', [lockKey]);

  const previous = await client.query(`
    SELECT snapshot.snapshot_id, active.snapshot_id AS active_snapshot_id
    FROM source_snapshot AS snapshot
    LEFT JOIN active_source_snapshot AS active ON active.source_code = snapshot.source_code
    WHERE snapshot.source_code = $1 AND snapshot.content_sha256 = $2
      AND snapshot.parser_version = $3 AND snapshot.schema_version = $4
  `, [sourceCode, contentHash, parserVersion, schemaVersion]);
  if (previous.rowCount) {
    if (previous.rows[0].active_snapshot_id === previous.rows[0].snapshot_id) {
      console.log(JSON.stringify({ mode: 'import', result: 'already-active', snapshotId: previous.rows[0].snapshot_id, ...report }, null, 2));
      process.exit(0);
    }
    throw new Error('This workbook was imported before but is not active; refusing to duplicate it.');
  }

  const active = await client.query('SELECT snapshot_id FROM active_source_snapshot WHERE source_code = $1', [sourceCode]);
  if (active.rowCount && !replace) {
    throw new Error(`${sourceCode} snapshot ${active.rows[0].snapshot_id} is already active. Re-run with --replace to supersede it (it is kept, not deleted).`);
  }

  await client.query('BEGIN');
  const run = await client.query(
    "INSERT INTO ingestion_run (status, initiated_by) VALUES ('running', $1) RETURNING run_id",
    [process.env.USERNAME || 'local-import'],
  );
  const snapshot = await client.query(`
    INSERT INTO source_snapshot (
      source_code, run_id, status, source_filename, source_sheet, content_sha256,
      parser_version, schema_version, headers, source_row_count, accepted_record_count, rejected_row_count
    ) VALUES ($1, $2, 'loading', $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11)
    RETURNING snapshot_id
  `, [sourceCode, run.rows[0].run_id, path.basename(workbookPath), sheetName, contentHash,
    parserVersion, schemaVersion, JSON.stringify(mappedHeaders),
    stats.sourceRows, stats.acceptedRecords, stats.rejectedRows]);
  const snapshotId = snapshot.rows[0].snapshot_id;

  const orderIds = new Map();
  const lines = [...lineItems.values()];
  for (let offset = 0; offset < lines.length; offset += batchSize) {
    const chunk = lines.slice(offset, offset + batchSize);
    const statement = insertStatement('order_line',
      ['so_key', 'line_item_key', 'so_display', 'line_item_display'],
      chunk.map((l) => [l.soKey, l.lineItemKey, l.soKey, l.lineItemKey]));
    statement.text += ` ON CONFLICT (so_key, line_item_key) DO UPDATE
      SET so_display = EXCLUDED.so_display, line_item_display = EXCLUDED.line_item_display
      RETURNING order_line_id, so_key, line_item_key`;
    for (const row of (await client.query(statement.text, statement.values)).rows) {
      orderIds.set(JSON.stringify([row.so_key, row.line_item_key]), row.order_line_id);
    }
  }

  let insertedRows = 0;
  let insertedRecords = 0;
  async function flush(accepted, rejected) {
    if (accepted.length) {
      const sourceRows = await insertBatches(client, 'source_row',
        ['snapshot_id', 'source_row_number', 'raw_cells'],
        accepted.map((e) => [snapshotId, e.sourceRowNumber, JSON.stringify(mappedColumns.map((c) => e.raw[c.index] ?? null))]),
        'source_row_id, source_row_number');
      const ids = new Map(sourceRows.map((r) => [r.source_row_number, r.source_row_id]));
      const production = [];
      const byOrdinal = new Map();
      for (const entry of accepted) {
        const sourceRowId = ids.get(entry.sourceRowNumber);
        entry.records.forEach((r, ordinal) => {
          production.push([
            sourceRowId, ordinal + 1, sourceCode, (r.key && orderIds.get(rowKey(r))) || null, r.date,
            r.weight ?? null, null, r.thicknessMm ?? null, r.widthMm ?? null, r.lengthMm ?? null,
            r.grade ?? null, r.extGrade ?? null, r.customer ?? null,
            r.slabId ?? null, normalizeKey(r.slabId) || null,
            r.heatId ?? null, normalizeKey(r.heatId) || null,
            r.batch ?? null, normalizeKey(r.batch) || null,
          ]);
          byOrdinal.set(`${sourceRowId}:${ordinal + 1}`, r);
        });
      }
      const inserted = await insertBatches(client, 'production_record', [
        'source_row_id', 'record_ordinal', 'source_code', 'order_line_id', 'event_date',
        'weight', 'weight_uom', 'thickness_mm', 'width_mm', 'length_mm',
        'internal_grade', 'external_grade', 'customer', 'slab_id', 'slab_id_key',
        'heat_id', 'heat_id_key', 'batch', 'batch_key',
      ], production, 'production_record_id, source_row_id, record_ordinal');
      await insertBatches(client, config.detailTable,
        ['production_record_id', ...config.detailColumns],
        inserted.map((row) => [
          row.production_record_id,
          ...config.detail(byOrdinal.get(`${row.source_row_id}:${row.record_ordinal}`)).map((v) => v ?? null),
        ]));
      insertedRows += accepted.length;
      insertedRecords += inserted.length;
    }
    if (rejected.length) {
      await insertBatches(client, 'source_reject',
        ['snapshot_id', 'source_row_number', 'raw_cells', 'reason'],
        rejected.map((e) => [snapshotId, e.sourceRowNumber, JSON.stringify(mappedColumns.map((c) => e.raw[c.index] ?? null)), 'No usable SO + line item']));
    }
  }
  let accepted = [];
  let rejected = [];
  for (const entry of parsedRows) {
    (entry.records.length ? accepted : rejected).push(entry);
    if (accepted.length + rejected.length >= batchSize) {
      await flush(accepted, rejected);
      accepted = [];
      rejected = [];
    }
  }
  await flush(accepted, rejected);

  await client.query(`
    UPDATE source_snapshot SET status = 'active', source_row_count = $2,
      accepted_record_count = $3, rejected_row_count = $4 WHERE snapshot_id = $1
  `, [snapshotId, stats.sourceRows, insertedRecords, stats.rejectedRows]);
  await client.query(`
    INSERT INTO active_source_snapshot (source_code, snapshot_id) VALUES ($1, $2)
    ON CONFLICT (source_code) DO UPDATE SET snapshot_id = EXCLUDED.snapshot_id
  `, [sourceCode, snapshotId]);
  const superseded = await client.query(
    "UPDATE source_snapshot SET status = 'superseded' WHERE source_code = $1 AND status = 'active' AND snapshot_id <> $2",
    [sourceCode, snapshotId]);
  await client.query("UPDATE ingestion_run SET status = 'active', completed_at = now() WHERE run_id = $1", [run.rows[0].run_id]);
  await client.query('COMMIT');
  console.log(JSON.stringify({
    mode: 'import', result: 'committed', snapshotId, supersededSnapshots: superseded.rowCount,
    insertedRows, insertedRecords, ...report,
  }, null, 2));
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  console.error(`${sourceCode} import failed; transaction rolled back: ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.query('SELECT pg_advisory_unlock($1)', [lockKey]).catch(() => {});
  await client.end().catch(() => {});
}
