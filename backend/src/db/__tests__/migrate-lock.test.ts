// runMigrations() must run every statement on ONE dedicated connection and
// hold a session-level advisory lock for the whole run. pg.Pool.query() may
// hand each call a different socket, so BEGIN/INSERT/COMMIT issued through
// the pool could land on different connections (T-201).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => {
  type Call = { via: 'conn' | 'pool'; sql: string; params?: unknown[] };
  const state = {
    calls: [] as Call[],
    releases: [] as Array<boolean | undefined>,
    unlockFails: false,
    failExecContaining: null as string | null,
  };
  const conn = {
    query: async (sql: string, params?: unknown[]) => {
      state.calls.push({ via: 'conn', sql, params });
      if (/pg_advisory_unlock/.test(sql) && state.unlockFails) {
        throw new Error('connection lost');
      }
      return { rows: [] as unknown[] };
    },
    exec: async (sql: string) => {
      state.calls.push({ via: 'conn', sql: `EXEC ${sql.slice(0, 60)}` });
      if (state.failExecContaining && sql.includes(state.failExecContaining)) {
        throw new Error('migration boom');
      }
    },
    release: (broken?: boolean) => {
      state.releases.push(broken);
    },
  };
  const pool = {
    query: async (sql: string) => {
      state.calls.push({ via: 'pool', sql });
      throw new Error('migrations must not use pool.query');
    },
    exec: async () => {},
    end: async () => {},
    connect: async () => {
      state.calls.push({ via: 'pool', sql: 'CONNECT' });
      return conn;
    },
  };
  return { state, pool };
});

vi.mock('../client.js', () => ({ pool: fake.pool }));

// tests/setup.ts may already have loaded migrate.js against the real client
// (RUN_DB_TESTS=1). Reset the registry so this import binds to the mock.
vi.resetModules();
const { runMigrations } = await import('../migrate.js');
const { state } = fake;

beforeEach(() => {
  state.calls.length = 0;
  state.releases.length = 0;
  state.unlockFails = false;
  state.failExecContaining = null;
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

const lockIndex = () =>
  state.calls.findIndex((c) => /pg_advisory_lock\(/.test(c.sql) && !/unlock/.test(c.sql));
const unlockIndex = () => state.calls.findIndex((c) => /pg_advisory_unlock/.test(c.sql));

describe('runMigrations connection pinning and locking', () => {
  it('takes one dedicated connection and never uses pool.query', async () => {
    await runMigrations();

    expect(state.calls.filter((c) => c.sql === 'CONNECT')).toHaveLength(1);
    expect(state.calls.some((c) => c.via === 'pool' && c.sql !== 'CONNECT')).toBe(false);
    expect(state.releases).toEqual([false]);
  });

  it('holds the advisory lock around every migration statement', async () => {
    await runMigrations();

    const lock = lockIndex();
    const unlock = unlockIndex();
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(unlock).toBeGreaterThan(lock);

    const firstMigrationStmt = state.calls.findIndex((c) => c.sql === 'BEGIN');
    const lastCommit = state.calls.map((c) => c.sql).lastIndexOf('COMMIT');
    expect(firstMigrationStmt).toBeGreaterThan(lock);
    expect(lastCommit).toBeLessThan(unlock);
  });

  it('unlocks and releases the connection cleanly when a migration fails', async () => {
    state.failExecContaining = 'CREATE TABLE'; // first real migration body
    await expect(runMigrations()).rejects.toThrow('migration boom');

    expect(state.calls.some((c) => c.sql === 'ROLLBACK')).toBe(true);
    expect(unlockIndex()).toBeGreaterThan(lockIndex());
    expect(state.releases).toEqual([false]);
  });

  it('destroys the connection when unlocking fails so the server drops the lock', async () => {
    state.unlockFails = true;
    await runMigrations().catch(() => {});

    expect(state.releases).toEqual([true]);
  });
});
