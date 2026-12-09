import { formatAmount } from '../../../lib/format';

export function signedAmount(n: number, currency: string): string {
  return `${n > 0 ? '+' : ''}${formatAmount(n, currency)}`;
}
