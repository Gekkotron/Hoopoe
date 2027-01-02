import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, type DedicatedConnection } from './client.js';

// Session-level advisory lock key for the migration runner. Two server
// processes booting against the same database (a restart racing an old
// instance, a backup drill) serialize here instead of both applying the same
// file.
const MIGRATION_LOCK_KEY = 727114201;

// Bootstrap migration runner — applies *.sql files from ./migrations in
// lexicographic order, tracked in a `schema_migrations` table.
// Each file is run inside its own transaction so a failure rolls back cleanly.
// Idempotent: already-applied files are skipped.
//
// Every statement runs on one dedicated connection that holds the advisory
// lock for the whole run. BEGIN/COMMIT and the lock are per-session state, so
// routing them through `pool.query()` could split them across sockets.
//
// Runs against whichever driver `client.ts` was built with (postgres or
// pglite). Both drivers expose the same `.query(text, params)` shape.
export async function runMigrations(): Promise<void> {
  const conn = await pool.connect();
  let healthy = true;
  try {
    await conn.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
    await applyMigrations(conn);
  } finally {
    // Unlock on the same session. If that fails the connection is already
    // unusable, so destroy it: the server then drops the session lock.
    await conn
      .query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY])
      .catch(() => {
        healthy = false;
      });
    conn.release(!healthy);
  }
}

async function applyMigrations(conn: DedicatedConnection): Promise<void> {
  await conn.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const here = path.dirname(fileURLToPath(import.meta.url));
  const migrationsDir = path.resolve(here, './migrations');

  const entries = await readdir(migrationsDir);
  const files = entries.filter((f) => f.endsWith('.sql')).sort();

  for (const file of files) {
    const { rows } = await conn.query<{ filename: string }>(
      'SELECT filename FROM schema_migrations WHERE filename = $1',
      [file],
    );
    if (rows.length > 0) continue;

    const sql = await readFile(path.join(migrationsDir, file), 'utf8');
    console.log(`[migrate] applying ${file}`);

    try {
      // PGlite rejects multi-statement bodies through `.query()`, so route
      // the raw migration SQL through `.exec()` — which is a plain
      // `query()` on the Postgres path. Wrap in an explicit transaction so a
      // mid-file failure rolls back cleanly.
      await conn.query('BEGIN');
      await conn.exec(sql);
      await conn.query(
        'INSERT INTO schema_migrations (filename) VALUES ($1)',
        [file],
      );
      await conn.query('COMMIT');
    } catch (err) {
      await conn.query('ROLLBACK').catch(() => {});
      throw err;
    }
  }

  console.log('[migrate] all migrations applied');
}
