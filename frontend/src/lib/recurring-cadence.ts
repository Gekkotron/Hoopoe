// Calendar-aware stepping for recurring series due dates. Mirrors
// backend/src/services/recurring-cadence.ts: the detector's 30 / 90 / 365-day
// buckets step by 1 / 3 / 12 calendar months, clamped to the month's last
// day and re-anchored on the original day (Jan 31 -> Feb 28 -> Mar 31);
// weekly and any other cadence step by plain days. A fixed 30-day step
// walked 2026-01-31 to 2026-03-02.

const MONTHS_BY_CADENCE: Readonly<Record<number, number>> = { 30: 1, 90: 3, 365: 12 };

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

function addDaysUtc(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d) + days * 86_400_000);
  return `${pad(dt.getUTCFullYear(), 4)}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function addMonthsClamped(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const ty = Math.floor(total / 12);
  const tm = total - ty * 12; // 0-based
  // Day 0 of the following month is the target month's last day.
  const day = Math.min(d, new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate());
  return `${pad(ty, 4)}-${pad(tm + 1)}-${pad(day)}`;
}

// The date `steps` cadence periods after `iso`.
export function addCadenceIso(iso: string, cadenceDays: number, steps = 1): string {
  const months = MONTHS_BY_CADENCE[cadenceDays];
  if (months === undefined) return addDaysUtc(iso, cadenceDays * steps);
  return addMonthsClamped(iso, months * steps);
}

// The first occurrence on or after `today`, walking forward from `lastSeen`.
// Bounded so a corrupt cadence can't spin forever.
export function nextDueOnOrAfterIso(lastSeen: string, cadenceDays: number, today: string): string {
  if (cadenceDays <= 0) return lastSeen;
  let next = lastSeen;
  for (let k = 1; k <= 5000 && next < today; k++) {
    next = addCadenceIso(lastSeen, cadenceDays, k);
  }
  return next;
}
