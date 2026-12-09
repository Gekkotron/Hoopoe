// Pure date helper shared by the recurring-transaction detector and its
// routes. Kept free of DB imports so it can be unit-tested without Postgres.

// Add `days` (may be negative) to an ISO YYYY-MM-DD date, returning
// another ISO YYYY-MM-DD date. UTC arithmetic so DST switches don't
// shift the result off by an hour and land on the previous day.
export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const t = Date.UTC(y, m - 1, d) + days * 86_400_000;
  const dt = new Date(t);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}
