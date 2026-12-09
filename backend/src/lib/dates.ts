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
