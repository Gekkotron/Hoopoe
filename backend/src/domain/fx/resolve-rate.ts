import type { FxRate } from './types.js';
import { divRoundHalfAway, parseFixed, toCents } from '../../lib/decimal-cents.js';

// The rate as stored (NUMERIC text), or '1' for the identity pair, or null
// when no rate applies. Exact callers parse this; resolveRate() is the float
// view for code that hasn't moved to integer maths yet.
export function resolveRateText(
  rates: FxRate[],
  from: string,
  to: string,
  at: string,
): string | null {
  if (from === to) return '1';
  let best: FxRate | null = null;
  for (const r of rates) {
    if (r.fromCcy !== from || r.toCcy !== to) continue;
    if (r.effectiveFrom > at) continue;
    if (best === null || r.effectiveFrom > best.effectiveFrom) {
      best = r;
    }
  }
  return best === null ? null : best.rate;
}

export function resolveRate(
  rates: FxRate[],
  from: string,
  to: string,
  at: string,
): number | null {
  const rate = resolveRateText(rates, from, to, at);
  return rate === null ? null : Number(rate);
}

// fx_rates.rate is NUMERIC(20,10), so 10 decimals hold every stored rate
// exactly.
export const RATE_SCALE = 10;
const RATE_DENOMINATOR = 10n ** BigInt(RATE_SCALE);

// Integer-cents conversion: amounts are read as integer cents, the rate as
// an exact 10^-10 fixed-point integer, and products are summed in that
// exact unit. Round once with toCentsTotal() when the sum is complete, so
// several rows never pick up per-row rounding drift.
export function convertedUnits(amount: string, rate: string): bigint {
  return toCents(amount) * parseFixed(rate, RATE_SCALE);
}

export function toCentsTotal(units: bigint): bigint {
  return divRoundHalfAway(units, RATE_DENOMINATOR);
}
