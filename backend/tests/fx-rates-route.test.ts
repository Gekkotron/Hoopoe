// /api/fx-rates behaviour: CRUD, ordering, duplicate handling and per-user
// scoping. The zod bodies alone are covered by
// src/http/routes/__tests__/fx-rates-validation.test.ts.
// Requires Postgres: run with RUN_DB_TESTS=1 (or DB_DRIVER=pglite RUN_DB_TESTS=1).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';

const RUN = !!process.env.RUN_DB_TESTS;

let app: FastifyInstance;
let alice: string;
let bob: string;

type Rate = { id: number; from: string; to: string; effectiveFrom: string; rate: string };

function req(cookie: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) {
  return app.inject({ method, url, headers: { cookie }, ...(payload === undefined ? {} : { payload }) });
}

async function create(cookie: string, body: Record<string, string>): Promise<Rate> {
  const r = await req(cookie, 'POST', '/api/fx-rates', body);
  expect(r.statusCode).toBe(201);
  return r.json().rate as Rate;
}

async function list(cookie: string): Promise<Rate[]> {
  const r = await req(cookie, 'GET', '/api/fx-rates');
  expect(r.statusCode).toBe(200);
  return r.json().rates as Rate[];
}

describe.skipIf(!RUN)('/api/fx-rates', () => {
  beforeAll(async () => {
    const { buildApp } = await import('./helpers/build-app.js');
    const { seedUserAndCookie } = await import('./helpers/seedUserAndCookie.js');
    app = await buildApp();
    ({ cookie: alice } = await seedUserAndCookie(app));
    ({ cookie: bob } = await seedUserAndCookie(app));
  }, 30_000);

  afterAll(async () => { await app.close(); });

  it('rejects unauthenticated requests', async () => {
    for (const [method, url] of [
      ['GET', '/api/fx-rates'],
      ['POST', '/api/fx-rates'],
      ['PATCH', '/api/fx-rates/1'],
      ['DELETE', '/api/fx-rates/1'],
    ] as const) {
      const r = await app.inject({ method, url });
      expect(r.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it('creates a rate and returns it in the API shape', async () => {
    const rate = await create(alice, { from: 'USD', to: 'EUR', effectiveFrom: '2026-01-01', rate: '0.92' });
    expect(rate).toMatchObject({ from: 'USD', to: 'EUR', effectiveFrom: '2026-01-01' });
    expect(typeof rate.id).toBe('number');
    expect(Number(rate.rate)).toBe(0.92);
  });

  it('rejects an invalid body with 400 and the zod issues', async () => {
    const r = await req(alice, 'POST', '/api/fx-rates', { from: 'usd', to: 'EUR', effectiveFrom: '2026-01-01', rate: '1' });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toBe('invalid input');
    expect(r.json().issues.length).toBeGreaterThan(0);

    const same = await req(alice, 'POST', '/api/fx-rates', { from: 'EUR', to: 'EUR', effectiveFrom: '2026-01-01', rate: '1' });
    expect(same.statusCode).toBe(400);
  });

  it('refuses a second rate for the same pair and date with 409 DUPLICATE_RATE', async () => {
    await create(alice, { from: 'GBP', to: 'EUR', effectiveFrom: '2026-02-01', rate: '1.17' });
    const dup = await req(alice, 'POST', '/api/fx-rates', { from: 'GBP', to: 'EUR', effectiveFrom: '2026-02-01', rate: '1.2' });
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toEqual({ error: 'conflict', code: 'DUPLICATE_RATE' });
  });

  it('lets another user hold the same pair and date', async () => {
    const r = await req(bob, 'POST', '/api/fx-rates', { from: 'GBP', to: 'EUR', effectiveFrom: '2026-02-01', rate: '1.18' });
    expect(r.statusCode).toBe(201);
  });

  it('lists only the caller\'s rates, by pair then newest effective date first', async () => {
    await create(alice, { from: 'USD', to: 'EUR', effectiveFrom: '2026-06-01', rate: '0.9' });
    await create(alice, { from: 'CHF', to: 'EUR', effectiveFrom: '2026-03-01', rate: '1.05' });

    const rows = await list(alice);
    expect(rows.map((r) => `${r.from}>${r.to}@${r.effectiveFrom}`)).toEqual([
      'CHF>EUR@2026-03-01',
      'GBP>EUR@2026-02-01',
      'USD>EUR@2026-06-01',
      'USD>EUR@2026-01-01',
    ]);

    const bobs = await list(bob);
    expect(bobs.map((r) => `${r.from}>${r.to}@${r.effectiveFrom}`)).toEqual(['GBP>EUR@2026-02-01']);
  });

  it('patches the rate and/or the effective date', async () => {
    const rate = await create(alice, { from: 'JPY', to: 'EUR', effectiveFrom: '2026-04-01', rate: '0.0061' });

    const r1 = await req(alice, 'PATCH', `/api/fx-rates/${rate.id}`, { rate: '0.0062' });
    expect(r1.statusCode).toBe(200);
    expect(Number(r1.json().rate.rate)).toBe(0.0062);
    expect(r1.json().rate.effectiveFrom).toBe('2026-04-01');

    const r2 = await req(alice, 'PATCH', `/api/fx-rates/${rate.id}`, { effectiveFrom: '2026-04-15' });
    expect(r2.statusCode).toBe(200);
    expect(r2.json().rate).toMatchObject({ id: rate.id, from: 'JPY', to: 'EUR', effectiveFrom: '2026-04-15' });
    expect(Number(r2.json().rate.rate)).toBe(0.0062);
  });

  it('rejects an empty or malformed patch with 400', async () => {
    const rate = await create(alice, { from: 'SEK', to: 'EUR', effectiveFrom: '2026-04-01', rate: '0.087' });
    expect((await req(alice, 'PATCH', `/api/fx-rates/${rate.id}`, {})).statusCode).toBe(400);
    expect((await req(alice, 'PATCH', `/api/fx-rates/${rate.id}`, { rate: '-1' })).statusCode).toBe(400);
    expect((await req(alice, 'PATCH', '/api/fx-rates/not-a-number', { rate: '1' })).statusCode).toBe(400);
  });

  it('returns 409 when a patch moves a rate onto an existing date', async () => {
    const a = await create(alice, { from: 'CAD', to: 'EUR', effectiveFrom: '2026-01-01', rate: '0.68' });
    await create(alice, { from: 'CAD', to: 'EUR', effectiveFrom: '2026-02-01', rate: '0.69' });

    const r = await req(alice, 'PATCH', `/api/fx-rates/${a.id}`, { effectiveFrom: '2026-02-01' });
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe('DUPLICATE_RATE');
  });

  it('returns 404 when patching another user\'s rate, leaving it untouched', async () => {
    const [bobsRate] = await list(bob);
    const r = await req(alice, 'PATCH', `/api/fx-rates/${bobsRate!.id}`, { rate: '9.99' });
    expect(r.statusCode).toBe(404);
    expect(Number((await list(bob))[0]!.rate)).toBe(1.18);
  });

  it('deletes a rate, and deleting another user\'s rate is a silent no-op', async () => {
    const rate = await create(alice, { from: 'NOK', to: 'EUR', effectiveFrom: '2026-05-01', rate: '0.085' });
    const del = await req(alice, 'DELETE', `/api/fx-rates/${rate.id}`);
    expect(del.statusCode).toBe(204);
    expect((await list(alice)).some((r) => r.id === rate.id)).toBe(false);

    const [bobsRate] = await list(bob);
    const cross = await req(alice, 'DELETE', `/api/fx-rates/${bobsRate!.id}`);
    expect(cross.statusCode).toBe(204);
    expect((await list(bob)).map((r) => r.id)).toEqual([bobsRate!.id]);
  });
});
