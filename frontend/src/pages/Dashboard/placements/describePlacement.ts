import type { TFunction } from 'i18next';
import { formatAmount, formatDate, formatMonth } from '../../../lib/format';
import type { WindowPoint } from './series';
import { signedAmount } from './signedAmount';

// The tooltip's content as one sentence, for screen readers.
export function describePlacement(
  { point, currency, granularity, period, t }: {
    point: WindowPoint;
    currency: string;
    granularity: 'day' | 'month';
    period: boolean;
    t: TFunction<'dashboard'>;
  },
): string {
  const parts = [granularity === 'month' ? formatMonth(point.date) : formatDate(point.date)];
  if (point.estimated) parts.push(t('placements.tooltip.estimated'));
  parts.push(
    `${t('placements.tooltip.value')} ${formatAmount(point.value, currency)}`,
    `${t(period ? 'placements.tooltip.depositsPeriod' : 'placements.tooltip.contributed')} ${formatAmount(point.deposits, currency)}`,
    `${t(period ? 'placements.tooltip.gainPeriod' : 'placements.tooltip.gain')} ${signedAmount(point.gain, currency)}`,
  );
  return parts.join(', ');
}
