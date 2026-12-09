import { and, eq, gte, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { userSettings, accounts, transactions } from '../../db/schema.js';
import { mergeSettings } from '../settings/schema.js';
import { emitNotification } from './emit.js';
import { queueBatched, flushBatch } from './batcher.js';
import { computeEnvelope } from './envelope-check.js';
import { todayLocalIso } from '../../lib/dates.js';
import { toCents } from '../../lib/decimal-cents.js';
import { notificationHookFailuresTotal } from '../../lib/hook-metrics.js';

// Exported for tests that need to spy on the per-batch prefs load and
// assert it fires exactly once. Runtime callers always go through the
// hooks below, never here directly.
export async function loadPrefs(userId: number) {
  const [row] = await db.select({ settings: userSettings.settings })
    .from(userSettings).where(eq(userSettings.userId, userId));
  return mergeSettings(row?.settings ?? {}).notifications;
}

// Best-effort logging for the two hook entry points below — never let a
// broken hook throw into the caller. Bumps a Prometheus counter labeled by
// the hook name so a silent-failure regression shows up on the scrape
// target, and logs at warn level (the previous console.error looked like
// a hard error in log dashboards even though every branch below is best-
// effort by design).
function reportHookError(where: string, err: unknown): void {
  try {
    notificationHookFailuresTotal.inc({ hook: where });
    console.warn(`[notifications:hooks] ${where} failed`, err);
  } catch {
    // Never let logging itself throw.
  }
}

// Current balance for an account: opening_balance + SUM(amount) for every
// transaction on/after opening_date — the same aggregate GET /api/accounts
// uses for `current_balance`. Called after the row(s) that triggered the
// check have already been inserted, so it reflects them. Scoped by BOTH
// accountId and userId — an accountId alone would let a hook compute (and
// then leak into a notification) another user's balance if the caller ever
// passed an accountId that isn't actually owned by userId.
export async function computeCurrentBalance(userId: number, accountId: number): Promise<number> {
  const [account] = await db.select({ openingBalance: accounts.openingBalance, openingDate: accounts.openingDate })
    .from(accounts).where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)));
  if (!account) return 0;
  const [sumRow] = await db.select({ sum: sql<string>`COALESCE(SUM(${transactions.amount}), 0)` })
    .from(transactions)
    .where(and(
      eq(transactions.accountId, accountId),
      eq(transactions.userId, userId),
      gte(transactions.date, account.openingDate),
    ));
  // Add in integer cents and convert once, so 0.10 + 0.20 is 0.3 and not
  // 0.30000000000000004.
  const cents = toCents(account.openingBalance) + toCents(sumRow?.sum ?? '0');
  return Number(cents) / 100;
}

// Debits and credits batch separately so a big_transaction summary is never
// a meaningless sum of outgoing and incoming money — the batcher reads the
// direction off the (signed) amounts it receives.
function btBatchKey(accountId: number, amount: number): string {
  return `bt:${accountId}:${amount < 0 ? 'debit' : 'credit'}`;
}

// Best-effort by design: a broken notification check must never affect the
// transaction insert it's attached to (the row is already committed by the
// time this runs). Any failure here is logged and swallowed, never thrown.
export async function afterTransactionInserted(userId: number, tx: {
  id: number; accountId: number; amount: number; merchant: string | null; categoryId: number | null;
  newBalance: number;
}): Promise<void> {
  try {
    const prefs = await loadPrefs(userId);

    // big_transaction
    const threshold = prefs.triggers.bigTransaction.thresholds[String(tx.accountId)];
    if (prefs.triggers.bigTransaction.enabled && threshold != null && Math.abs(tx.amount) >= threshold) {
      queueBatched(userId, btBatchKey(tx.accountId, tx.amount), { accountId: tx.accountId, amount: tx.amount });
    }

    // account_low
    const floor = prefs.triggers.accountLow.floors[String(tx.accountId)];
    if (prefs.triggers.accountLow.enabled && floor != null && tx.newBalance < floor) {
      const today = todayLocalIso();
      await emitNotification(userId, 'account_low',
        { kind: 'account_low', accountId: tx.accountId, balance: tx.newBalance, floor },
        { idempotency: `low:${tx.accountId}:${today}` });
    }

    // envelope_exceeded — read current month's envelope spent for tx.categoryId
    if (prefs.triggers.envelopeExceeded.enabled && tx.categoryId != null) {
      const { spent, envelope, month } = await computeEnvelope(userId, tx.categoryId, tx.accountId);
      if (envelope != null && spent > envelope) {
        await emitNotification(userId, 'envelope_exceeded',
          { kind: 'envelope_exceeded', categoryId: tx.categoryId, envelope, spent, month },
          { idempotency: `env:${tx.categoryId}:${month}` });
      }
    }
  } catch (err) {
    reportHookError('afterTransactionInserted', err);
  }
}

// Batched variant of afterTransactionInserted for callers that dispatch
// N transactions at once (imports, bank-sync). Preserves every side effect
// of the per-row version but folds the three expensive per-row queries
// into their batch-wide equivalents:
//   - `loadPrefs` is called once, not N times.
//   - `computeEnvelope` runs at most once per DISTINCT categoryId, not
//     N times — a 500-row import matching 8 categories drops from ~500
//     full budget aggregates to 8.
//   - `emitNotification` for `envelope_exceeded` fires once per distinct
//     over-budget category — the idempotency key `env:catId:month` already
//     dedupes at the notification layer, so the per-row loop was
//     re-computing state only to hit an idempotency short-circuit.
// `account_low` fires at most once per batch (its idempotency key is
// per-day, and `newBalance` is a single post-commit snapshot for the whole
// batch). `big_transaction` still queues per matching row via the
// batcher's own aggregator.
export async function afterTransactionsBatchInserted(
  userId: number,
  batch: {
    accountId: number;
    newBalance: number;
    transactions: Array<{ id: number; amount: number; merchant: string | null; categoryId: number | null }>;
  },
): Promise<void> {
  if (batch.transactions.length === 0) return;
  try {
    const prefs = await loadPrefs(userId);
    const { accountId, newBalance, transactions: txs } = batch;

    // big_transaction — one queue-append per matching row (dedup happens
    // in the batcher, not here).
    const btThreshold = prefs.triggers.bigTransaction.thresholds[String(accountId)];
    if (prefs.triggers.bigTransaction.enabled && btThreshold != null) {
      for (const t of txs) {
        if (Math.abs(t.amount) >= btThreshold) {
          queueBatched(userId, btBatchKey(accountId, t.amount), { accountId, amount: t.amount });
        }
      }
    }

    // account_low — the newBalance snapshot is a single post-commit value
    // for the whole batch, and the notification's idempotency key is per
    // (accountId, day), so at most one emit per batch, not per row.
    const floor = prefs.triggers.accountLow.floors[String(accountId)];
    if (prefs.triggers.accountLow.enabled && floor != null && newBalance < floor) {
      const today = todayLocalIso();
      await emitNotification(userId, 'account_low',
        { kind: 'account_low', accountId, balance: newBalance, floor },
        { idempotency: `low:${accountId}:${today}` });
    }

    // envelope_exceeded — compute once per distinct categoryId in the
    // batch, emit at most once per over-budget category (idempotency is
    // `env:catId:month`).
    if (prefs.triggers.envelopeExceeded.enabled) {
      const catIds = new Set<number>();
      for (const t of txs) if (t.categoryId != null) catIds.add(t.categoryId);
      for (const categoryId of catIds) {
        const { spent, envelope, month } = await computeEnvelope(userId, categoryId, accountId);
        if (envelope != null && spent > envelope) {
          await emitNotification(userId, 'envelope_exceeded',
            { kind: 'envelope_exceeded', categoryId, envelope, spent, month },
            { idempotency: `env:${categoryId}:${month}` });
        }
      }
    }
  } catch (err) {
    reportHookError('afterTransactionsBatchInserted', err);
  }
}

// Best-effort by design — see afterTransactionInserted above. A hook
// failure here must never look like a sync failure to the caller (bank-sync
// dispatches this from inside its own EnableBankingError catch block; if
// this threw, it would be mistaken for a sync error there).
export async function afterBankSyncCompleted(userId: number, accountId: number, ok: boolean, reason?: string): Promise<void> {
  try {
    const prefs = await loadPrefs(userId);
    const today = todayLocalIso();
    if (!ok && prefs.triggers.bankSyncFailed.enabled) {
      await emitNotification(userId, 'bank_sync_failed',
        { kind: 'bank_sync_failed', accountId, reason: reason ?? 'unknown' },
        { idempotency: `sync:${accountId}:${today}` });
    }
    // At end of sync, force-flush any accumulated big_transaction batches for accounts in this sync.
    await flushBatch(userId, btBatchKey(accountId, -1));
    await flushBatch(userId, btBatchKey(accountId, 1));
  } catch (err) {
    reportHookError('afterBankSyncCompleted', err);
  }
}
