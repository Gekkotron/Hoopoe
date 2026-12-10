import type { Account, BalancePoint } from '../../api/types';
import { todayLocalIso } from '../../lib/dates';

// Look back N complete months (excludes the current month, since a
// half-finished month drags the average toward zero).
export const AVG_WINDOW_MONTHS = 12;

// Mirrors the backend's "available" concept (see accounts/list.ts): an
// account's balance is currently in-play iff it has no lock, or its lock
// window has elapsed. Used to resolve the Dashboard's 'available' chart
// scope into an id list.
export function isAccountAvailable(a: Account, today: Date = new Date()): boolean {
  const years = a.lockYears;
  if (years == null) return true;
  // openingDate is a 'YYYY-MM-DD' calendar day; compare it with the user's
  // LOCAL calendar day (both mapped onto UTC midnights, so the arithmetic
  // itself never shifts by an offset).
  const [y, m, d] = a.openingDate.split('-').map(Number);
  if (!y || !m || !d) return true; // malformed date: fall open (matches the SQL's OR-null tolerance)
  const unlockAt = Date.UTC(y + years, m - 1, d);
  const todayLocal = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return unlockAt <= todayLocal;
}

// ISO date (YYYY-MM-DD) at which the account's opening balance becomes
// available, or null when it was never locked.
export function accountUnlockDate(a: Account): string | null {
  if (a.lockYears == null) return null;
  const [y, m, d] = a.openingDate.split('-').map(Number);
  if (!y || !m || !d) return null;
  // padStart so JS's default numeric formatting doesn't collapse the month.
  const yy = String(y + a.lockYears).padStart(4, '0');
  const mm = String(m).padStart(2, '0');
  const dd = String(d).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

// For the Dashboard's 'available' chart scope: build the historical curve
// of "Disponible" (matches the hero's figure at today's date). Two things
// happen on top of the standard aggregate:
//   1. Investment accounts (type = 'investment') are excluded entirely —
//      they're the "Placé" tier the hero subtracts from `available` to get
//      Disponible (see backend/reports/balance.ts).
//   2. A locked account contributes zero before its unlock date, then its
//      full balance on/after. On a sparse-point account (livret with the
//      odd interest deposit, no daily entries) the first post-unlock
//      BalancePoint can land well after the unlock date, so we inject a
//      synthetic zero-delta baseline AT the unlock date carrying the last
//      known pre-unlock cumulative — the aggregate then steps up on the
//      unlock date instead of staying flat until the next entry.
// This is still an account-level approximation of the SQL rule: per-
// transaction lockYears (rare) aren't reflected.
export function filterToAvailableOverTime(
  points: BalancePoint[],
  accounts: Account[],
): BalancePoint[] {
  const investmentAccIds = new Set<number>();
  const unlockDateByAcc = new Map<number, string | null>();
  for (const a of accounts) {
    if (a.type === 'investment') investmentAccIds.add(a.id);
    unlockDateByAcc.set(a.id, accountUnlockDate(a));
  }

  const out: BalancePoint[] = [];
  const lastPreUnlock = new Map<number, BalancePoint>();
  const hasAtUnlock = new Set<number>();

  for (const p of points) {
    if (investmentAccIds.has(p.account_id)) continue;
    const unlock = unlockDateByAcc.get(p.account_id);
    if (unlock == null) {
      out.push(p);
      continue;
    }
    if (p.bucket < unlock) {
      const prev = lastPreUnlock.get(p.account_id);
      if (!prev || p.bucket > prev.bucket) lastPreUnlock.set(p.account_id, p);
    } else {
      out.push(p);
      if (p.bucket === unlock) hasAtUnlock.add(p.account_id);
    }
  }
  for (const [accId, p] of lastPreUnlock) {
    if (hasAtUnlock.has(accId)) continue;
    const unlock = unlockDateByAcc.get(accId);
    if (!unlock) continue;
    out.push({ ...p, bucket: unlock, delta: '0' });
  }
  return out;
}

// Month windows key off the user's LOCAL day (`today`, YYYY-MM-DD): at
// 00:30 on the 1st in Europe/Paris the UTC clock is still on last month.
// Callers holding a reactive day (useToday) pass it in; the rest default
// to now.
function localYearMonth(today: string): [number, number] {
  const [y, m] = today.split('-').map(Number) as [number, number];
  return [y, m - 1];
}

export function monthAgoISODate(monthsBack: number, today: string = todayLocalIso()): string {
  const [y, m] = localYearMonth(today);
  const d = new Date(Date.UTC(y, m - monthsBack, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

// Last day of the PREVIOUS month, so the current (half-finished) month is
// excluded from the sliding window entirely. Prior version returned the 1st
// of the current month and let a `<=` filter leak day-1 transactions in.
export function lastDayOfPrevMonthISODate(today: string = todayLocalIso()): string {
  const [y, m] = localYearMonth(today);
  const d = new Date(Date.UTC(y, m, 0));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}
