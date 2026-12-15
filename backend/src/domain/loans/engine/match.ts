// Matching bank debits to loan instalments. Pure like the rest of the
// engine (no deps, relative imports only): the backend routes, the import
// fan-out and the frontend demo handler all run this same code.
import { toCents } from './money.js';

// One schedule row, reduced to what matching needs.
export interface MatchInstalment {
  date: string; // YYYY-MM-DD
  payment: string; // excl. insurance
  insurance: string;
}

export interface MatchTransaction {
  id: number;
  accountId: number;
  date: string; // YYYY-MM-DD
  amount: string; // signed; debits are negative
  label: string; // raw label
}

export interface MatchRule {
  accountId: number;
  keyword: string;
}

export interface MatchPair {
  instalmentDate: string;
  transactionId: number;
}

export const MATCH_WINDOW_DAYS = 10;
export const CANDIDATE_WINDOW_DAYS = 15;
const TOLERANCE = 0.05;
const TOLERANCE_FLOOR_CENTS = 100;

// Case, accents and runs of spaces ignored.
export function foldLabel(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
}

// b − a in calendar days.
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

// The amounts a debit may carry for this instalment: with the insurance,
// or without it when an outside insurer takes the premium separately.
function expectedCents(i: MatchInstalment): number[] {
  const payment = toCents(i.payment);
  const insurance = toCents(i.insurance);
  return insurance > 0 ? [payment + insurance, payment] : [payment];
}

// Distance (cents) between a debit and the closest expected amount.
function amountGap(i: MatchInstalment, t: MatchTransaction): number {
  const paid = Math.abs(toCents(t.amount));
  return Math.min(...expectedCents(i).map((e) => Math.abs(paid - e)));
}

function withinTolerance(i: MatchInstalment, t: MatchTransaction): boolean {
  const paid = Math.abs(toCents(t.amount));
  return expectedCents(i).some((e) => Math.abs(paid - e) <= Math.max(TOLERANCE_FLOOR_CENTS, e * TOLERANCE));
}

function hasSomethingToPay(i: MatchInstalment): boolean {
  return toCents(i.payment) + toCents(i.insurance) > 0;
}

// One debit per instalment, by the loan's rule. `instalments` are the rows
// still unlinked and `transactions` the debits not linked to any loan; each
// transaction is used once. Instalments go in date order, each taking the
// closest-dated candidate (then closest amount, then lowest id).
export function matchInstalments(
  instalments: MatchInstalment[],
  transactions: MatchTransaction[],
  rule: MatchRule,
): MatchPair[] {
  const keyword = foldLabel(rule.keyword);
  if (!keyword) return [];
  const pool = transactions.filter(
    (t) => t.accountId === rule.accountId && toCents(t.amount) < 0 && foldLabel(t.label).includes(keyword),
  );
  const used = new Set<number>();
  const pairs: MatchPair[] = [];
  for (const i of [...instalments].sort((a, b) => a.date.localeCompare(b.date))) {
    if (!hasSomethingToPay(i)) continue;
    let best: { t: MatchTransaction; days: number; gap: number } | null = null;
    for (const t of pool) {
      if (used.has(t.id)) continue;
      const days = Math.abs(daysBetween(i.date, t.date));
      if (days > MATCH_WINDOW_DAYS || !withinTolerance(i, t)) continue;
      const gap = amountGap(i, t);
      if (
        !best
        || days < best.days
        || (days === best.days && (gap < best.gap || (gap === best.gap && t.id < best.t.id)))
      ) {
        best = { t, days, gap };
      }
    }
    if (best) {
      used.add(best.t.id);
      pairs.push({ instalmentDate: i.date, transactionId: best.t.id });
    }
  }
  return pairs;
}

// Debits a user may link by hand to one instalment: any account, within
// ±CANDIDATE_WINDOW_DAYS, closest amount first (then closest date, then id).
export function rankCandidates<T extends MatchTransaction>(
  instalment: MatchInstalment,
  transactions: T[],
  limit: number,
): T[] {
  return transactions
    .filter((t) => toCents(t.amount) < 0 && Math.abs(daysBetween(instalment.date, t.date)) <= CANDIDATE_WINDOW_DAYS)
    .map((t) => ({ t, gap: amountGap(instalment, t), days: Math.abs(daysBetween(instalment.date, t.date)) }))
    .sort((a, b) => a.gap - b.gap || a.days - b.days || a.t.id - b.t.id)
    .slice(0, limit)
    .map((x) => x.t);
}
