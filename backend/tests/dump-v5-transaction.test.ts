// requires a database — locally: DB_DRIVER=pglite RUN_DB_TESTS=1, or a real
// Postgres via DATABASE_URL (where node-postgres would warn on concurrency).
// loadV5Rows runs on the restore's transaction (carry-over.ts). One pg client
// must run one query at a time: pg 8 queues the extra ones and warns, pg 9
// rejects them. So on a transaction the reads go one by one; the pool may fan
// out. This test counts in-flight selects on the transaction.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { PgSelectBase } from 'drizzle-orm/pg-core';

const RUN = !!process.env.RUN_DB_TESTS;

let app: FastifyInstance;
let uid: number;

// Counts select queries in flight at once. Patches the select builder's then()
// on its prototype: from()/where() return new builder objects, so patching a
// single instance misses the one that gets awaited. Restored by the caller.
function countInFlight() {
  const proto = PgSelectBase.prototype as unknown as {
    then: (this: unknown, onOk?: unknown, onErr?: unknown) => Promise<unknown>;
  };
  const owned = Object.prototype.hasOwnProperty.call(proto, 'then');
  const original = proto.then;
  const stats = { inFlight: 0, peak: 0 };
  proto.then = function (this: unknown, onOk?: unknown, onErr?: unknown) {
    stats.inFlight += 1;
    stats.peak = Math.max(stats.peak, stats.inFlight);
    // Count down inside the callbacks: they resolve the awaiting loop, and a
    // finally() would run after the next read had already started.
    return original.call(
      this,
      (value: unknown) => {
        stats.inFlight -= 1;
        return typeof onOk === 'function' ? onOk(value) : value;
      },
      (reason: unknown) => {
        stats.inFlight -= 1;
        if (typeof onErr === 'function') return onErr(reason);
        throw reason;
      },
    );
  };
  const restore = () => {
    if (owned) proto.then = original;
    else delete (proto as Partial<typeof proto>).then;
  };
  return { stats, restore };
}

describe.skipIf(!RUN)('loadV5Rows on a transaction', () => {
  beforeAll(async () => {
    const { buildApp } = await import('./helpers/build-app.js');
    app = await buildApp();
    const creds = { username: 'dump-v5-tx', password: 'dump-v5-tx-1234' };
    await app.inject({ method: 'POST', url: '/api/onboarding/create', payload: creds });
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: creds });
    const c = res.cookies[0]!;
    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: `${c.name}=${c.value}` },
    });
    uid = me.json().user.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('runs the eight reads one at a time on a transaction', async () => {
    const { db } = await import('../src/db/client.js');
    const { loadV5Rows } = await import('../src/domain/backup/dump-v5.js');

    const { stats, restore } = countInFlight();
    try {
      await db.transaction((tx) => loadV5Rows(uid, tx));
    } finally {
      restore();
    }

    // pg 9 rejects a second query while one is in flight on the same client.
    expect(stats.peak).toBe(1);
  });

  it('returns the same rows on a transaction as on the pool', async () => {
    const { db } = await import('../src/db/client.js');
    const { loadV5Rows } = await import('../src/domain/backup/dump-v5.js');

    const pooled = await loadV5Rows(uid);
    const inTx = await db.transaction((tx) => loadV5Rows(uid, tx));

    expect(inTx).toEqual(pooled);
  });
});
