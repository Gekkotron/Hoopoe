// requires Postgres — run with RUN_DB_TESTS=1
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { generateKeyPairSync } from 'node:crypto';
import { __setEbFetchForTests } from '../src/services/enable-banking/client.js';

const RUN = !!process.env.RUN_DB_TESTS;

let app: FastifyInstance;

async function setupUser(username: string, password: string): Promise<string> {
  await app.inject({
    method: 'POST', url: '/api/onboarding/create',
    payload: { username, password },
  });
  const login = await app.inject({
    method: 'POST', url: '/api/auth/login',
    payload: { username, password },
  });
  return login.cookies[0]!.name + '=' + login.cookies[0]!.value;
}

async function createAccount(
  cookie: string, name: string, currency: string, opening = '0',
  openingDate = '2025-01-01',
): Promise<number> {
  const res = await app.inject({
    method: 'POST', url: '/api/accounts',
    headers: { cookie },
    payload: {
      name, type: 'checking', currency,
      openingBalance: opening, openingDate,
    },
  });
  return res.json().account.id;
}

describe.skipIf(!RUN)('POST /api/accounts/:sourceId/merge — validation', () => {
  let cookie: string;
  let srcEur: number;
  let tgtEur: number;
  let usd: number;

  beforeAll(async () => {
    const { buildApp } = await import('./helpers/build-app.js');
    app = await buildApp();
    cookie = await setupUser('merge-val-user', 'merge-val-1234');
    srcEur = await createAccount(cookie, 'MergeValSrcEUR', 'EUR');
    tgtEur = await createAccount(cookie, 'MergeValTgtEUR', 'EUR');
    usd = await createAccount(cookie, 'MergeValUSD', 'USD');
  });

  afterAll(async () => { await app.close(); });

  it('404 on unknown source', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/accounts/999999/merge',
      headers: { cookie }, payload: { targetId: tgtEur },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toMatch(/source not found/);
  });

  it('404 on unknown target', async () => {
    const res = await app.inject({
      method: 'POST', url: `/api/accounts/${srcEur}/merge`,
      headers: { cookie }, payload: { targetId: 999999 },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toMatch(/target not found/);
  });

  it('400 when source and target are the same', async () => {
    const res = await app.inject({
      method: 'POST', url: `/api/accounts/${srcEur}/merge`,
      headers: { cookie }, payload: { targetId: srcEur },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/must differ/);
  });

  it('400 on currency mismatch (EUR -> USD)', async () => {
    const res = await app.inject({
      method: 'POST', url: `/api/accounts/${srcEur}/merge`,
      headers: { cookie }, payload: { targetId: usd },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/currency mismatch/);
    expect(res.json().sourceCurrency).toBe('EUR');
    expect(res.json().targetCurrency).toBe('USD');
  });

  it('409 on opening_date mismatch, and gap-dated transactions are not moved', async () => {
    const { db } = await import('../src/db/client.js');
    const { transactions } = await import('../src/db/schema.js');
    const { eq } = await import('drizzle-orm');

    const early = await createAccount(cookie, 'EarlySrc', 'EUR', '0', '2020-01-01');
    const late = await createAccount(cookie, 'LateTgt', 'EUR', '0', '2023-01-01');

    // Post a transaction in the gap (before target.opening_date).
    const txRes = await app.inject({
      method: 'POST', url: '/api/transactions',
      headers: { cookie },
      payload: { accountId: early, date: '2021-06-15', amount: '-42.00', rawLabel: 'gap' },
    });
    expect(txRes.statusCode).toBe(201);

    const res = await app.inject({
      method: 'POST', url: `/api/accounts/${early}/merge`,
      headers: { cookie }, payload: { targetId: late },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/opening date mismatch/);
    expect(res.json().sourceOpeningDate).toBe('2020-01-01');
    expect(res.json().targetOpeningDate).toBe('2023-01-01');

    // Merge refused → the gap transaction is still on the source account.
    const stillOnSource = await db.select().from(transactions).where(eq(transactions.accountId, early));
    expect(stillOnSource.length).toBe(1);
    expect(stillOnSource[0]?.rawLabel).toBe('gap');
  });

  it('404 when trying to merge another users account (non-enumeration)', async () => {
    const other = await setupUser('merge-val-other', 'merge-val-1234');
    const foreignSrc = await createAccount(other, 'ForeignSrc', 'EUR');
    const res = await app.inject({
      method: 'POST', url: `/api/accounts/${foreignSrc}/merge`,
      headers: { cookie }, payload: { targetId: tgtEur },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toMatch(/source not found/);
  });

  it('200 on valid same-currency merge (validation-only path returns null merged)', async () => {
    // In Task 2+ this same call would return counts; the validation-only
    // path is superseded once the pipeline lands. Keeping the test wired
    // through the same describe would leak state from earlier cases.
    // Task 2's dedicated pipeline describe below has its own beforeAll,
    // so nothing to assert here beyond 200.
    const scratch = await createAccount(cookie, 'MergeValScratch', 'EUR');
    const res = await app.inject({
      method: 'POST', url: `/api/accounts/${scratch}/merge`,
      headers: { cookie }, payload: { targetId: tgtEur },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
    // After Task 2, this returns merged counts (not null). We keep the loose
    // assertion so validation tests remain green through the pipeline landing.
    expect(res.json()).toHaveProperty('merged');
  });
});

describe.skipIf(!RUN)('POST /api/accounts/:sourceId/merge — transactions pipeline', () => {
  let cookie: string;

  beforeAll(async () => {
    const { buildApp } = await import('./helpers/build-app.js');
    app = await buildApp();
    cookie = await setupUser('merge-tx-user', 'merge-tx-1234');
  });

  afterAll(async () => { await app.close(); });

  async function postTx(
    accountId: number, date: string, amount: string,
    rawLabel: string, extra: Record<string, unknown> = {},
  ): Promise<number> {
    const res = await app.inject({
      method: 'POST', url: '/api/transactions',
      headers: { cookie },
      payload: { accountId, date, amount, rawLabel, ...extra },
    });
    if (res.statusCode !== 201) {
      throw new Error(`create tx failed ${res.statusCode}: ${res.body}`);
    }
    return res.json().transaction.id;
  }

  it('moves all transactions from source to target (happy path)', async () => {
    const src = await createAccount(cookie, 'TxSrc', 'EUR', '100');
    const tgt = await createAccount(cookie, 'TxTgt', 'EUR', '50');
    await postTx(src, '2026-06-01', '-10.00', 'a');
    await postTx(src, '2026-06-02', '-20.00', 'b');
    await postTx(src, '2026-06-03', '-30.00', 'c');
    await postTx(tgt, '2026-05-01', '5.00', 'x');
    await postTx(tgt, '2026-05-02', '6.00', 'y');

    const res = await app.inject({
      method: 'POST', url: `/api/accounts/${src}/merge`,
      headers: { cookie }, payload: { targetId: tgt },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().merged.transactionsMoved).toBe(3);
    expect(res.json().merged.dedupCollisionsDropped).toBe(0);

    const { db } = await import('../src/db/client.js');
    const { transactions } = await import('../src/db/schema.js');
    const { eq } = await import('drizzle-orm');
    const targetTxs = await db.select().from(transactions).where(eq(transactions.accountId, tgt));
    expect(targetTxs.length).toBe(5);
  });

  it('drops source transactions that collide by dedup_key with the target', async () => {
    const src = await createAccount(cookie, 'DedupSrc', 'EUR');
    const tgt = await createAccount(cookie, 'DedupTgt', 'EUR');
    await postTx(src, '2026-06-10', '-42.00', 'dupe');
    await postTx(tgt, '2026-06-10', '-42.00', 'dupe');
    await postTx(src, '2026-06-11', '-7.00', 'unique');

    const res = await app.inject({
      method: 'POST', url: `/api/accounts/${src}/merge`,
      headers: { cookie }, payload: { targetId: tgt },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().merged.dedupCollisionsDropped).toBe(1);
    expect(res.json().merged.transactionsMoved).toBe(1);

    const { db } = await import('../src/db/client.js');
    const { transactions } = await import('../src/db/schema.js');
    const { eq } = await import('drizzle-orm');
    const targetTxs = await db.select().from(transactions).where(eq(transactions.accountId, tgt));
    expect(targetTxs.length).toBe(2);
  });

  it('preserves source lock_years by promoting it to per-row before the move', async () => {
    const { db } = await import('../src/db/client.js');
    const { accounts, transactions } = await import('../src/db/schema.js');
    const { eq } = await import('drizzle-orm');

    const src = await createAccount(cookie, 'LockSrc', 'EUR');
    const tgt = await createAccount(cookie, 'LockTgt', 'EUR');
    await db.update(accounts).set({ lockYears: 5 }).where(eq(accounts.id, src));
    await postTx(src, '2026-07-01', '-1.00', 'nolock');

    await app.inject({
      method: 'POST', url: `/api/accounts/${src}/merge`,
      headers: { cookie }, payload: { targetId: tgt },
    });

    const [tx] = await db
      .select()
      .from(transactions)
      .where(eq(transactions.accountId, tgt));
    expect(tx?.lockYears).toBe(5);
  });
});

describe.skipIf(!RUN)('POST /api/accounts/:sourceId/merge — side tables + finalize', () => {
  let cookie: string;

  beforeAll(async () => {
    const { buildApp } = await import('./helpers/build-app.js');
    app = await buildApp();
    cookie = await setupUser('merge-side-user', 'merge-side-1234');
  });

  afterAll(async () => { await app.close(); });

  async function postTx(
    accountId: number, date: string, amount: string,
    rawLabel: string, extra: Record<string, unknown> = {},
  ): Promise<number> {
    const res = await app.inject({
      method: 'POST', url: '/api/transactions',
      headers: { cookie },
      payload: { accountId, date, amount, rawLabel, ...extra },
    });
    if (res.statusCode !== 201) {
      throw new Error(`create tx failed ${res.statusCode}: ${res.body}`);
    }
    return res.json().transaction.id;
  }

  it('collapses transfer groups whose legs are now all on target', async () => {
    const { db } = await import('../src/db/client.js');
    const { transactions } = await import('../src/db/schema.js');
    const { eq, inArray } = await import('drizzle-orm');

    const src = await createAccount(cookie, 'XferSrc', 'EUR');
    const tgt = await createAccount(cookie, 'XferTgt', 'EUR');
    const legA = await postTx(src, '2026-06-01', '-100.00', 'xferA');
    const legB = await postTx(tgt, '2026-06-01', '100.00', 'xferB');
    const groupId = '11111111-1111-1111-1111-111111111111';
    await db.update(transactions)
      .set({ transferGroupId: groupId })
      .where(inArray(transactions.id, [legA, legB]));

    const res = await app.inject({
      method: 'POST', url: `/api/accounts/${src}/merge`,
      headers: { cookie }, payload: { targetId: tgt },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().merged.transferGroupsCollapsed).toBe(1);

    const rows = await db.select().from(transactions).where(eq(transactions.accountId, tgt));
    expect(rows.every((r) => r.transferGroupId === null)).toBe(true);
  });

  it('repoints filename patterns, checkpoints, budgets, imports, templates', async () => {
    const { db } = await import('../src/db/client.js');
    const {
      accountFilenamePatterns, balanceCheckpoints, categoryBudgets, categories,
      fileImports, pdfStatementTemplates,
    } = await import('../src/db/schema.js');
    const { eq } = await import('drizzle-orm');

    const src = await createAccount(cookie, 'SideSrc', 'EUR');
    const tgt = await createAccount(cookie, 'SideTgt', 'EUR');

    const { users } = await import('../src/db/schema.js');
    const [u] = await db.select().from(users).where(eq(users.username, 'merge-side-user'));
    const uid = u!.id;

    await db.insert(accountFilenamePatterns).values({
      userId: uid, pattern: 'side-*.ofx', accountId: src, priority: 0,
    });
    await db.insert(balanceCheckpoints).values({
      userId: uid, accountId: src, checkpointDate: '2026-04-01', expectedAmount: '10.00',
    });
    const [cat] = await db.insert(categories).values({
      userId: uid, name: 'SideBudgetCat', kind: 'expense',
    }).returning();
    await db.insert(categoryBudgets).values({
      userId: uid, categoryId: cat.id, monthlyLimit: '100.00',
      currency: 'EUR', period: 'monthly', accountId: src,
    });
    await db.insert(fileImports).values({
      userId: uid, filename: 'side.ofx', accountId: src, format: 'ofx',
      totalLines: 0, insertedCount: 0, dedupSkipped: 0,
    });
    await db.insert(pdfStatementTemplates).values({
      userId: uid, accountId: src, fingerprint: 'side-fp', label: 'side',
      zones: {}, source: 'interactive',
    });

    const res = await app.inject({
      method: 'POST', url: `/api/accounts/${src}/merge`,
      headers: { cookie }, payload: { targetId: tgt },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().merged.patternsMoved).toBe(1);
    expect(res.json().merged.checkpointsMoved).toBe(1);
    expect(res.json().merged.budgetsMoved).toBe(1);
    expect(res.json().merged.importsMoved).toBe(1);
    expect(res.json().merged.templatesMoved).toBe(1);

    const pats = await db.select().from(accountFilenamePatterns).where(eq(accountFilenamePatterns.accountId, tgt));
    expect(pats.length).toBe(1);
    const cps = await db.select().from(balanceCheckpoints).where(eq(balanceCheckpoints.accountId, tgt));
    expect(cps.length).toBe(1);
    const buds = await db.select().from(categoryBudgets).where(eq(categoryBudgets.accountId, tgt));
    expect(buds.length).toBe(1);
    const imps = await db.select().from(fileImports).where(eq(fileImports.accountId, tgt));
    expect(imps.length).toBe(1);
    const tpls = await db.select().from(pdfStatementTemplates).where(eq(pdfStatementTemplates.accountId, tgt));
    expect(tpls.length).toBe(1);
  });

  it('sums opening_balance onto target and deletes the source', async () => {
    const src = await createAccount(cookie, 'OpBalSrc', 'EUR', '100.00');
    const tgt = await createAccount(cookie, 'OpBalTgt', 'EUR', '50.00');

    const res = await app.inject({
      method: 'POST', url: `/api/accounts/${src}/merge`,
      headers: { cookie }, payload: { targetId: tgt },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().merged.openingBalanceAdded).toBe('100.00');

    const tgtRes = await app.inject({
      method: 'GET', url: `/api/accounts/${tgt}`,
      headers: { cookie },
    });
    expect(tgtRes.json().account.openingBalance).toBe('150.00');

    const srcRes = await app.inject({
      method: 'GET', url: `/api/accounts/${src}`,
      headers: { cookie },
    });
    expect(srcRes.statusCode).toBe(404);
  });
});

describe.skipIf(!RUN)('POST /api/accounts/:sourceId/merge — bank sync + dedup keys', () => {
  let cookie: string;
  let uid: number;

  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
  const BANK_FIXTURE = {
    transactions: [
      {
        entry_reference: 'MERGE-REF-1',
        transaction_amount: { currency: 'EUR', amount: '25.30' },
        credit_debit_indicator: 'DBIT',
        status: 'BOOK',
        booking_date: '2026-07-10',
        remittance_information: ['CARTE CARREFOUR'],
      },
      {
        entry_reference: 'MERGE-REF-2',
        transaction_amount: { currency: 'EUR', amount: '1800.00' },
        credit_debit_indicator: 'CRDT',
        status: 'BOOK',
        booking_date: '2026-07-01',
        debtor: { name: 'EMPLOYEUR SA' },
      },
    ],
    continuation_key: null,
  };

  beforeAll(async () => {
    const { buildApp } = await import('./helpers/build-app.js');
    app = await buildApp();
    cookie = await setupUser('merge-sync-user', 'merge-sync-1234');
    const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    uid = me.json().user.id;
  });

  afterAll(async () => {
    __setEbFetchForTests(null);
    // User-scoped: the CI database is shared across suites.
    const { db } = await import('../src/db/client.js');
    const { bankConnections, bankSyncCredentials } = await import('../src/db/schema.js');
    const { eq } = await import('drizzle-orm');
    await db.delete(bankConnections).where(eq(bankConnections.userId, uid));
    await db.delete(bankSyncCredentials).where(eq(bankSyncCredentials.userId, uid));
    await app.close();
  });

  async function sync(connectionId: number) {
    __setEbFetchForTests((async (url: unknown) => {
      if (!String(url).includes('/transactions')) throw new Error(`unexpected EB call: ${String(url)}`);
      return new Response(JSON.stringify(BANK_FIXTURE), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch);
    const res = await app.inject({
      method: 'POST', url: '/api/bank-sync/sync',
      headers: { cookie }, payload: { connectionId },
    });
    expect(res.statusCode).toBe(200);
    return res.json().results[0].accounts[0];
  }

  it('repoints the bank-sync mapping to the target, and the next sync lands there', async () => {
    const { db } = await import('../src/db/client.js');
    const { bankConnections, bankConnectionAccounts, transactions } = await import('../src/db/schema.js');
    const { eq } = await import('drizzle-orm');
    const { setCredentials } = await import('../src/domain/bank-sync/store.js');
    await setCredentials(uid, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', PEM);

    const src = await createAccount(cookie, 'SyncSrc', 'EUR');
    const tgt = await createAccount(cookie, 'SyncTgt', 'EUR');
    const [conn] = await db.insert(bankConnections).values({
      userId: uid, sessionId: 'merge-sess', aspspName: 'CIC', validUntil: '2099-01-01',
    }).returning();
    await db.insert(bankConnectionAccounts).values({
      connectionId: conn!.id, bankAccountUid: 'merge-uid', iban: 'FR761111', accountId: src,
    });

    expect(await sync(conn!.id)).toMatchObject({ accountId: src, imported: 2 });

    const res = await app.inject({
      method: 'POST', url: `/api/accounts/${src}/merge`,
      headers: { cookie }, payload: { targetId: tgt },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().merged.bankMappingsMoved).toBe(1);

    const [bca] = await db.select().from(bankConnectionAccounts)
      .where(eq(bankConnectionAccounts.connectionId, conn!.id));
    expect(bca!.accountId).toBe(tgt);

    // Sync still targets the merged account, and the moved rows dedup.
    expect(await sync(conn!.id)).toMatchObject({
      accountId: tgt, imported: 0, dedupSkipped: 2, skipped: null,
    });
    const rows = await db.select().from(transactions).where(eq(transactions.accountId, tgt));
    expect(rows).toHaveLength(2);
  });

  it('re-keys moved rows for the target account, keeping each occurrence', async () => {
    const { db } = await import('../src/db/client.js');
    const { transactions } = await import('../src/db/schema.js');
    const { eq } = await import('drizzle-orm');
    const { computeDedupKey } = await import('../src/domain/imports/dedup.js');

    const src = await createAccount(cookie, 'KeySrc', 'EUR');
    const tgt = await createAccount(cookie, 'KeyTgt', 'EUR');
    const post = (accountId: number, date: string, amount: string, rawLabel: string, force = false) =>
      app.inject({
        method: 'POST', url: '/api/transactions',
        headers: { cookie }, payload: { accountId, date, amount, rawLabel, force },
      });
    // Two identical coffees: #1 and, via "add anyway", #2.
    expect((await post(src, '2026-08-01', '-3.00', 'Cafe')).statusCode).toBe(201);
    expect((await post(src, '2026-08-01', '-3.00', 'Cafe', true)).statusCode).toBe(201);
    expect((await post(src, '2026-08-02', '-900.00', 'Loyer')).statusCode).toBe(201);
    expect((await post(tgt, '2026-08-03', '-12.00', 'Cinema')).statusCode).toBe(201);

    const res = await app.inject({
      method: 'POST', url: `/api/accounts/${src}/merge`,
      headers: { cookie }, payload: { targetId: tgt },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().merged.transactionsMoved).toBe(3);

    const rows = await db.select().from(transactions).where(eq(transactions.accountId, tgt));
    const keys = rows.map((r) => r.dedupKey).sort();
    const want = (date: string, amount: string, label: string, n: number) =>
      computeDedupKey({ accountId: tgt, date, amount, normalizedLabel: label }, n);
    const cafe = rows.find((r) => r.rawLabel === 'Cafe')!.normalizedLabel;
    const loyer = rows.find((r) => r.rawLabel === 'Loyer')!.normalizedLabel;
    const cinema = rows.find((r) => r.rawLabel === 'Cinema')!.normalizedLabel;
    expect(keys).toEqual([
      want('2026-08-01', '-3.00', cafe, 1),
      want('2026-08-01', '-3.00', cafe, 2),
      want('2026-08-02', '-900.00', loyer, 1),
      want('2026-08-03', '-12.00', cinema, 1),
    ].sort());

    // Entering a moved row again on the target is caught as a duplicate.
    expect((await post(tgt, '2026-08-02', '-900.00', 'Loyer')).statusCode).toBe(409);
  });
});
