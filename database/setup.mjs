// One-shot, idempotent database setup: create the database if missing, apply migrations,
// and write an ignored .env.database for the gateway/agent. Same script for this PC and on-prem.
//   PGPASSWORD=... [PGHOST PGPORT PGUSER PGDATABASE] npm run db:setup
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env.database');
const cfg = {
  host: process.env.PGHOST || '127.0.0.1',
  port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER || 'postgres',
  password: process.env.PGPASSWORD,
  database: process.env.PGDATABASE || 'DatabaseOne',
};
if (!cfg.password) { console.error('Set PGPASSWORD (and optionally PGHOST, PGPORT, PGUSER, PGDATABASE).'); process.exit(1); }

const admin = new pg.Client({ ...cfg, database: 'postgres' });
try {
  await admin.connect();
  const found = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [cfg.database]);
  if (!found.rowCount) {
    await admin.query(`CREATE DATABASE "${cfg.database.replace(/"/g, '""')}"`);
    console.log(`Created database ${cfg.database}`);
  } else console.log(`Database ${cfg.database} exists`);
} catch (error) {
  console.error(`Cannot reach PostgreSQL at ${cfg.host}:${cfg.port} as ${cfg.user}: ${error.message}`);
  process.exit(1);
} finally { await admin.end().catch(() => {}); }

const databaseUrl = `postgresql://${encodeURIComponent(cfg.user)}:${encodeURIComponent(cfg.password)}@${cfg.host}:${cfg.port}/${encodeURIComponent(cfg.database)}`;
const migrated = spawnSync(process.execPath, [path.join(root, 'database', 'migrate.mjs')], {
  stdio: 'inherit', env: { ...process.env, DATABASE_URL: databaseUrl },
});
if (migrated.status !== 0) process.exit(migrated.status || 1);

if (existsSync(envFile)) console.log('.env.database already exists; left unchanged.');
else {
  await writeFile(envFile, [
    `DATABASE_URL=${databaseUrl}`,
    `PLATE_TRACKER_GATEWAY_TOKEN=${randomBytes(32).toString('base64url')}`,
    'PLATE_TRACKER_LOCAL_PREVIEW=1  # local testing only; remove on the on-prem host',
    '# On-prem relay mode (see README): AUTOMATION_RELAY_URL, DATABASE_AGENT_SECRET',
    '',
  ].join('\n'), { mode: 0o600 });
  console.log('Wrote .env.database (git-ignored).');
}
console.log('Setup complete. Start the gateway with: npm run db:local');
