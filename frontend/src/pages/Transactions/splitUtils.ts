import type { TransactionSplit } from '../../api/types';

export type DraftSplit = {
  key: string;
  categoryId: number | '';
  amountMagnitude: string;   // unsigned, decimal with dot or comma
  memo: string;
};

// Parses a magnitude string (unsigned, up to 2 decimal digits, dot or comma).
// Returns null on any malformed input. Used identically by SplitEditor and
// TransactionModal so client validation matches server acceptance.
export function parseMagnitudeCents(raw: string): number | null {
  const cleaned = String(raw).replace(/€/g, '').replace(/\s+/g, '').replace(',', '.').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const cents = Math.round(Number(cleaned) * 100);
  return Number.isFinite(cents) ? cents : null;
}

export function fromInitial(initial: TransactionSplit[]): DraftSplit[] {
  return initial.map((s) => ({
    key: `s-${s.id}`,
    categoryId: s.categoryId ?? '',
    amountMagnitude: Math.abs(Number(s.amount)).toFixed(2),
    memo: s.memo ?? '',
  }));
}
