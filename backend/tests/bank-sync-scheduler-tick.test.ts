// requires Postgres or PGlite — run with RUN_DB_TESTS=1
// (optionally DB_DRIVER=pglite for the embedded driver).
//
// Drives one real tick of startBankSyncScheduler: a user whose stored
// credentials fail to decrypt must not stop another user's sync, and the
// tick must still reach its end (markDirty after rows were imported).
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { generateKeyPairSync } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { __setEbFetchForTests } from '../src/services/enable-banking/client.js';

const markDirty = vi.hoisted(() => vi.fn());
vi.mock('../src/db/snapshotScheduler.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/db/snapshotScheduler.js')>()),
  markDirty,
}));

const RUN = !!process.env.RUN_DB_TESTS;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const APP_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const BOOT_DELAY_MS = 5 * 60_000;

const OK_TRANSACTIONS = {
  transactions: [
    {
      entry_reference: 'SCHED-REF-1',
      transaction_amount: { currency: 'EUR', amount: '12.50' },
      credit_debit_indicator: 'DBIT',
      status: 'BOOK',
      booking_date: '2026-11-30',
      remittance_information: ['CARTE SCHEDULER TICK'],
    },
  ],
  continuation_key: null,
};

let brokenUid: number;
let okUid: number;
let okAccountId: number;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let schema: any;

describe.skipIf(!RUN)('startBankSyncScheduler tick', () => {
  beforeAll(async () => {
    ({ db } = await import('../src/db/client.js'));
    schema = await import('../src/db/schema.js');
    const { seedUser } = await import('./helpers/seedUser.js');
    const { setCredentials } = await import('../src/domain/bank-sync/store.js');
    const { bankSyncKey, encryptPrivateKey } = await import('../src/domain/bank-sync/crypto.js');
    const { env } = await import('../src/env.js');

    brokenUid = await seedUser();
    okUid = await seedUser();

    // Ciphertext bound to another user id: getCredentials(brokenUid) throws
    // on the GCM auth check, the same way a row copied between users would.
    await db.insert(schema.bankSyncCredentials).values({
      userId: brokenUid,
      applicationId: APP_ID,
      privateKeyEncrypted: encryptPrivateKey(bankSyncKey(env.SESSION_SECRET), okUid, PEM),
    });

    await setCredentials(okUid, APP_ID, PEM);
    const [acc] = await db
      .insert(schema.accounts)
      .values({ userId: okUid, name: 'SCHED-OK', type: 'checking', openingDate: '2025-01-01' })
      .returning();
    okAccountId = acc.id;
    const [conn] = await db
      .insert(schema.bankConnections)
      .values({ userId: okUid, sessionId: 'sess-sched', aspspName: 'CIC', validUntil: '2099-01-01' })
      .returning();
    await db
      .insert(schema.bankConnectionAccounts)
      .values({ connectionId: conn.id, bankAccountUid: 'uid-sched-ok', accountId: okAccountId });

    // The CI database is shared across files, so other users' leftover
    // connections may be synced by the same tick: answer them with nothing.
    __setEbFetchForTests((async (url: unknown) => {
      const body = String(url).includes('/accounts/uid-sched-ok/transactions')
        ? OK_TRANSACTIONS
        : { transactions: [], continuation_key: null };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch);
  });

  afterAll(async () => {
    __setEbFetchForTests(null);
    vi.useRealTimers();
    // User-scoped: cascades to credentials, connections, accounts and rows.
    await db.delete(schema.users).where(inArray(schema.users.id, [brokenUid, okUid]));
  });

  it("logs one user's failure and still syncs the other users", async () => {
    const { env } = await import('../src/env.js');
    const { startBankSyncScheduler } = await import('../src/domain/imports/bank-sync.js');

    const log = { info: vi.fn(), error: vi.fn() };
    let onClose: (() => Promise<void>) | undefined;
    const app = {
      log,
      addHook: (_name: string, fn: () => Promise<void>) => {
        onClose = fn;
      },
    } as unknown as FastifyInstance;

    // The scheduler is a no-op under NODE_ENV=test; lift the guard only for
    // the call that reads it.
    const saved = { NODE_ENV: env.NODE_ENV, BANK_SYNC_AUTO: env.BANK_SYNC_AUTO };
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
    try {
      env.NODE_ENV = 'development';
      env.BANK_SYNC_AUTO = true;
      startBankSyncScheduler(app);
    } finally {
      Object.assign(env, saved);
    }
    // Fires the post-boot tick, then hands the DB driver real timers back.
    vi.advanceTimersByTime(BOOT_DELAY_MS);
    vi.useRealTimers();

    // markDirty is the tick's last step, reached only after every user ran.
    await vi.waitFor(() => expect(markDirty).toHaveBeenCalled(), { timeout: 15_000 });
    await onClose?.();

    expect(log.error).toHaveBeenCalledWith(
      { err: expect.any(Error) },
      `[bank-sync] user=${brokenUid} scheduled sync failed`,
    );
    expect(log.error).not.toHaveBeenCalledWith(expect.anything(), '[bank-sync] scheduled sync failed');
    expect(log.info).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^\\[bank-sync\\] user=${okUid} connection=\\d+ \\(CIC\\) status=ok imported=1$`)),
    );

    const rows = await db
      .select()
      .from(schema.transactions)
      .where(eq(schema.transactions.accountId, okAccountId));
    expect(rows).toHaveLength(1);
    expect(rows[0].rawLabel).toBe('CARTE SCHEDULER TICK');
  });
});
