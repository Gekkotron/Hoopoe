// requires Postgres — run with RUN_DB_TESTS=1
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';

const RUN = !!process.env.RUN_DB_TESTS;

let app: FastifyInstance;
let cookie: string;

async function setupUser(username: string, password: string): Promise<string> {
  await app.inject({ method: 'POST', url: '/api/onboarding/create', payload: { username, password } });
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });
  return login.cookies[0]!.name + '=' + login.cookies[0]!.value;
}

async function createAccount(name: string, openingBalance: string, openingDate: string, extra: object = {}): Promise<number> {
  const res = await app.inject({
    method: 'POST', url: '/api/accounts', headers: { cookie },
    payload: { name, type: 'checking', currency: 'EUR', openingBalance, openingDate, ...extra },
  });
  return res.json().account.id;
}

async function addTx(accountId: number, date: string, amount: string): Promise<void> {
  const res = await app.inject({
    method: 'POST', url: '/api/transactions', headers: { cookie },
    payload: { accountId, date, amount, rawLabel: `tx ${date} ${amount}` },
  });
  expect(res.statusCode).toBe(201);
}

async function accountRow(id: number): Promise<{ openingDate: string; openingBalance: string; currentBalance: string; transactionCount: number; countedTransactionCount: number }> {
  const res = await app.inject({ method: 'GET', url: '/api/accounts', headers: { cookie } });
  return res.json().accounts.find((a: { id: number }) => a.id === id);
}

function extend(id: number, payload: object = {}) {
  return app.inject({ method: 'POST', url: `/api/accounts/${id}/extend-history`, headers: { cookie }, payload });
}

describe.skipIf(!RUN)('POST /api/accounts/:id/extend-history', () => {
  beforeAll(async () => {
    const { buildApp } = await import('./helpers/build-app.js');
    app = await buildApp();
    cookie = await setupUser('extend-history-user', 'extend-history-1234');
  });

  afterAll(async () => { await app.close(); });

  it('moves the opening date back and keeps today\'s balance', async () => {
    // Opened in 2023 at 1000.00; 2020 statements imported afterwards.
    const id = await createAccount('ExtendMain', '1000.00', '2023-07-03');
    await addTx(id, '2020-01-02', '-19.90');
    await addTx(id, '2020-06-15', '2104.42');
    await addTx(id, '2023-07-03', '-50.00');
    await addTx(id, '2024-01-10', '25.00');
    const before = await accountRow(id);
    expect(before.currentBalance).toBe('975.00');
    expect(before.transactionCount - before.countedTransactionCount).toBe(2);

    const dry = await extend(id, { dryRun: true });
    expect(dry.statusCode).toBe(200);
    expect(dry.json().preview).toEqual({
      previousOpeningDate: '2023-07-03',
      previousOpeningBalance: '1000.00',
      openingDate: '2020-01-02',
      openingBalance: '-1084.52',
      transactionCount: 2,
    });
    expect((await accountRow(id)).openingDate).toBe('2023-07-03');

    const res = await extend(id);
    expect(res.statusCode).toBe(200);
    expect(res.json().applied).toBe(true);
    const after = await accountRow(id);
    expect(after.openingDate).toBe('2020-01-02');
    expect(after.openingBalance).toBe('-1084.52');
    expect(after.currentBalance).toBe('975.00');
    expect(after.countedTransactionCount).toBe(after.transactionCount);

    // The timeseries now starts in 2020 and still ends on today's balance.
    const ts = await app.inject({ method: 'GET', url: '/api/reports/timeseries?granularity=day', headers: { cookie } });
    const pts = ts.json().points.filter((p: { account_id: number }) => p.account_id === id);
    expect(pts[0].bucket).toBe('2020-01-02');
    expect(pts[0].cumulative).toBe('-1104.42');
    expect(pts.find((p: { bucket: string }) => p.bucket === '2023-07-03').cumulative).toBe('950.00');
    expect(pts.at(-1).cumulative).toBe('975.00');
  });

  it('409 when nothing is dated before the opening date', async () => {
    const id = await createAccount('ExtendNothing', '10.00', '2023-01-01');
    await addTx(id, '2023-02-01', '-1.00');
    const res = await extend(id);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/no transactions before/);
  });

  it('409 on an account with a lock period', async () => {
    const id = await createAccount('ExtendLocked', '10.00', '2023-01-01', { lockYears: 5 });
    await addTx(id, '2022-02-01', '-1.00');
    const res = await extend(id);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/locked account/);
    expect((await accountRow(id)).openingDate).toBe('2023-01-01');
  });

  it('404 on an unknown account', async () => {
    expect((await extend(999999)).statusCode).toBe(404);
  });

  it('400 on unexpected body fields', async () => {
    const id = await createAccount('ExtendBadBody', '0.00', '2023-01-01');
    expect((await extend(id, { openingDate: '2019-01-01' })).statusCode).toBe(400);
  });
});
