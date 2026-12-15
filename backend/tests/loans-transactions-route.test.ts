// requires a database — locally: DB_DRIVER=pglite RUN_DB_TESTS=1
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import type { FastifyInstance } from 'fastify';

const RUN = !!process.env.RUN_DB_TESTS;

let app: FastifyInstance;
let cookie: string;
let uid: number;
let otherCookie: string;
let otherUid: number;
let accountId: number;
let otherAccountId: number;

// 12 000 € at 0 % over 12 months: 1 000 € on the 5th, Jan → Dec 2026.
const loanBody = (over: Record<string, unknown> = {}) => ({
  name: 'Auto',
  kind: 'auto',
  principal: '12000.00',
  startDate: '2026-01-05',
  annualRate: '0',
  finalPeriod: { solve: 'payment', endDate: '2026-12' },
  ...over,
});

async function createLoan(over: Record<string, unknown> = {}, c = cookie): Promise<number> {
  const res = await app.inject({ method: 'POST', url: '/api/loans', headers: { cookie: c }, payload: loanBody(over) });
  expect(res.statusCode).toBe(201);
  return res.json().loan.id as number;
}

let seq = 0;
async function addTx(date: string, amount: string, label: string, acct = accountId, user = uid): Promise<number> {
  const { db } = await import('../src/db/client.js');
  const { transactions } = await import('../src/db/schema.js');
  seq += 1;
  const [row] = await db.insert(transactions).values({
    userId: user, accountId: acct, date, amount, rawLabel: label,
    normalizedLabel: label.toLowerCase(), dedupKey: `loan-tx-${seq}-${Math.random()}`,
  }).returning({ id: transactions.id });
  return row!.id;
}

const inject = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, c = cookie) =>
  app.inject({ method, url, headers: { cookie: c }, ...(payload !== undefined ? { payload } : {}) });

describe.skipIf(!RUN)('/api/loans/:id/transactions', () => {
  beforeAll(async () => {
    const { buildApp } = await import('./helpers/build-app.js');
    const { seedUserAndCookie, seedAccount } = await import('./helpers/seedUserAndCookie.js');
    app = await buildApp();
    ({ cookie, uid } = await seedUserAndCookie(app));
    ({ cookie: otherCookie, uid: otherUid } = await seedUserAndCookie(app));
    accountId = await seedAccount(uid);
    otherAccountId = await seedAccount(otherUid);
  });

  afterEach(async () => {
    const { db } = await import('../src/db/client.js');
    const { loans, transactions } = await import('../src/db/schema.js');
    const { inArray } = await import('drizzle-orm');
    await db.delete(loans).where(inArray(loans.userId, [uid, otherUid]));
    await db.delete(transactions).where(inArray(transactions.userId, [uid, otherUid]));
  });

  it('starts with no rule and no links', async () => {
    const id = await createLoan();
    const res = await inject('GET', `/api/loans/${id}/transactions`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ match: null, links: [] });
  });

  it('suggests one debit per instalment by account + keyword', async () => {
    const id = await createLoan();
    const jan = await addTx('2026-01-06', '-1000.00', 'PRLV PRET AUTO 01');
    const feb = await addTx('2026-02-04', '-1000.00', 'Prêt auto 02');
    await addTx('2026-03-05', '-1000.00', 'LOYER');
    const res = await inject('POST', `/api/loans/${id}/transactions/suggest`, { accountId, keyword: 'pret auto' });
    expect(res.statusCode).toBe(200);
    expect(res.json().suggestions).toEqual([
      {
        instalmentDate: '2026-01-05', expected: '1000.00',
        transaction: { id: jan, accountId, date: '2026-01-06', amount: '-1000.00', label: 'PRLV PRET AUTO 01' },
      },
      {
        instalmentDate: '2026-02-05', expected: '1000.00',
        transaction: { id: feb, accountId, date: '2026-02-04', amount: '-1000.00', label: 'Prêt auto 02' },
      },
    ]);
  });

  it('associate saves the rule and links the confirmed pairs', async () => {
    const id = await createLoan();
    const jan = await addTx('2026-01-06', '-1000.00', 'PRET AUTO');
    const res = await inject('POST', `/api/loans/${id}/transactions/associate`, {
      accountId, keyword: 'pret auto', links: [{ instalmentDate: '2026-01-05', transactionId: jan }],
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      match: { accountId, keyword: 'pret auto' },
      links: [{
        instalmentDate: '2026-01-05', source: 'auto',
        transaction: { id: jan, accountId, date: '2026-01-06', amount: '-1000.00', label: 'PRET AUTO' },
      }],
    });
    const got = await inject('GET', `/api/loans/${id}/transactions`);
    expect(got.json().links).toHaveLength(1);
    // Already linked: the suggestion list no longer offers it.
    const sug = await inject('POST', `/api/loans/${id}/transactions/suggest`, { accountId, keyword: 'pret auto' });
    expect(sug.json().suggestions).toEqual([]);
  });

  it('associate skips a debit already linked to another loan', async () => {
    const a = await createLoan();
    const b = await createLoan({ name: 'Auto 2' });
    const jan = await addTx('2026-01-06', '-1000.00', 'PRET AUTO');
    const pair = { instalmentDate: '2026-01-05', transactionId: jan };
    await inject('POST', `/api/loans/${a}/transactions/associate`, { accountId, keyword: 'pret', links: [pair] });
    const res = await inject('POST', `/api/loans/${b}/transactions/associate`, { accountId, keyword: 'pret', links: [pair] });
    expect(res.statusCode).toBe(200);
    expect(res.json().links).toEqual([]);
  });

  it('links and unlinks one instalment by hand', async () => {
    const id = await createLoan();
    const rent = await addTx('2026-03-07', '-990.00', 'VIR BANQUE');
    const cands = await inject('GET', `/api/loans/${id}/transactions/candidates?instalmentDate=2026-03-05`);
    expect(cands.statusCode).toBe(200);
    expect(cands.json().candidates.map((t: { id: number }) => t.id)).toEqual([rent]);

    const link = await inject('POST', `/api/loans/${id}/transactions`, { instalmentDate: '2026-03-05', transactionId: rent });
    expect(link.statusCode).toBe(201);
    expect(link.json().link).toMatchObject({ instalmentDate: '2026-03-05', source: 'manual', transaction: { id: rent } });

    const again = await inject('POST', `/api/loans/${id}/transactions`, { instalmentDate: '2026-03-05', transactionId: rent });
    expect(again.statusCode).toBe(409);

    const del = await inject('DELETE', `/api/loans/${id}/transactions/${rent}`);
    expect(del.statusCode).toBe(200);
    expect((await inject('GET', `/api/loans/${id}/transactions`)).json().links).toEqual([]);
    expect((await inject('DELETE', `/api/loans/${id}/transactions/${rent}`)).statusCode).toBe(404);
  });

  it('refuses a date that is not an instalment, a simulation, and foreign ids', async () => {
    const id = await createLoan();
    const sim = await createLoan({ name: 'Sim', isSimulation: true });
    const mine = await addTx('2026-01-05', '-1000.00', 'PRET');
    const theirs = await addTx('2026-01-05', '-1000.00', 'PRET', otherAccountId, otherUid);

    expect((await inject('POST', `/api/loans/${id}/transactions`, { instalmentDate: '2026-01-06', transactionId: mine })).statusCode).toBe(400);
    expect((await inject('POST', `/api/loans/${sim}/transactions`, { instalmentDate: '2026-01-05', transactionId: mine })).statusCode).toBe(400);
    expect((await inject('POST', `/api/loans/${id}/transactions`, { instalmentDate: '2026-01-05', transactionId: theirs })).statusCode).toBe(404);
    expect((await inject('POST', `/api/loans/${id}/transactions/suggest`, { accountId: otherAccountId, keyword: 'pret' })).statusCode).toBe(404);
    expect((await inject('GET', `/api/loans/${id}/transactions`, undefined, otherCookie)).statusCode).toBe(404);
    expect((await inject('POST', `/api/loans/${id}/transactions/suggest`, { accountId, keyword: '' })).statusCode).toBe(400);
  });

  it('editing the terms drops the links whose instalment left the schedule', async () => {
    const id = await createLoan();
    const jan = await addTx('2026-01-06', '-1000.00', 'PRET AUTO');
    const dec = await addTx('2026-12-04', '-1000.00', 'PRET AUTO');
    await inject('POST', `/api/loans/${id}/transactions/associate`, {
      accountId, keyword: 'pret auto',
      links: [{ instalmentDate: '2026-01-05', transactionId: jan }, { instalmentDate: '2026-12-05', transactionId: dec }],
    });

    // Same start date, two months shorter: January stays, December is gone.
    expect((await inject('PUT', `/api/loans/${id}`, loanBody({ finalPeriod: { solve: 'payment', endDate: '2026-10' } }))).statusCode).toBe(200);
    const links = (await inject('GET', `/api/loans/${id}/transactions`)).json().links;
    expect(links.map((l: { transaction: { id: number } }) => l.transaction.id)).toEqual([jan]);

    // New start day: every instalment moves, so no link survives and the
    // January debit is offered again for the new 10th.
    expect((await inject('PUT', `/api/loans/${id}`, loanBody({ startDate: '2026-01-10' }))).statusCode).toBe(200);
    expect((await inject('GET', `/api/loans/${id}/transactions`)).json().links).toEqual([]);
    const sug = await inject('POST', `/api/loans/${id}/transactions/suggest`, { accountId, keyword: 'pret auto' });
    expect(sug.json().suggestions).toMatchObject([
      { instalmentDate: '2026-01-10', transaction: { id: jan } },
      { instalmentDate: '2026-12-10', transaction: { id: dec } },
    ]);
  });

  it('turning a loan into a simulation drops all its links', async () => {
    const id = await createLoan();
    const jan = await addTx('2026-01-05', '-1000.00', 'PRET AUTO');
    await inject('POST', `/api/loans/${id}/transactions`, { instalmentDate: '2026-01-05', transactionId: jan });
    expect((await inject('PUT', `/api/loans/${id}`, loanBody({ isSimulation: true }))).statusCode).toBe(200);
    const { db } = await import('../src/db/client.js');
    const { loanTransactions } = await import('../src/db/schema.js');
    const { eq } = await import('drizzle-orm');
    expect(await db.select().from(loanTransactions).where(eq(loanTransactions.loanId, id))).toEqual([]);
  });

  it('auto-links freshly imported debits by the saved rule, and only those', async () => {
    const { autoLinkLoanTransactions } = await import('../src/domain/loans/links.js');
    const id = await createLoan();
    const jan = await addTx('2026-01-05', '-1000.00', 'PRET AUTO');
    await inject('POST', `/api/loans/${id}/transactions/associate`, { accountId, keyword: 'pret auto', links: [] });

    const feb = await addTx('2026-02-05', '-1000.00', 'PRET AUTO');
    const linked = await autoLinkLoanTransactions(uid, accountId, [feb]);
    expect(linked).toBe(1);
    const links = (await inject('GET', `/api/loans/${id}/transactions`)).json().links;
    // January was not in the batch, so it stays unlinked (a hand unlink must stick).
    expect(links.map((l: { transaction: { id: number } }) => l.transaction.id)).toEqual([feb]);
    expect(jan).toBeGreaterThan(0);
    // Another account's import touches nothing.
    expect(await autoLinkLoanTransactions(uid, otherAccountId, [feb])).toBe(0);
  });

  it('a file import links the new monthly debit to the loan', async () => {
    const id = await createLoan();
    await inject('POST', `/api/loans/${id}/transactions/associate`, { accountId, keyword: 'pret auto', links: [] });
    const FormData = (await import('form-data')).default;
    const form = new FormData();
    form.append('file', Buffer.from('Date;Libellé;Montant\n06/03/2026;PRLV PRET AUTO;-1000,00\n06/03/2026;CAFE;-2,50\n'), {
      filename: 'releve.csv', contentType: 'text/csv',
    });
    const imp = await app.inject({
      method: 'POST', url: `/api/imports?accountId=${accountId}`,
      headers: { cookie, ...form.getHeaders() }, payload: form.getBuffer(),
    });
    expect(imp.statusCode).toBe(201);
    const links = (await inject('GET', `/api/loans/${id}/transactions`)).json().links;
    expect(links).toMatchObject([{ instalmentDate: '2026-03-05', source: 'auto', transaction: { label: 'PRLV PRET AUTO' } }]);
  });
});
