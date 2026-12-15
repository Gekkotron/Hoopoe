import type { ParsedTransaction } from './ofx-parser.js';
import type { EbTransaction } from '../../services/enable-banking/client.js';
import { todayLocalIso } from '../../lib/dates.js';

// Pure normalization from the Enable Banking transaction shape to the row
// shape the OFX parser produces, so bank-sync batches flow through the exact
// same runImport pipeline (dedup, rules, transfer + recurring detection).
// No DB imports here — unit-testable without a driver.

// Overlap re-fetched on every sync. The dedup key absorbs the duplicate rows;
// the overlap exists so a transaction booked late (weekend, card settlement)
// after the previous sync's cutoff is never missed.
const OVERLAP_DAYS = 7;

function firstNonEmpty(...values: Array<string | null | undefined>): string | null {
  for (const v of values) {
    const t = v?.trim();
    if (t) return t;
  }
  return null;
}

// Returns null for rows Hoopoe must not import (pending, unusable date or
// amount) — callers filter those out.
export function normalizeEbTransaction(t: EbTransaction): ParsedTransaction | null {
  // Only booked transactions land in the ledger; PEND rows change amount,
  // date, or vanish entirely before booking.
  if (t.status && t.status !== 'BOOK') return null;

  const date = firstNonEmpty(t.booking_date, t.value_date, t.transaction_date);
  if (!date) return null;

  const rawAmount = Number(t.transaction_amount?.amount);
  if (!Number.isFinite(rawAmount)) return null;

  // ISO 20022 semantics: the indicator carries the direction. Some banks send
  // the amount already signed as well, so apply the sign to the magnitude
  // rather than multiplying (a signed DBIT amount must not flip positive).
  const magnitude = Math.abs(rawAmount);
  let signed: number;
  if (t.credit_debit_indicator === 'DBIT') signed = -magnitude;
  else if (t.credit_debit_indicator === 'CRDT') signed = magnitude;
  else signed = rawAmount;

  const remittance = (t.remittance_information ?? [])
    .map((s) => s?.trim())
    .filter((s): s is string => !!s)
    .join(' ');
  // The counterparty is whoever is on the other side of the movement.
  const counterparty = firstNonEmpty(
    t.credit_debit_indicator === 'CRDT' ? t.debtor?.name : t.creditor?.name,
    t.creditor?.name,
    t.debtor?.name,
  );
  const rawLabel =
    firstNonEmpty(remittance, counterparty, t.bank_transaction_code?.description) ?? 'Transaction';

  return {
    date: date.slice(0, 10),
    amount: signed.toFixed(2),
    rawLabel,
    memo: counterparty && counterparty !== rawLabel ? counterparty : null,
    fitid: firstNonEmpty(t.entry_reference),
  };
}

// date_from for an account's next fetch: last sync minus the overlap window,
// or undefined on first sync (full history the consent allows).
export function syncWindowStart(lastSyncedAt: Date | null): string | undefined {
  if (!lastSyncedAt) return undefined;
  const from = new Date(lastSyncedAt.getTime() - OVERLAP_DAYS * 86_400_000);
  return from.toISOString().slice(0, 10);
}

// date_from for an account's FIRST sync. Dedup keys cannot match across
// sources (the bank's API references differ from file FITIDs/labels for the
// same money), so re-fetching history that file imports already covered
// creates real duplicates. Start the day after the newest existing
// transaction; full history only when the account is empty.
export function firstSyncStart(
  latestTxDate: string | null,
  todayIso: string = todayLocalIso(),
): string | undefined {
  if (!latestTxDate) return undefined;
  const next = new Date(`${latestTxDate.slice(0, 10)}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const from = next.toISOString().slice(0, 10);
  // A newest transaction dated today (or in the future — post-dated rows
  // exist) would push date_from past today, which Enable Banking rejects
  // with a 422. Clamp: same-day rows self-dedup when they came from a
  // previous sync, which is the realistic case.
  return from > todayIso ? todayIso : from;
}

// --- Auto-sync schedule -------------------------------------------------------
// The unattended sync fires at the user-configured local hours
// (settings.bankSyncHours, 1 to 4 a day). Occurrence math is local-time on
// purpose: the deployment targets are a home server and the desktop app,
// where "02:00" means the machine's own clock. Pure and injectable for tests.
// The single-hour helpers are shared with the remote-backup scheduler.

// Most recent moment the schedule fired (hour:00 local) at or before `now`.
export function lastScheduledOccurrence(hour: number, now: Date): Date {
  const occ = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, 0, 0, 0);
  if (occ.getTime() > now.getTime()) occ.setDate(occ.getDate() - 1);
  return occ;
}

// Next moment the schedule will fire strictly after `now`.
export function nextScheduledOccurrence(hour: number, now: Date): Date {
  const occ = lastScheduledOccurrence(hour, now);
  occ.setDate(occ.getDate() + 1);
  return occ;
}

// Same as above over several hours a day: the latest of the per-hour past
// occurrences, and the earliest of the per-hour next ones. `hours` is never
// empty (the settings schema requires at least one).
export function lastScheduledOccurrenceOf(hours: readonly number[], now: Date): Date {
  return new Date(Math.max(...hours.map((h) => lastScheduledOccurrence(h, now).getTime())));
}

export function nextScheduledOccurrenceOf(hours: readonly number[], now: Date): Date {
  return new Date(Math.min(...hours.map((h) => nextScheduledOccurrence(h, now).getTime())));
}

// Catch-up dueness: a user is due when their last attempt predates the most
// recent scheduled occurrence. Covers both deployments — an always-on server
// syncs within one tick of each hour:00; a desktop app that was closed
// across several hours catches up once on the first tick after launch (one
// attempt clears every missed slot). `lastAttemptMs` of 0/undefined (never
// attempted this process lifetime) is always due.
export function isAutoSyncDue(
  hours: readonly number[],
  now: Date,
  lastAttemptMs: number | undefined,
): boolean {
  return (lastAttemptMs ?? 0) < lastScheduledOccurrenceOf(hours, now).getTime();
}

// Best estimate of when the configured hours changed, given that the
// scheduler saw the old hours at `prevObservedMs` and the new ones at
// `nowMs`: the settings row's updated_at, clamped into that interval (a
// writer that does not bump updated_at, or a skewed clock, falls back to
// one of the two ticks).
export function scheduleChangedAt(
  prevObservedMs: number,
  nowMs: number,
  settingsUpdatedAt: Date | null | undefined,
): number {
  const updatedMs = settingsUpdatedAt?.getTime();
  if (updatedMs === undefined || !Number.isFinite(updatedMs)) return prevObservedMs;
  return Math.min(nowMs, Math.max(prevObservedMs, updatedMs));
}

const sameHours = (a: readonly number[], b: readonly number[]): boolean => {
  const sa = new Set(a);
  const sb = new Set(b);
  return sa.size === sb.size && [...sa].every((h) => sb.has(h));
};

// Per-user dueness state of the scheduler: the last attempt (in memory,
// seeded once from the persisted lastSyncedAt) and the hours seen on the
// previous tick.
//
// A schedule change counts as a fresh attempt. Without that, adding a time
// that already passed today (hours [2] synced at 02:05, [0, 6, 12, 18]
// saved at 15:00) makes today's 12:00 the latest occurrence, later than
// the 02:05 attempt, so the next tick would sync right away. The UI shows
// 18:00 as the next run, and that extra run can put 5 unattended accesses
// into one 24 h window. Exception: when the old schedule already owed a run
// at the moment of the change (it was saved between an hour:00 and the
// tick that serves it), the change does not cancel that run.
//
// Moving the times can still bring two runs closer than the old spacing
// (e.g. [0, 6, 12, 18] moved to [13, 19, 1, 7] at 12:30 runs at 12:00 and
// 13:00); the schedule is the user's, and manual syncs are attended.
export function createAutoSyncGate(): {
  seed(userId: number, attemptMs: number | undefined): void;
  claim(userId: number, hours: readonly number[], now: Date, settingsUpdatedAt?: Date | null): boolean;
} {
  const lastAttempt = new Map<number, number>();
  const observed = new Map<number, { hours: readonly number[]; atMs: number }>();
  return {
    seed(userId, attemptMs) {
      if (attemptMs !== undefined) lastAttempt.set(userId, attemptMs);
    },
    // true when the user is due now; the attempt is then recorded.
    claim(userId, hours, now, settingsUpdatedAt) {
      const nowMs = now.getTime();
      const prev = observed.get(userId);
      observed.set(userId, { hours: [...hours], atMs: nowMs });
      const last = lastAttempt.get(userId);
      if (prev && last !== undefined && !sameHours(prev.hours, hours)) {
        const changedMs = scheduleChangedAt(prev.atMs, nowMs, settingsUpdatedAt);
        if (!isAutoSyncDue(prev.hours, new Date(changedMs), last)) {
          lastAttempt.set(userId, Math.max(last, changedMs));
        }
      }
      if (!isAutoSyncDue(hours, now, lastAttempt.get(userId))) return false;
      lastAttempt.set(userId, nowMs);
      return true;
    },
  };
}

// One scheduler tick over every user with stored credentials. Each user runs
// in its own try/catch: a throw (DB hiccup, timed-out bank call, notification
// hook) is logged and the next user still syncs. Returns the total number of
// imported rows across the users that succeeded.
export async function runScheduledSyncForUsers(
  userIds: readonly number[],
  syncOne: (userId: number) => Promise<number>,
  log: { error: (obj: { err: unknown }, msg: string) => void },
): Promise<number> {
  let imported = 0;
  for (const userId of userIds) {
    try {
      imported += await syncOne(userId);
    } catch (err) {
      log.error({ err }, `[bank-sync] user=${userId} scheduled sync failed`);
    }
  }
  return imported;
}
