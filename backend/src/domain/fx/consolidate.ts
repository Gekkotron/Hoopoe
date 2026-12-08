import { convertedUnits, resolveRateText, toCentsTotal } from './resolve-rate.js';
import { formatCents } from '../../lib/decimal-cents.js';
import type { FxRate, ConsolidatedTotals } from './types.js';

// Integer maths end to end: each amount is read as integer cents and
// multiplied by the exact fixed-point rate, the sums stay exact, and each
// total is rounded once (half away from zero) to cents at the end.
export function consolidate<K extends string>(
  rows: Array<{ currency: string } & Record<K, string>>,
  display: string,
  rates: FxRate[],
  at: string,
  keys: readonly K[],
): ConsolidatedTotals<K> {
  const running = Object.fromEntries(keys.map((k) => [k, 0n])) as Record<K, bigint>;
  const unmapped: Array<{ currency: string } & Record<K, string>> = [];

  for (const row of rows) {
    const rate = resolveRateText(rates, row.currency, display, at);
    if (rate === null) {
      unmapped.push(row);
      continue;
    }
    for (const k of keys) {
      running[k] += convertedUnits(row[k], rate);
    }
  }

  const totals = Object.fromEntries(
    keys.map((k) => [k, formatCents(toCentsTotal(running[k]))]),
  ) as Record<K, string>;

  return { display, totals, unmapped };
}
