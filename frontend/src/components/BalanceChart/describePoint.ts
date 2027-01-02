import type { TFunction } from 'i18next';
import { formatAmount, formatDate } from '../../lib/format';
import type { CheckpointMark } from './checkpoints';
import type { SeriesPoint } from './series';

// The tooltip's content as one sentence, for screen readers.
export function describePoint(
  { point, previousValue, checkpoint, currency, unmapped, t }: {
    point: SeriesPoint;
    previousValue: number | null;
    checkpoint: CheckpointMark | null;
    currency: string;
    unmapped: string[] | undefined;
    t: TFunction<'charts'>;
  },
): string {
  const money = (n: number) => formatAmount(n, currency);
  const parts = [formatDate(point.date), money(point.value)];
  if (previousValue !== null) {
    const delta = point.value - previousValue;
    parts.push(`${delta > 0 ? '+' : ''}${money(delta)}`);
  }
  if (checkpoint) {
    parts.push(
      `${t('balanceTooltip.checkpoint')} ${formatDate(checkpoint.date)}`,
      `${t('balanceTooltip.expected')} ${money(checkpoint.expectedAmount)}`,
    );
    if (checkpoint.drift) {
      parts.push(
        `${t('balanceTooltip.actual')} ${money(checkpoint.actual)}`,
        `${t('balanceTooltip.delta')} ${money(checkpoint.delta)}`,
      );
    }
  }
  if (unmapped?.length) parts.push(t('balanceTooltip.unmappedNote', { currencies: unmapped.join(', ') }));
  return parts.join(', ');
}
