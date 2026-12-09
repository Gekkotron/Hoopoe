// requires a database — locally: DB_DRIVER=pglite RUN_DB_TESTS=1
// End to end: an impossible calendar day must be a 400 from validation,
// never a Postgres "date/time field value out of range" turned into a 500.
import { describe, it, expect, beforeAll } from 'vitest';
import type { FastifyInstance } from 'fastify';

const RUN = !!process.env.RUN_DB_TESTS;

let app: FastifyInstance;
let cookie: string;
let accountId: number;

describe.skipIf(!RUN)('impossible dates answer 400', () => {
  beforeAll(async () => {
    const { buildApp } = await import('./helpers/build-app.js');
    app = await buildApp();
    await app.inject({
      method: 'POST', url: '/api/onboarding/create',
      payload: { username: 'baddates', password: 'bad-dates-1234' },
    });
    const login = await app.inject({
      method: 'POST', url: '/api/auth/login',
      payload: { username: 'baddates', password: 'bad-dates-1234' },
    });
    cookie = login.cookies[0]!.name + '=' + login.cookies[0]!.value;
    const a = await app.inject({
      method: 'POST', url: '/api/accounts', headers: { cookie },
      payload: { name: 'Bad dates', type: 'current', currency: 'EUR', openingBalance: '0', openingDate: '2025-01-01' },
    });
    accountId = a.json().account.id;
  });

  const send = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) =>
    app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });

  it('transactions: create, patch and list filters', async () => {
    for (const date of ['2026-13-45', '2026-02-30']) {
      const create = await send('POST', '/api/transactions', { accountId, date, amount: '-1.00', rawLabel: 'x' });
      expect(create.statusCode, `create ${date}`).toBe(400);
      const list = await send('GET', `/api/transactions?fromDate=${date}`);
      expect(list.statusCode, `list ${date}`).toBe(400);
    }
    const ok = await send('POST', '/api/transactions', { accountId, date: '2024-02-29', amount: '-1.00', rawLabel: 'leap' });
    expect(ok.statusCode).toBe(201);
    const id = ok.json().transaction.id;
    const patch = await send('PATCH', `/api/transactions/${id}`, { date: '2026-13-45' });
    expect(patch.statusCode).toBe(400);
  });

  it('balance checkpoints', async () => {
    const res = await send('POST', `/api/accounts/${accountId}/balance-checkpoints`, {
      checkpointDate: '2026-13-45', expectedAmount: '10.00',
    });
    expect(res.statusCode).toBe(400);
  });

  it('loans: create and asOf', async () => {
    const res = await send('POST', '/api/loans', {
      name: 'Bad date loan', kind: 'mortgage', principal: '1000.00', startDate: '2026-02-30',
      annualRate: '3', finalPeriod: { solve: 'payment', endDate: '2027-01' },
    });
    expect(res.statusCode).toBe(400);
    const list = await send('GET', '/api/loans?asOf=2026-02-30');
    expect(list.statusCode).toBe(400);
  });
});
