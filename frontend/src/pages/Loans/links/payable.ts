import type { LoanScheduleRow } from '../../../api/loans';

// Mirrors the matcher (backend engine/match.ts): a row with no payment and
// no insurance, such as a total deferral without insurance, has no debit to
// match, so it is neither counted nor offered a "Link…" button.
export function hasSomethingToPay(r: Pick<LoanScheduleRow, 'payment' | 'insurance'>): boolean {
  return Number(r.payment) + Number(r.insurance) > 0;
}
