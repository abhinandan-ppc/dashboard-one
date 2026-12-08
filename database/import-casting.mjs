import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import pg from 'pg';
import {
  SOURCES,
  isSourceAcceptable,
  normalizeKey,
  resolveColumns,
  rowToRecords,
} from '../plate-tracker-core.mjs';

const { Client } = pg;
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const workbookPath = path.resolve(root, process.argv.slice(2).find((arg) => !arg.startsWith('--')) || 'db_upload/tcm-full.xlsx');
const dryRun = process.argv.includes('--dry-run');
const batchSize = 250;
const parserVersion = 'plate-tracker-core-v20261014-15';
const schemaVersion = '001_initial_schema';

function loadXlsxParser(source) {
  const context = { console, Buffer, process, setTimeout, clearTimeout, Date };
  vm.createContext(context);
  vm.runInContext(source, context, { timeout: 30000 });
  if (!context.XLSX?.read || !context.XLSX?.utils?.sheet_to_json) {
    throw new Error('Could not initialize the bundled SheetJS parser.');
  }
  return context.XLSX;
}

function isBlankRow(row) {
  return !row.some((value) => value !== null && value !== undefined && value !== '');
}

function insertStatement(table, columns, rows, returning = '') {
  const parameters = [];
  const values = rows.map((row) => {
    const placeholders = row.map((value) => {
      parameters.push(value);
      return `$${parameters.length}`;
    });
    return `(${placeholders.join(', ')})`;
  });
  return {
    text: `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${values.join(', ')}${returning ? ` RETURNING ${returning}` : ''}`,
    values: parameters,
  };
}

async function insertBatches(client, table, columns, rows, returning = '') {
  const returned = [];
  for (let offset = 0; offset < rows.length; offset += batchSize) {
    const statement = insertStatement(table, columns, rows.slice(offset, offset + batchSize), returning);
    const result = await client.query(statement.text, statement.values);
    returned.push(...result.rows);
  }
  return returned;
}

const workbookBytes = await readFile(workbookPath);
const contentHash = createHash('sha256').update(workbookBytes).digest('hex');
const xlsxSource = await readFile(path.join(root, 'plate-tracker-xlsx.js'), 'utf8');
const XLSX = loadXlsxParser(xlsxSource);
const workbook = XLSX.read(workbookBytes, { type: 'buffer', cellDates: true });

if (workbook.SheetNames.length !== 1 || workbook.SheetNames[0] !== '2025') {
  throw new Error(`Expected the TCM casting sheet "2025"; found: ${workbook.SheetNames.join(', ') || '(none)'}.`);
}

const sheetName = workbook.SheetNames[0];
const sheet = workbook.Sheets[sheetName];
const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: null });
const headers = (rows[0] || []).map((value) => String(value ?? '').trim());
const resolved = resolveColumns(headers, 'casting');
if (!isSourceAcceptable(resolved)) {
  const missing = resolved.missing.filter((item) => item.required).map((item) => item.header);
  throw new Error(`Missing required casting columns: ${missing.join(', ')}`);
}

const headerIndex = new Map(headers.map((header, index) => [header, index]));
const mappedColumns = Object.entries(resolved.mapping)
  .map(([field, header]) => ({ field, header, index: headerIndex.get(header) }))
  .filter((column) => column.index !== undefined)
  .sort((left, right) => left.index - right.index);
const mappedHeaders = mappedColumns.map((column) => column.header);

function mappedRow(raw) {
  const result = {};
  for (const column of mappedColumns) result[column.header] = raw[column.index];
  return result;
}

function recordsFor(raw) {
  return rowToRecords(mappedRow(raw), 'casting', resolved.mapping);
}

function rowKey(record) {
  return JSON.stringify([record.so, record.lineItem]);
}

const lineItems = new Map();
const stats = {
  sourceRows: 0,
  acceptedRows: 0,
  acceptedRecords: 0,
  rejectedRows: 0,
  clubbedRows: 0,
  invalidDates: 0,
};

for (let index = 1; index < rows.length; index += 1) {
  const raw = rows[index];
  if (!Array.isArray(raw) || isBlankRow(raw)) continue;
  stats.sourceRows += 1;
  const records = recordsFor(raw);
  if (!records.length) {
    stats.rejectedRows += 1;
    continue;
  }
  stats.acceptedRows += 1;
  stats.acceptedRecords += records.length;
  if (records.length > 1) stats.clubbedRows += 1;
  for (const record of records) {
    if (!record.date) stats.invalidDates += 1;
    const key = rowKey(record);
    if (!lineItems.has(key)) {
      lineItems.set(key, {
        soKey: record.so,
        lineItemKey: record.lineItem,
        soDisplay: record.so,
        lineItemDisplay: record.lineItem,
      });
    }
  }
}

const report = {
  workbook: path.relative(root, workbookPath),
  sheet: sheetName,
  contentSha256: contentHash,
  mappedHeaders,
  ignoredWorkbookColumns: headers.filter((header) => header && !mappedHeaders.includes(header)),
  uniqueOrderLines: lineItems.size,
  ...stats,
};

if (dryRun) {
  console.log(JSON.stringify({ mode: 'dry-run', ...report }, null, 2));
  process.exit(0);
}

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is missing. Run npm run db:setup or set the connection string in .env.database.');
}

const client = new Client({ connectionString: process.env.DATABASE_URL });
try {
  await client.connect();
  await client.query('SELECT pg_advisory_lock($1)', [73512026]);

  const previous = await client.query(`
    SELECT snapshot.snapshot_id, snapshot.status, active.snapshot_id AS active_snapshot_id
    FROM source_snapshot AS snapshot
    LEFT JOIN active_source_snapshot AS active
      ON active.source_code = snapshot.source_code
    WHERE snapshot.source_code = 'casting'
      AND snapshot.content_sha256 = $1
      AND snapshot.parser_version = $2
      AND snapshot.schema_version = $3
  `, [contentHash, parserVersion, schemaVersion]);
  if (previous.rowCount) {
    if (previous.rows[0].active_snapshot_id === previous.rows[0].snapshot_id) {
      console.log(JSON.stringify({ mode: 'import', result: 'already-active', snapshotId: previous.rows[0].snapshot_id, ...report }, null, 2));
      process.exit(0);
    }
    throw new Error('This workbook was imported before but is not active; refusing to duplicate it.');
  }

  const activeCasting = await client.query(
    "SELECT snapshot_id FROM active_source_snapshot WHERE source_code = 'casting'",
  );
  if (activeCasting.rowCount) {
    throw new Error(`Casting snapshot ${activeCasting.rows[0].snapshot_id} is already active. Review it before replacing it.`);
  }

  await client.query('BEGIN');
  const run = await client.query(`
    INSERT INTO ingestion_run (status, initiated_by)
    VALUES ('running', $1)
    RETURNING run_id
  `, [process.env.USERNAME || 'local-import']);
  const snapshot = await client.query(`
    INSERT INTO source_snapshot (
      source_code, run_id, status, source_filename, source_sheet,
      content_sha256, parser_version, schema_version, headers,
      source_row_count, accepted_record_count, rejected_row_count
    ) VALUES ('casting', $1, 'loading', $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)
    RETURNING snapshot_id
  `, [
    run.rows[0].run_id,
    path.basename(workbookPath),
    sheetName,
    contentHash,
    parserVersion,
    schemaVersion,
    JSON.stringify(mappedHeaders),
    stats.sourceRows,
    stats.acceptedRecords,
    stats.rejectedRows,
  ]);
  const snapshotId = snapshot.rows[0].snapshot_id;

  const orderIds = new Map();
  const uniqueLines = [...lineItems.values()];
  for (let offset = 0; offset < uniqueLines.length; offset += batchSize) {
    const chunk = uniqueLines.slice(offset, offset + batchSize);
    const statement = insertStatement('order_line',
      ['so_key', 'line_item_key', 'so_display', 'line_item_display'],
      chunk.map((line) => [line.soKey, line.lineItemKey, line.soDisplay, line.lineItemDisplay]));
    statement.text += ` ON CONFLICT (so_key, line_item_key) DO UPDATE
      SET so_display = EXCLUDED.so_display, line_item_display = EXCLUDED.line_item_display
      RETURNING order_line_id, so_key, line_item_key`;
    const result = await client.query(statement.text, statement.values);
    for (const row of result.rows) orderIds.set(JSON.stringify([row.so_key, row.line_item_key]), row.order_line_id);
  }

  const acceptedBatch = [];
  const rejectedBatch = [];
  let insertedRecords = 0;
  let insertedRows = 0;

  async function flushBatch() {
    if (acceptedBatch.length) {
      const sourceRows = await insertBatches(client, 'source_row',
        ['snapshot_id', 'source_row_number', 'raw_cells'],
        acceptedBatch.map((entry) => [snapshotId, entry.sourceRowNumber, JSON.stringify(entry.rawCells)]),
        'source_row_id, source_row_number');
      const sourceIds = new Map(sourceRows.map((row) => [row.source_row_number, row.source_row_id]));
      const production = [];
      const detailsBySourceOrdinal = new Map();
      for (const entry of acceptedBatch) {
        const sourceRowId = sourceIds.get(entry.sourceRowNumber);
        for (let ordinal = 0; ordinal < entry.records.length; ordinal += 1) {
          const record = entry.records[ordinal];
          production.push([
            sourceRowId,
            ordinal + 1,
            'casting',
            orderIds.get(rowKey(record)),
            record.date,
            record.weight ?? null,
            null,
            record.thicknessMm ?? null,
            record.widthMm ?? null,
            record.lengthMm ?? null,
            record.grade ?? null,
            record.extGrade ?? null,
            record.customer ?? null,
            record.slabId ?? null,
            normalizeKey(record.slabId) || null,
            record.heatId ?? null,
            normalizeKey(record.heatId) || null,
            record.batch ?? null,
            normalizeKey(record.batch) || null,
          ]);
          detailsBySourceOrdinal.set(`${sourceRowId}:${ordinal + 1}`, record);
        }
      }

      const productionRows = await insertBatches(client, 'production_record', [
        'source_row_id', 'record_ordinal', 'source_code', 'order_line_id', 'event_date',
        'weight', 'weight_uom', 'thickness_mm', 'width_mm', 'length_mm',
        'internal_grade', 'external_grade', 'customer', 'slab_id', 'slab_id_key',
        'heat_id', 'heat_id_key', 'batch', 'batch_key',
      ], production, 'production_record_id, source_row_id, record_ordinal');
      const details = productionRows.map((row) => {
        const record = detailsBySourceOrdinal.get(`${row.source_row_id}:${row.record_ordinal}`);
        return [row.production_record_id, record.mid ?? null, record.route ?? null,
          record.charging ?? null, record.sloc ?? null, record.shift ?? null,
          record.seq ?? null, record.holdReason ?? null];
      });
      await insertBatches(client, 'casting_detail', [
        'production_record_id', 'mid', 'route', 'charging', 'sloc', 'shift', 'sequence_no', 'hold_reason',
      ], details);
      insertedRows += acceptedBatch.length;
      insertedRecords += productionRows.length;
      acceptedBatch.length = 0;
    }

    if (rejectedBatch.length) {
      await insertBatches(client, 'source_reject',
        ['snapshot_id', 'source_row_number', 'raw_cells', 'reason'],
        rejectedBatch.map((entry) => [snapshotId, entry.sourceRowNumber, JSON.stringify(entry.rawCells), 'No usable SO + line item']),
      );
      rejectedBatch.length = 0;
    }
  }

  for (let index = 1; index < rows.length; index += 1) {
    const raw = rows[index];
    if (!Array.isArray(raw) || isBlankRow(raw)) continue;
    const recordRows = recordsFor(raw);
    const entry = {
      sourceRowNumber: index + 1,
      rawCells: mappedColumns.map((column) => raw[column.index] ?? null),
      records: recordRows,
    };
    if (recordRows.length) acceptedBatch.push(entry);
    else rejectedBatch.push(entry);
    if (acceptedBatch.length + rejectedBatch.length >= batchSize) await flushBatch();
  }
  await flushBatch();

  await client.query(`
    UPDATE source_snapshot
    SET status = 'active', source_row_count = $2,
        accepted_record_count = $3, rejected_row_count = $4
    WHERE snapshot_id = $1
  `, [snapshotId, stats.sourceRows, insertedRecords, stats.rejectedRows]);
  await client.query(`
    INSERT INTO active_source_snapshot (source_code, snapshot_id)
    VALUES ('casting', $1)
    ON CONFLICT (source_code) DO UPDATE SET snapshot_id = EXCLUDED.snapshot_id
  `, [snapshotId]);
  await client.query(`
    UPDATE ingestion_run SET status = 'active', completed_at = now() WHERE run_id = $1
  `, [run.rows[0].run_id]);
  await client.query('COMMIT');
  console.log(JSON.stringify({
    mode: 'import', result: 'committed', snapshotId,
    insertedRows, insertedRecords, rejectedRows: stats.rejectedRows,
    uniqueOrderLines: lineItems.size, mappedHeaders,
  }, null, 2));
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  console.error(`Casting import failed; transaction rolled back: ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.query('SELECT pg_advisory_unlock($1)', [73512026]).catch(() => {});
  await client.end().catch(() => {});
}