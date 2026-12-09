import type { QueryClient } from '@tanstack/react-query';

// Every query family whose server response is computed from transaction
// rows. A write that adds, removes or edits transactions (amount, date,
// account, category, splits) must refresh all of them, or a page keeps
// showing totals from before the change: budgets and envelopes used to be
// missed this way.
//
// Goals and balance checkpoints are left out on purpose: the backend reads
// them from their own tables, not from transactions.
export const TRANSACTION_DERIVED_KEYS = [
  'transactions',
  'accounts',
  'reports',
  'tri-groups',
  'budget-report',
  'envelopes',
  'recurring',
  'transaction-duplicates',
] as const;

// Invalidate every transaction-derived query, plus any `extra` keys the
// caller's write also touched (imports, rules, categories…). Call it from
// `onSettled`, not just `onSuccess`: a write can commit part of its work
// before failing (the transaction PATCH lands, the splits PUT is refused),
// and the screen must then show what the server actually holds.
export function invalidateTransactionDerived(
  qc: QueryClient,
  extra: readonly string[] = [],
): Promise<void> {
  return Promise.all(
    [...TRANSACTION_DERIVED_KEYS, ...extra].map((key) => qc.invalidateQueries({ queryKey: [key] })),
  ).then(() => undefined);
}
