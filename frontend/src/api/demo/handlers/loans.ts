// Demo /api/loans*. Runs the REAL backend engine (pure module, bundled by
// Vite from outside frontend/src) so demo numbers match the server exactly.
import {
  buildSchedule,
  matchInstalments,
  rankCandidates,
  type LoanResult,
  type MatchTransaction,
  type ScheduleRow,
} from '../../../../../backend/src/domain/loans/engine/index';
import type {
  Loan,
  LoanInput,
  LoanLink,
  LoanLinks,
  LoanSuggestion,
  LoanTermsInput,
  Transaction,
} from '../../../../../shared/api-contracts';
import { getState, setState, type DemoLoanLink } from '../store';
import { registerHandler, type DemoRequest } from '../index';
import { ApiError } from '../../apiError';
import { nextId } from './writes/lib';
import { todayLocalIso } from '../../../lib/dates';

const NAME_TAKEN = 'a loan with this name already exists';

// The seed's frozen "today" keeps the seeded progress stable.
function asOf(): string {
  const v = getState().settings.seedTodayForDemo;
  return typeof v === 'string' ? v : todayLocalIso();
}

function loansList(): Loan[] {
  return getState().loans ?? [];
}

function run(l: LoanTermsInput): LoanResult {
  return buildSchedule(
    {
      principal: l.principal,
      startDate: l.startDate,
      annualRate: l.annualRate,
      insuranceRate: l.insuranceRate,
      insuranceBasis: l.insuranceBasis,
      fees: l.fees,
      periods: l.periods,
      finalPeriod: l.finalPeriod,
      earlyRepayments: l.earlyRepayments,
    },
    asOf(),
  );
}

function notFound(): never {
  throw new ApiError('not found', 404, { error: 'not found' });
}

function loanOrThrow(id: number): Loan {
  return loansList().find((l) => l.id === id) ?? notFound();
}

function invalid(errors: unknown): never {
  throw new ApiError('invalid loan', 422, { error: 'invalid loan', errors });
}

function readInput(req: DemoRequest, selfId: number | null) {
  const b = (req.body ?? {}) as Partial<LoanInput>;
  if (typeof b.name !== 'string' || !b.name.trim() || !b.finalPeriod) {
    throw new ApiError('invalid input', 400, { error: 'invalid input' });
  }
  const input: LoanInput = {
    name: b.name.trim(),
    kind: b.kind ?? 'other',
    isSimulation: b.isSimulation ?? false,
    sourceLoanId: b.sourceLoanId ?? null,
    currency: b.currency ?? 'EUR',
    principal: b.principal ?? '',
    startDate: b.startDate ?? '',
    annualRate: b.annualRate ?? '',
    insuranceRate: b.insuranceRate ?? '0',
    insuranceBasis: b.insuranceBasis ?? 'initial',
    fees: b.fees ?? '0',
    periods: b.periods ?? [],
    finalPeriod: b.finalPeriod,
    earlyRepayments: b.earlyRepayments ?? [],
  };
  if (input.sourceLoanId !== null
    && (input.sourceLoanId === selfId || !loansList().some((l) => l.id === input.sourceLoanId))) {
    notFound();
  }
  if (loansList().some((l) => l.name === input.name && l.id !== selfId)) {
    throw new ApiError(NAME_TAKEN, 409, { error: NAME_TAKEN });
  }
  const res = run(input);
  if (!res.ok) invalid(res.errors);
  return { input, summary: res.summary, schedule: res.schedule };
}

function handleList() {
  return {
    loans: loansList().map((l) => {
      const res = run(l);
      return { ...l, summary: res.ok ? res.summary : null };
    }),
  };
}

function handleGet(req: DemoRequest) {
  const loan = loanOrThrow(Number(req.query.id));
  const res = run(loan);
  if (!res.ok) return { loan, schedule: [], summary: null, warnings: [], errors: res.errors };
  return { loan, schedule: res.schedule, summary: res.summary, warnings: res.warnings };
}

function handleCreate(req: DemoRequest) {
  const { input, summary } = readInput(req, null);
  const now = new Date().toISOString();
  let loan: Loan | null = null;
  setState((s) => {
    const list = (s.loans ??= []);
    loan = { ...input, id: nextId(list), createdAt: now, updatedAt: now };
    list.push(loan);
  });
  return { loan, summary };
}

function handleUpdate(req: DemoRequest) {
  const id = Number(req.query.id);
  const current = loanOrThrow(id);
  const { input, summary, schedule } = readInput(req, id);
  const loan: Loan = { ...input, id, createdAt: current.createdAt, updatedAt: new Date().toISOString() };
  setState((s) => {
    s.loans = (s.loans ?? []).map((l) => (l.id === id ? loan : l));
    // Same as the backend PUT: drop the links that no longer point at a
    // schedule row, and every link when the loan becomes a simulation.
    s.loanLinks = (s.loanLinks ?? []).filter((k) => k.loanId !== id || (!input.isSimulation && schedule.some((r) => r.date === k.instalmentDate)));
  });
  return { loan, summary };
}

function handleDelete(req: DemoRequest) {
  const id = Number(req.query.id);
  loanOrThrow(id);
  setState((s) => {
    s.loans = (s.loans ?? [])
      .filter((l) => l.id !== id)
      .map((l) => (l.sourceLoanId === id ? { ...l, sourceLoanId: null } : l));
    s.loanLinks = (s.loanLinks ?? []).filter((k) => k.loanId !== id);
    s.loanMatches = (s.loanMatches ?? []).filter((m) => m.loanId !== id);
  });
  return { ok: true };
}

function handleConvert(req: DemoRequest) {
  const id = Number(req.query.id);
  const current = loanOrThrow(id);
  if (!current.isSimulation) {
    throw new ApiError('loan is not a simulation', 400, { error: 'loan is not a simulation' });
  }
  const loan: Loan = { ...current, isSimulation: false, sourceLoanId: null, updatedAt: new Date().toISOString() };
  setState((s) => {
    s.loans = (s.loans ?? []).map((l) => (l.id === id ? loan : l));
  });
  const res = run(loan);
  if (!res.ok) invalid(res.errors);
  return { loan, summary: res.summary };
}

function handleSimulate(req: DemoRequest) {
  const b = (req.body ?? {}) as Partial<LoanTermsInput>;
  if (!b.finalPeriod || typeof b.principal !== 'string') {
    throw new ApiError('invalid input', 400, { error: 'invalid input' });
  }
  const res = run({
    principal: b.principal,
    startDate: b.startDate ?? '',
    annualRate: b.annualRate ?? '',
    insuranceRate: b.insuranceRate ?? '0',
    insuranceBasis: b.insuranceBasis ?? 'initial',
    fees: b.fees ?? '0',
    periods: b.periods ?? [],
    finalPeriod: b.finalPeriod,
    earlyRepayments: b.earlyRepayments ?? [],
  });
  if (!res.ok) invalid(res.errors);
  return { schedule: res.schedule, summary: res.summary, warnings: res.warnings };
}

// --- Loan ↔ transaction links: same rules as backend/src/http/routes/loans/transactions.ts ---

function badInput(): never {
  throw new ApiError('invalid input', 400, { error: 'invalid input' });
}

function asMatchTx(t: Transaction): MatchTransaction {
  return { id: t.id, accountId: t.accountId, date: t.date, amount: t.amount, label: t.rawLabel };
}

function demoTxs(): Transaction[] {
  return getState().transactions as unknown as Transaction[];
}

// Links whose transaction still exists (a deleted demo transaction drops out).
function storedLinks(): DemoLoanLink[] {
  const ids = new Set(demoTxs().map((t) => t.id));
  return (getState().loanLinks ?? []).filter((k) => ids.has(k.transactionId));
}

function unlinkedDebits(): MatchTransaction[] {
  const taken = new Set(storedLinks().map((k) => k.transactionId));
  return demoTxs().filter((t) => Number(t.amount) < 0 && !taken.has(t.id)).map(asMatchTx);
}

function linkableLoan(req: DemoRequest): { loan: Loan; schedule: ScheduleRow[] } {
  const loan = loanOrThrow(Number(req.query.id));
  if (loan.isSimulation) {
    throw new ApiError('a simulation has no transactions', 400, { error: 'a simulation has no transactions' });
  }
  const res = run(loan);
  if (!res.ok) invalid(res.errors);
  return { loan, schedule: res.schedule };
}

function linksOf(loanId: number): LoanLinks {
  const byId = new Map(demoTxs().map((t) => [t.id, t]));
  const links: LoanLink[] = storedLinks()
    .filter((k) => k.loanId === loanId)
    .sort((a, b) => a.instalmentDate.localeCompare(b.instalmentDate))
    .map((k) => ({ instalmentDate: k.instalmentDate, source: k.source, transaction: asMatchTx(byId.get(k.transactionId)!) }));
  const m = (getState().loanMatches ?? []).find((x) => x.loanId === loanId);
  return { match: m ? { accountId: m.accountId, keyword: m.keyword } : null, links };
}

function readRule(req: DemoRequest): { accountId: number; keyword: string } {
  const b = (req.body ?? {}) as { accountId?: unknown; keyword?: unknown };
  const keyword = typeof b.keyword === 'string' ? b.keyword.trim() : '';
  if (typeof b.accountId !== 'number' || !keyword) badInput();
  if (!getState().accounts.some((a) => a.id === b.accountId)) notFound();
  return { accountId: b.accountId, keyword };
}

function suggestionsFor(loanId: number, schedule: ScheduleRow[], rule: { accountId: number; keyword: string }): LoanSuggestion[] {
  const done = new Set(storedLinks().filter((k) => k.loanId === loanId).map((k) => k.instalmentDate));
  const open = schedule.filter((r) => !done.has(r.date));
  const pool = unlinkedDebits();
  const byId = new Map(pool.map((t) => [t.id, t]));
  const byDate = new Map(open.map((r) => [r.date, r]));
  return matchInstalments(open, pool, rule).map((p) => {
    const r = byDate.get(p.instalmentDate)!;
    return {
      instalmentDate: p.instalmentDate,
      expected: (Number(r.payment) + Number(r.insurance)).toFixed(2),
      transaction: byId.get(p.transactionId)!,
    };
  });
}

// Inserts a link unless the debit or the instalment is already taken.
function tryLink(loanId: number, instalmentDate: string, transactionId: number, source: 'auto' | 'manual'): boolean {
  const links = storedLinks();
  if (links.some((k) => k.transactionId === transactionId || (k.loanId === loanId && k.instalmentDate === instalmentDate))) {
    return false;
  }
  setState((s) => {
    s.loanLinks = [...storedLinks(), { loanId, transactionId, instalmentDate, source }];
  });
  return true;
}

function handleLinksGet(req: DemoRequest) {
  return linksOf(loanOrThrow(Number(req.query.id)).id);
}

function handleSuggest(req: DemoRequest) {
  const { loan, schedule } = linkableLoan(req);
  return { suggestions: suggestionsFor(loan.id, schedule, readRule(req)) };
}

function handleAssociate(req: DemoRequest) {
  const { loan, schedule } = linkableLoan(req);
  const rule = readRule(req);
  const pairs = (req.body as { links?: unknown }).links;
  if (!Array.isArray(pairs)) badInput();
  setState((s) => {
    s.loanMatches = [...(s.loanMatches ?? []).filter((m) => m.loanId !== loan.id), { loanId: loan.id, ...rule }];
  });
  const dates = new Set(schedule.map((r) => r.date));
  const txIds = new Set(demoTxs().map((t) => t.id));
  for (const p of pairs as Array<{ instalmentDate: string; transactionId: number }>) {
    if (dates.has(p.instalmentDate) && txIds.has(p.transactionId)) tryLink(loan.id, p.instalmentDate, p.transactionId, 'auto');
  }
  return linksOf(loan.id);
}

function handleCandidates(req: DemoRequest) {
  const { schedule } = linkableLoan(req);
  const row = schedule.find((r) => r.date === req.query.instalmentDate);
  if (!row) throw new ApiError('not an instalment date', 400, { error: 'not an instalment date' });
  return { candidates: rankCandidates(row, unlinkedDebits(), 20) };
}

function handleLink(req: DemoRequest) {
  const { loan, schedule } = linkableLoan(req);
  const b = (req.body ?? {}) as { instalmentDate?: unknown; transactionId?: unknown };
  if (typeof b.instalmentDate !== 'string' || typeof b.transactionId !== 'number') badInput();
  if (!schedule.some((r) => r.date === b.instalmentDate)) {
    throw new ApiError('not an instalment date', 400, { error: 'not an instalment date' });
  }
  if (!demoTxs().some((t) => t.id === b.transactionId)) notFound();
  if (!tryLink(loan.id, b.instalmentDate, b.transactionId, 'manual')) {
    throw new ApiError('already linked', 409, { error: 'already linked' });
  }
  return { link: linksOf(loan.id).links.find((l) => l.transaction.id === b.transactionId) };
}

function handleUnlink(req: DemoRequest) {
  const loan = loanOrThrow(Number(req.query.id));
  const txId = Number(req.query.transactionId);
  if (!storedLinks().some((k) => k.loanId === loan.id && k.transactionId === txId)) notFound();
  setState((s) => {
    s.loanLinks = (s.loanLinks ?? []).filter((k) => !(k.loanId === loan.id && k.transactionId === txId));
  });
  return { ok: true };
}

export function registerLoansHandlers(): void {
  registerHandler('GET', '/api/loans', handleList);
  registerHandler('POST', '/api/loans/simulate', handleSimulate);
  registerHandler('POST', '/api/loans', handleCreate);
  registerHandler('GET', '/api/loans/:id', handleGet);
  registerHandler('PUT', '/api/loans/:id', handleUpdate);
  registerHandler('DELETE', '/api/loans/:id', handleDelete);
  registerHandler('POST', '/api/loans/:id/convert', handleConvert);
  registerHandler('GET', '/api/loans/:id/transactions', handleLinksGet);
  registerHandler('POST', '/api/loans/:id/transactions/suggest', handleSuggest);
  registerHandler('POST', '/api/loans/:id/transactions/associate', handleAssociate);
  registerHandler('GET', '/api/loans/:id/transactions/candidates', handleCandidates);
  registerHandler('POST', '/api/loans/:id/transactions', handleLink);
  registerHandler('DELETE', '/api/loans/:id/transactions/:transactionId', handleUnlink);
}
