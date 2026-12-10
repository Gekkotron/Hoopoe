import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './src/db/migrations',
  dialect: 'postgresql',
  dbCredentials: { url: process.env.DATABASE_URL ?? '' },
  // Bookkeeping table of the hand-rolled runner in src/db/migrate.ts, not
  // part of schema.ts: without this, `drizzle-kit push` offers to drop it.
  tablesFilter: ['!schema_migrations'],
  verbose: true,
  strict: true,
});
