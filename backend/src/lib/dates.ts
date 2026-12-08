// Backend mirror of frontend/src/lib/dates.ts. The Node process runs in the
// host machine's timezone; `new Date().toISOString().slice(0, 10)` returns
// the UTC day, which drifts past midnight local (a 22:30 CEST call keys the
// next day's date). Every "today" default that feeds an idempotency key or a
// user-facing filename must go through these helpers instead.

export function toLocalIso(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function todayLocalIso(): string {
  return toLocalIso(new Date());
}

// The LOCAL calendar day as a UTC-midnight Date. Period math (budget
// windows, elapsed days) builds its bounds with Date.UTC and reads them
// back with getUTC*; feeding it this instead of `new Date()` keeps that
// arithmetic exact while keying off the user's day, not the UTC one.
export function localDayAsUtcDate(now: Date = new Date()): Date {
  return new Date(`${toLocalIso(now)}T00:00:00Z`);
}

// The local calendar month as 'YYYY-MM' plus its [startIso, endIso) bounds.
export function currentLocalMonth(now: Date = new Date()): {
  month: string;
  startIso: string;
  endIso: string;
} {
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const pad = (n: number) => String(n).padStart(2, '0');
  const next = m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`;
  return { month: `${y}-${pad(m)}`, startIso: `${y}-${pad(m)}-01`, endIso: `${next}-01` };
}
