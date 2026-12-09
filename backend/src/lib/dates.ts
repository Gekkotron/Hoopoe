import { z } from 'zod';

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

// True when `s` is YYYY-MM-DD and names a day that exists. The regex alone
// lets 2026-13-45 / 2026-02-30 through, and Postgres then rejects them with
// "date/time field value out of range" (a 500 instead of a 400). Round-trip
// through Date: an impossible day rolls over and no longer reads the same.
export function isRealIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// The one zod schema for a calendar-date field in a request body or query.
export const realIsoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be ISO date YYYY-MM-DD')
  .refine(isRealIsoDate, 'must be a real calendar date');
