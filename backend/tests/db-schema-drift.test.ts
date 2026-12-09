// requires a migrated database — run with RUN_DB_TESTS=1 (DB_DRIVER=pglite works)
//
// Migrations are hand-written SQL, so nothing keeps `src/db/schema.ts` in
// step with the database they build. Drift is silent at runtime (Drizzle
// only uses the schema to build queries) but wrong types leak into the
// code (a nullable `userId` on a NOT NULL column) and `drizzle-kit` reads
// the gap as changes to make. This compares the two on what the app relies
// on: tables, columns, NOT NULL, index names and unique constraints.
//
// Constraint *names* for primary and foreign keys and CHECK constraints
// are deliberately out of scope: Postgres names them `<table>_pkey` /
// `<table>_<col>_fkey` while drizzle-kit expects its own scheme, and
// renaming them in every live database buys nothing at runtime.
import { describe, it, expect, beforeAll } from 'vitest';
import { is } from 'drizzle-orm';
import { PgTable, getTableConfig } from 'drizzle-orm/pg-core';

const RUN = !!process.env.RUN_DB_TESTS;

type Q = { query<T>(text: string): Promise<{ rows: T[] }> };

const sorted = (xs: Iterable<string>) => [...xs].sort();

// Reports only the entries that differ, so a failure names the drift
// instead of printing two 300-line arrays.
function drift(declared: string[], db: string[]) {
  const d = new Set(declared);
  const b = new Set(db);
  return {
    onlyInSchemaTs: sorted(declared.filter((x) => !b.has(x))),
    onlyInDatabase: sorted(db.filter((x) => !d.has(x))),
  };
}
const NONE = { onlyInSchemaTs: [], onlyInDatabase: [] };

describe.skipIf(!RUN)('schema.ts matches the migrated database', () => {
  let pool: Q;
  let tables: PgTable[];

  beforeAll(async () => {
    ({ pool } = await import('../src/db/client.js'));
    const schema = await import('../src/db/schema.js');
    tables = Object.values(schema).filter((v): v is PgTable => is(v, PgTable));
  });

  it('declares exactly the tables the migrations create', async () => {
    const { rows } = await pool.query<{ table_name: string }>(`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
        AND table_name <> 'schema_migrations'`);
    expect(drift(tables.map((t) => getTableConfig(t).name), rows.map((r) => r.table_name))).toEqual(NONE);
  });

  it('declares every column with the nullability the database enforces', async () => {
    const { rows } = await pool.query<{ table_name: string; column_name: string; is_nullable: string }>(`
      SELECT table_name, column_name, is_nullable FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name <> 'schema_migrations'`);
    const db = rows.map((r) => `${r.table_name}.${r.column_name}${r.is_nullable === 'NO' ? ' NOT NULL' : ''}`);

    const declared: string[] = [];
    for (const t of tables) {
      const cfg = getTableConfig(t);
      // Columns of a composite primary key are NOT NULL in the database even
      // when the column builder doesn't say so.
      const pkCols = new Set(cfg.primaryKeys.flatMap((pk) => pk.columns.map((c) => c.name)));
      for (const c of cfg.columns) {
        const notNull = c.notNull || pkCols.has(c.name);
        declared.push(`${cfg.name}.${c.name}${notNull ? ' NOT NULL' : ''}`);
      }
    }
    expect(drift(declared, db)).toEqual(NONE);
  });

  it('declares every index under its database name and uniqueness', async () => {
    // Indexes that back a PRIMARY KEY or UNIQUE constraint are covered by
    // the constraint check below.
    const { rows } = await pool.query<{ table_name: string; index_name: string; is_unique: boolean }>(`
      SELECT t.relname AS table_name, i.relname AS index_name, x.indisunique AS is_unique
      FROM pg_index x
      JOIN pg_class i ON i.oid = x.indexrelid
      JOIN pg_class t ON t.oid = x.indrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public' AND t.relname <> 'schema_migrations'
        AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = x.indexrelid)`);
    const db = rows.map((r) => `${r.table_name}.${r.index_name}${r.is_unique ? ' UNIQUE' : ''}`);

    const declared = tables.flatMap((t) => {
      const cfg = getTableConfig(t);
      return cfg.indexes.map((i) => `${cfg.name}.${i.config.name}${i.config.unique ? ' UNIQUE' : ''}`);
    });
    expect(drift(declared, db)).toEqual(NONE);
  });

  it('declares every UNIQUE constraint under its database name', async () => {
    const { rows } = await pool.query<{ table_name: string; constraint_name: string }>(`
      SELECT t.relname AS table_name, c.conname AS constraint_name
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public' AND c.contype = 'u'`);
    const db = rows.map((r) => `${r.table_name}.${r.constraint_name}`);

    const declared = tables.flatMap((t) => {
      const cfg = getTableConfig(t);
      return [
        ...cfg.uniqueConstraints.map((u) => `${cfg.name}.${u.getName()}`),
        ...cfg.columns.filter((c) => c.isUnique).map((c) => `${cfg.name}.${c.uniqueName}`),
      ];
    });
    expect(drift(declared, db)).toEqual(NONE);
  });
});
