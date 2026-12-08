// Shared helpers for the Récurrent tabs.

import type { TFunction } from 'i18next';
import type { RecurringSeries } from '../../api/types';

// Labels for the four cadence buckets the detector emits. Non-standard
// cadences (from a future extension) fall back to "every N days".
// `t` must be bound to the `recurring` namespace.
export function cadenceLabel(days: number, t: TFunction<'recurring'>): string {
  if (days === 7) return t('cadence.weekly');
  if (days === 30) return t('cadence.monthly');
  if (days === 90) return t('cadence.quarterly');
  if (days === 365) return t('cadence.yearly');
  return t('cadence.days', { count: days });
}

// Monthly-equivalent amount for aggregation. Keeps sign — an income
// series stays positive, an expense series stays negative — so caller
// can format with the amount-sign colour helper.
export function monthlyEquivalent(row: Pick<RecurringSeries, 'avgAmount' | 'cadenceDays'>): number {
  const amt = Number(row.avgAmount);
  if (!Number.isFinite(amt) || row.cadenceDays <= 0) return 0;
  return amt * (30 / row.cadenceDays);
}

// Sum the monthly-equivalent of a set of series.
export function monthlyEquivalentTotal(rows: RecurringSeries[]): number {
  let sum = 0;
  for (const r of rows) sum += monthlyEquivalent(r);
  return sum;
}
