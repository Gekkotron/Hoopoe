import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import type { PgTransaction } from 'drizzle-orm/pg-core';
import { db } from '../db/client.js';
import {
  recurringSeries,
  recurringSeriesTransactions,
  transactions,
} from '../db/schema.js';
import { addDays } from '../domain/transfers/matching.js';
import {
  detectSeries,
  todayIso,
  type DetectedSeries,
  type DetectionInputTx,
} from './recurring-detect-core.js';

// Re-export the pure primitives so callers can pick either entry point:
// this file for the DB-touching wrapper, or `-core.js` for the pure
// algorithm (unit-testable without env / driver).
export {
  detectSeries,
  type DetectionInputTx,
  type DetectedSeries,
} from './recurring-detect-core.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Tx = PgTransaction<any, any, any>;

const LOOKBACK_DAYS = 365;

// Runs detection against the given user's transactions in the last
// LOOKBACK_DAYS days and reconciles the result into recurring_series +
// recurring_series_transactions. Rows in status='confirmed' or
// 'dismissed' keep their status and essentialness — only their stats
// and member set refresh when a matching pattern is still present.
// Rows in status='detected' are rebuilt from scratch each run.
export async function runRecurringDetection(
  tx: Tx,
  userId: number,
  now: Date = new Date(),
): Promise<{ detected: number; refreshed: number }> {
  const cutoff = addDays(todayIso(now), -LOOKBACK_DAYS);

  const rows = await tx
    .select({
      id: transactions.id,
      date: transactions.date,
      amount: transactions.amount,
      rawLabel: transactions.rawLabel,
      categoryId: transactions.categoryId,
      transferGroupId: transactions.transferGroupId,
    })
    .from(transactions)
    .where(and(eq(transactions.userId, userId), gte(transactions.date, cutoff)));

  // Transfer legs are internal movements, not recurring spending.
  const relevant: DetectionInputTx[] = rows
    .filter((r) => !r.transferGroupId)
    .map((r) => ({
      id: r.id,
      date: r.date,
      amount: r.amount,
      rawLabel: r.rawLabel,
      categoryId: r.categoryId,
    }));

  const detected = detectSeries(relevant);

  // Load existing series to preserve user decisions.
  const existing = await tx
    .select()
    .from(recurringSeries)
    .where(eq(recurringSeries.userId, userId));

  const preservedByKey = new Map<string, (typeof existing)[number]>();
  // A 'detected' row is deleted and rebuilt below, but the user can still have
  // tagged it essential / discretionary. Carry that tag over to the rebuilt row.
  const essentialnessByKey = new Map<string, NonNullable<(typeof existing)[number]['essentialness']>>();
  for (const s of existing) {
    if (s.status !== 'detected') {
      preservedByKey.set(`${s.label}|${s.cadenceDays}`, s);
    } else if (s.essentialness) {
      essentialnessByKey.set(`${s.label}|${s.cadenceDays}`, s.essentialness);
    }
  }

  await adoptPreservedLabels(tx, detected, existing, preservedByKey);

  // Drop all detected-status rows (join rows cascade). Preserved rows
  // stay put; they get refreshed below if the detector still sees the
  // same pattern.
  await tx
    .delete(recurringSeries)
    .where(and(eq(recurringSeries.userId, userId), eq(recurringSeries.status, 'detected')));

  // Split the counts up-front from the JS-side preservedByKey map — cheaper
  // than distinguishing INSERT vs. UPDATE from the RETURNING result and
  // keeps the API surface stable for callers.
  let insertedCount = 0;
  let refreshedCount = 0;
  for (const s of detected) {
    if (preservedByKey.has(`${s.label}|${s.cadenceDays}`)) refreshedCount++;
    else insertedCount++;
  }

  if (detected.length === 0) {
    return { detected: insertedCount, refreshed: refreshedCount };
  }

  // Batched write path (perf audit 2026-09-11) — the pre-refactor loop
  // paid 2-3 sequential round-trips per detected series (UPDATE|INSERT
  // + DELETE members + INSERT members). Collapse to 3 statements
  // regardless of detected-series count:
  //   1. One INSERT ... ON CONFLICT (user_id, label, cadence_days)
  //      DO UPDATE that either inserts a fresh 'detected' row or
  //      refreshes the stats on a preserved row (never touches status /
  //      essentialness). RETURNING gives us id + label + cadence_days
  //      so we can map (series → id) without a second SELECT.
  //   2. One DELETE FROM recurring_series_transactions WHERE series_id
  //      IN (...) clears every affected series's prior member set in
  //      one round-trip.
  //   3. One multi-values INSERT INTO recurring_series_transactions
  //      writes every series's fresh member set at once.
  const upserted = await tx
    .insert(recurringSeries)
    .values(detected.map((s) => ({
      userId,
      label: s.label,
      cadenceDays: s.cadenceDays,
      avgAmount: s.avgAmount.toFixed(2),
      amountStddev: s.amountStddev.toFixed(2),
      categoryId: s.categoryId,
      firstSeenAt: s.firstSeenAt,
      lastSeenAt: s.lastSeenAt,
      nextDueAt: s.nextDueAt,
      essentialness: essentialnessByKey.get(`${s.label}|${s.cadenceDays}`) ?? null,
    })))
    .onConflictDoUpdate({
      target: [recurringSeries.userId, recurringSeries.label, recurringSeries.cadenceDays],
      set: {
        avgAmount: sql`excluded.avg_amount`,
        amountStddev: sql`excluded.amount_stddev`,
        categoryId: sql`excluded.category_id`,
        firstSeenAt: sql`excluded.first_seen_at`,
        lastSeenAt: sql`excluded.last_seen_at`,
        nextDueAt: sql`excluded.next_due_at`,
        updatedAt: now,
      },
    })
    .returning({
      id: recurringSeries.id,
      label: recurringSeries.label,
      cadenceDays: recurringSeries.cadenceDays,
    });

  const idByKey = new Map<string, number>();
  for (const r of upserted) {
    idByKey.set(`${r.label}|${r.cadenceDays}`, r.id);
  }

  const affectedIds = upserted.map((r) => r.id);
  if (affectedIds.length > 0) {
    await tx
      .delete(recurringSeriesTransactions)
      .where(inArray(recurringSeriesTransactions.seriesId, affectedIds));
  }

  const memberRows: Array<{ seriesId: number; transactionId: number }> = [];
  for (const s of detected) {
    const seriesId = idByKey.get(`${s.label}|${s.cadenceDays}`);
    if (seriesId == null) continue;
    for (const memberId of s.memberIds) {
      memberRows.push({ seriesId, transactionId: memberId });
    }
  }
  if (memberRows.length > 0) {
    await tx.insert(recurringSeriesTransactions).values(memberRows);
  }

  return { detected: insertedCount, refreshed: refreshedCount };
}

const seriesKey = (s: { label: string; cadenceDays: number }): string => `${s.label}|${s.cadenceDays}`;

// A series' identity is label|cadence and its label is the most frequent raw
// label among its members, so a bank respelling a merchant flips the label and
// the series would come back as a fresh 'detected' row: a dismissed series
// resurfaces, a confirmed one is duplicated. A detected series with no exact
// match therefore takes the label of the confirmed / dismissed series of the
// same cadence that it shares the most member transactions with. Each
// preserved series is adopted at most once (largest overlap first), or the
// ON CONFLICT upsert would touch the same row twice. Mutates `detected`.
async function adoptPreservedLabels<E extends { id: number; label: string; cadenceDays: number; status: string }>(
  tx: Tx,
  detected: DetectedSeries[],
  existing: E[],
  preservedByKey: Map<string, E>,
): Promise<void> {
  const detectedKeys = new Set(detected.map(seriesKey));
  const unmatched = detected.filter((s) => !preservedByKey.has(seriesKey(s)));
  const orphans = existing.filter((s) => s.status !== 'detected' && !detectedKeys.has(seriesKey(s)));
  if (unmatched.length === 0 || orphans.length === 0) return;

  const memberRows = await tx
    .select({
      seriesId: recurringSeriesTransactions.seriesId,
      transactionId: recurringSeriesTransactions.transactionId,
    })
    .from(recurringSeriesTransactions)
    .where(inArray(recurringSeriesTransactions.seriesId, orphans.map((o) => o.id)));
  const membersBySeries = new Map<number, Set<number>>();
  for (const m of memberRows) {
    let set = membersBySeries.get(m.seriesId);
    if (!set) membersBySeries.set(m.seriesId, (set = new Set()));
    set.add(m.transactionId);
  }

  const pairs: Array<{ overlap: number; series: DetectedSeries; orphan: E }> = [];
  for (const s of unmatched) {
    for (const o of orphans) {
      if (o.cadenceDays !== s.cadenceDays) continue;
      const members = membersBySeries.get(o.id);
      if (!members) continue;
      const overlap = s.memberIds.filter((id) => members.has(id)).length;
      if (overlap > 0) pairs.push({ overlap, series: s, orphan: o });
    }
  }
  pairs.sort((a, b) => b.overlap - a.overlap);
  const taken = new Set<DetectedSeries>();
  const adopted = new Set<number>();
  for (const { series, orphan } of pairs) {
    if (taken.has(series) || adopted.has(orphan.id)) continue;
    taken.add(series);
    adopted.add(orphan.id);
    preservedByKey.set(seriesKey(orphan), orphan);
    series.label = orphan.label;
  }
}

// Convenience wrapper for callsites that don't already own a
// transaction (e.g. the /api/recurring/regenerate route).
export async function runRecurringDetectionStandalone(
  userId: number,
  now: Date = new Date(),
): Promise<{ detected: number; refreshed: number }> {
  return db.transaction(async (tx) => runRecurringDetection(tx, userId, now));
}
