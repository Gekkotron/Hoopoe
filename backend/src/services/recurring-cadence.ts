// Calendar-aware stepping for recurring series due dates. Pure: no DB, no env.
//
// The detector buckets cadences as 7 / 30 / 90 / 365 days, but a monthly
// bill lands on the same day of the month, not every 30 days: stepping by a
// fixed 30 days walked 2026-01-31 to 2026-03-02. Bucketed monthly, quarterly
// and yearly cadences therefore step by 1, 3 and 12 calendar months, clamped
// to the target month's last day the way Postgres `date + interval '1 month'`
// does. Each step is computed from the original anchor, so a month-end series
// goes Jan 31 -> Feb 28 -> Mar 31 instead of sticking to the 28th.
import { addDays } from '../domain/transfers/matching.js';

const MONTHS_BY_CADENCE: Readonly<Record<number, number>> = { 30: 1, 90: 3, 365: 12 };

function addMonthsClamped(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const ty = Math.floor(total / 12);
  const tm = total - ty * 12; // 0-based
  // Day 0 of the following month is the target month's last day.
  const day = Math.min(d, new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate());
  return `${String(ty).padStart(4, '0')}-${String(tm + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

// The date `steps` cadence periods after `iso`.
export function addCadence(iso: string, cadenceDays: number, steps = 1): string {
  const months = MONTHS_BY_CADENCE[cadenceDays];
  if (months === undefined) return addDays(iso, cadenceDays * steps);
  return addMonthsClamped(iso, months * steps);
}

// The first occurrence on or after `today`, walking forward from `lastSeen`.
// Bounded so a corrupt row can't spin forever (the DB CHECK already rejects
// cadence_days <= 0; this is defence in depth).
export function nextDueOnOrAfter(lastSeen: string, cadenceDays: number, today: string): string {
  if (cadenceDays <= 0) return lastSeen;
  let next = lastSeen;
  for (let k = 1; k <= 5000 && next < today; k++) {
    next = addCadence(lastSeen, cadenceDays, k);
  }
  return next;
}
