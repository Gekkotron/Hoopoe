import { convertedUnits, resolveRateText, toCentsTotal } from './resolve-rate.js';
import { formatCents } from '../../lib/decimal-cents.js';
import type { FxRate } from './types.js';

// Same integer maths as consolidate(): exact per-bucket sums, rounded once
// to cents per bucket.
export function aggregateTimeseriesByBucket(
  points: Array<{ currency: string; bucket: string; cumulative: string }>,
  display: string,
  rates: FxRate[],
): Array<{ bucket: string; total: string; unmapped: string[] }> {
  const byBucket = new Map<string, { total: bigint; unmapped: Set<string> }>();
  for (const p of points) {
    let entry = byBucket.get(p.bucket);
    if (!entry) {
      entry = { total: 0n, unmapped: new Set() };
      byBucket.set(p.bucket, entry);
    }
    const rate = resolveRateText(rates, p.currency, display, p.bucket);
    if (rate === null) {
      entry.unmapped.add(p.currency);
      continue;
    }
    entry.total += convertedUnits(p.cumulative, rate);
  }
  const buckets = Array.from(byBucket.entries()).sort(([a], [b]) => a.localeCompare(b));
  return buckets.map(([bucket, { total, unmapped }]) => ({
    bucket,
    total: formatCents(toCentsTotal(total)),
    unmapped: Array.from(unmapped).sort(),
  }));
}
