import { api } from './client';
import { ApiError } from './apiError';
import type {
  Loan,
  LoanDetail,
  LoanInput,
  LoanIssue,
  LoanLink,
  LoanLinkTransaction,
  LoanLinks,
  LoanListItem,
  LoanSimulation,
  LoanSuggestion,
  LoanSummary,
  LoanTermsInput,
} from '../../../shared/api-contracts';

export type {
  Loan,
  LoanDetail,
  LoanEarlyRepayment,
  LoanFinalPeriod,
  LoanFixedPeriod,
  LoanFixedPeriodKind,
  LoanInput,
  LoanInsuranceBasis,
  LoanIssue,
  LoanKind,
  LoanLink,
  LoanLinkTransaction,
  LoanLinks,
  LoanListItem,
  LoanMatch,
  LoanSuggestion,
  LoanRepaymentEffect,
  LoanScheduleRow,
  LoanSimulation,
  LoanSummary,
  LoanTermsInput,
} from '../../../shared/api-contracts';

export function listLoans() {
  return api<{ loans: LoanListItem[] }>('/api/loans');
}

export function getLoan(id: number) {
  return api<LoanDetail>(`/api/loans/${id}`);
}

export function createLoan(body: LoanInput) {
  return api<{ loan: Loan; summary: LoanSummary }>('/api/loans', { method: 'POST', json: body });
}

export function updateLoan(id: number, body: LoanInput) {
  return api<{ loan: Loan; summary: LoanSummary }>(`/api/loans/${id}`, { method: 'PUT', json: body });
}

export function deleteLoan(id: number) {
  return api<{ ok: true }>(`/api/loans/${id}`, { method: 'DELETE' });
}

export function convertSimulation(id: number) {
  return api<{ loan: Loan; summary: LoanSummary }>(`/api/loans/${id}/convert`, { method: 'POST' });
}

export function simulateLoan(terms: LoanTermsInput) {
  return api<LoanSimulation>('/api/loans/simulate', { method: 'POST', json: terms });
}

// --- Transactions linked to a real loan's instalments ---

export function getLoanLinks(id: number) {
  return api<LoanLinks>(`/api/loans/${id}/transactions`);
}

export function suggestLoanLinks(id: number, rule: { accountId: number; keyword: string }) {
  return api<{ suggestions: LoanSuggestion[] }>(`/api/loans/${id}/transactions/suggest`, { method: 'POST', json: rule });
}

export function associateLoanLinks(
  id: number,
  body: { accountId: number; keyword: string; links: Array<{ instalmentDate: string; transactionId: number }> },
) {
  return api<LoanLinks>(`/api/loans/${id}/transactions/associate`, { method: 'POST', json: body });
}

export function loanLinkCandidates(id: number, instalmentDate: string) {
  return api<{ candidates: LoanLinkTransaction[] }>(`/api/loans/${id}/transactions/candidates`, {
    query: { instalmentDate },
  });
}

export function linkLoanTransaction(id: number, instalmentDate: string, transactionId: number) {
  return api<{ link: LoanLink }>(`/api/loans/${id}/transactions`, { method: 'POST', json: { instalmentDate, transactionId } });
}

export function unlinkLoanTransaction(id: number, transactionId: number) {
  return api<{ ok: true }>(`/api/loans/${id}/transactions/${transactionId}`, { method: 'DELETE' });
}

// The engine's issues carried by a 422; null for every other failure.
export function loanIssues(err: unknown): LoanIssue[] | null {
  if (!(err instanceof ApiError) || err.status !== 422) return null;
  const data = err.data as { errors?: LoanIssue[] } | null;
  return data?.errors ?? [];
}

// Engine inputs of a loan — drops identity and metadata fields.
export function termsOf(l: LoanTermsInput): LoanTermsInput {
  return {
    principal: l.principal,
    startDate: l.startDate,
    annualRate: l.annualRate,
    insuranceRate: l.insuranceRate,
    insuranceBasis: l.insuranceBasis,
    insuranceAmount: l.insuranceAmount,
    fees: l.fees,
    periods: l.periods,
    finalPeriod: l.finalPeriod,
    earlyRepayments: l.earlyRepayments,
  };
}
