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

// --- Schedule changes ----------------------------------------------------------
// Each write that changes settings.bankSyncHours (the settings PATCH, a
// backup restore) appends { at, prevHours } to
// user_settings.bank_sync_hours_changes, in the same write. The scheduler
// reads them back on every tick (createAutoSyncGate). Recorded by the
// writer, the change time is exact: saving another setting later leaves
// it alone. Persisted, the change survives a restart between the save and
// the next tick.

// `floor` marks the oldest entry kept when the cap dropped older ones (see
// recordScheduleChange).
export type StoredScheduleChange = { at: string; prevHours: number[]; floor?: true };
export type ScheduleChange = { atMs: number; prevHours: readonly number[]; floor?: true };

// Older entries can no longer affect dueness (every schedule fires at least
// once per 24 h, past any older change). The cap bounds the column: the UI
// saves on every hour added or removed, so it is well above one editing
// session.
const CHANGE_RETENTION_MS = 48 * 3600_000;
const CHANGE_MAX = 32;
// How far past `now` a change may be dated and still count (createAutoSyncGate).
const CHANGE_FUTURE_MARGIN_MS = 5 * 60_000;

const isHour = (h: unknown): h is number => Number.isInteger(h) && (h as number) >= 0 && (h as number) <= 23;

function readStoredChanges(raw: unknown): StoredScheduleChange[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((e: unknown) => {
    if (!e || typeof e !== 'object') return [];
    const { at, prevHours } = e as { at?: unknown; prevHours?: unknown };
    if (typeof at !== 'string' || !Number.isFinite(Date.parse(at))) return [];
    if (!Array.isArray(prevHours) || prevHours.length === 0 || !prevHours.every(isHour)) return [];
    const floor = (e as { floor?: unknown }).floor === true;
    return [{ at, prevHours: [...prevHours], ...(floor ? { floor: true as const } : {}) }];
  });
}

// The stored changes, oldest first, ready for createAutoSyncGate.claim.
export function parseScheduleChanges(raw: unknown): ScheduleChange[] {
  return readStoredChanges(raw)
    .map((c) => ({ atMs: Date.parse(c.at), prevHours: c.prevHours, ...(c.floor ? { floor: c.floor } : {}) }))
    .sort((a, b) => a.atMs - b.atMs);
}

const sameHours = (a: readonly number[], b: readonly number[]): boolean => {
  const sa = new Set(a);
  const sb = new Set(b);
  return sa.size === sb.size && [...sa].every((h) => sb.has(h));
};

// The value to store after the hours go from `prevHours` to `nextHours` at
// `now`, or null when the hours did not change (a reordered list included):
// then the stored value must stay as it is.
//
// Past the cap the oldest entries are dropped, and the oldest kept one is
// marked as a floor. Without the mark, the next entry's prevHours would be
// checked against occurrences from before that schedule existed, could look
// owed, and the scheduler would sync right away. A floor raises the attempt
// to its time unconditionally (createAutoSyncGate). That is never earlier
// than the full record would have raised it: each entry raises the attempt
// to at most its own time, so the dropped ones end at or below the floor.
// The cost is at worst a run owed before the floor waiting for the next
// scheduled hour.
export function recordScheduleChange(
  stored: unknown,
  prevHours: readonly number[],
  nextHours: readonly number[],
  now: Date,
): StoredScheduleChange[] | null {
  if (sameHours(prevHours, nextHours)) return null;
  const nowMs = now.getTime();
  const kept = readStoredChanges(stored).filter((c) => Date.parse(c.at) > nowMs - CHANGE_RETENTION_MS);
  const all = [...kept, { at: now.toISOString(), prevHours: [...prevHours] }];
  if (all.length <= CHANGE_MAX) return all;
  const [oldest, ...rest] = all.slice(-CHANGE_MAX);
  return [{ ...oldest!, floor: true }, ...rest];
}

// Per-user dueness state of the scheduler: the last attempt, in memory and
// seeded once from the persisted lastSyncedAt.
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
// The recorded changes are applied on every claim, oldest first. That is
// idempotent: once the attempt is at or past a change, applying it again
// changes nothing. So the gate needs no memory of which changes it has
// seen, and a restarted process applies them the same way.
//
// Moving the times can still bring two runs closer than the old spacing
// (e.g. [0, 6, 12, 18] moved to [13, 19, 1, 7] at 12:30 runs at 12:00 and
// 13:00); the schedule is the user's, and manual syncs are attended.
export function createAutoSyncGate(): {
  seed(userId: number, attemptMs: number | undefined): void;
  claim(userId: number, hours: readonly number[], now: Date, changes?: readonly ScheduleChange[]): boolean;
} {
  const lastAttempt = new Map<number, number>();
  return {
    seed(userId, attemptMs) {
      if (attemptMs !== undefined) lastAttempt.set(userId, attemptMs);
    },
    // true when the user is due now; the attempt is then recorded.
    claim(userId, hours, now, changes = []) {
      const nowMs = now.getTime();
      let last = lastAttempt.get(userId);
      if (last !== undefined) {
        for (const c of changes) {
          // A change dated well after now (skewed clock) would hold every
          // run back until then: skip it. One dated just after now (saved
          // while this tick ran, or a small clock step) is applied at now;
          // skipping it would check the new hours against the attempt
          // before the change and sync right away.
          if (c.atMs > nowMs + CHANGE_FUTURE_MARGIN_MS) continue;
          const atMs = Math.min(c.atMs, nowMs);
          // A floor stands for dropped older entries (recordScheduleChange):
          // whether a run was owed before it is unknown, so it always raises.
          if (c.floor || !isAutoSyncDue(c.prevHours, new Date(atMs), last)) last = Math.max(last, atMs);
        }
        lastAttempt.set(userId, last);
      }
      if (!isAutoSyncDue(hours, now, last)) return false;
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
