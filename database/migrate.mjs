import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Client } = pg;
const migrationsDirectory = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL must point to the local Plate Tracker PostgreSQL database.');
  process.exit(1);
}

const client = new Client({ connectionString: process.env.DATABASE_URL });

try {
  await client.connect();
  await client.query('SELECT pg_advisory_lock($1)', [73512026]);
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migration (
      migration_name text PRIMARY KEY,
      checksum char(64) NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  const names = (await readdir(migrationsDirectory))
    .filter((name) => /^\d+_[a-z0-9_-]+\.sql$/i.test(name))
    .sort();

  for (const name of names) {
    const sql = await readFile(path.join(migrationsDirectory, name), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex');
    const previous = await client.query(
      'SELECT checksum FROM schema_migration WHERE migration_name = $1',
      [name],
    );

    if (previous.rowCount) {
      if (previous.rows[0].checksum.trim() !== checksum) {
        throw new Error(`Applied migration ${name} has changed; add a new migration instead.`);
      }
      continue;
    }

    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query(
        'INSERT INTO schema_migration (migration_name, checksum) VALUES ($1, $2)',
        [name, checksum],
      );
      await client.query('COMMIT');
      console.log(`Applied ${name}`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }

  if (!names.length) console.log('No database migrations found.');
} catch (error) {
  console.error(`Database migration failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  try {
    await client.query('SELECT pg_advisory_unlock($1)', [73512026]);
  } catch {}
  await client.end().catch(() => {});
}