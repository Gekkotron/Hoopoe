// Loan ↔ transaction links (migration 0054): which debit paid which
// instalment of a real loan. Display only — the schedule never reads them.
import { and, asc, eq, gte, inArray, isNotNull, lt, lte, notExists, notInArray, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { loanTransactions, loans, transactions } from '../../db/schema.js';
import {
  buildSchedule,
  matchInstalments,
  MATCH_WINDOW_DAYS,
  type MatchInstalment,
  type MatchRule,
  type MatchTransaction,
  type ScheduleRow,
} from './engine/index.js';
import { fromCents, toCents } from './engine/money.js';
import { todayIso, toRecord, toTerms, type LoanRow } from './record.js';

export type LinkSource = 'auto' | 'manual';

// Wire shapes, mirrored in shared/api-contracts.ts.
export type LoanLinkTransaction = MatchTransaction;

export interface LoanLink {
  instalmentDate: string;
  source: LinkSource;
  transaction: LoanLinkTransaction;
}

export interface LoanMatch {
  accountId: number;
  keyword: string;
}

export interface LoanSuggestion {
  instalmentDate: string;
  expected: string; // payment + insurance
  transaction: LoanLinkTransaction;
}

type Db = typeof db;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Q = Db | Tx;

const txColumns = {
  id: transactions.id,
  accountId: transactions.accountId,
  date: transactions.date,
  amount: transactions.amount,
  label: transactions.rawLabel,
};

// Not linked to any loan yet.
const unlinked = notExists(
  db.select({ one: sql`1` }).from(loanTransactions).where(eq(loanTransactions.transactionId, transactions.id)),
);

export function matchOf(row: LoanRow): LoanMatch | null {
  return row.matchAccountId !== null && row.matchKeyword
    ? { accountId: row.matchAccountId, keyword: row.matchKeyword }
    : null;
}

// The loan's schedule, or null when its stored terms no longer compute.
export function scheduleOf(row: LoanRow): ScheduleRow[] | null {
  const res = buildSchedule(toTerms(toRecord(row)), todayIso());
  return res.ok ? res.schedule : null;
}

export function toInstalment(r: ScheduleRow): MatchInstalment {
  return { date: r.date, payment: r.payment, insurance: r.insurance };
}

export function expectedOf(r: MatchInstalment): string {
  return fromCents(toCents(r.payment) + toCents(r.insurance));
}

export async function listLinks(loanId: number, q: Q = db): Promise<LoanLink[]> {
  const rows = await q
    .select({ instalmentDate: loanTransactions.instalmentDate, source: loanTransactions.source, tx: txColumns })
    .from(loanTransactions)
    .innerJoin(transactions, eq(loanTransactions.transactionId, transactions.id))
    .where(eq(loanTransactions.loanId, loanId))
    .orderBy(asc(loanTransactions.instalmentDate));
  return rows.map((r) => ({ instalmentDate: r.instalmentDate, source: r.source as LinkSource, transaction: r.tx }));
}

export async function linkedDates(loanId: number, q: Q = db): Promise<Set<string>> {
  const rows = await q
    .select({ d: loanTransactions.instalmentDate })
    .from(loanTransactions)
    .where(eq(loanTransactions.loanId, loanId));
  return new Set(rows.map((r) => r.d));
}

// After a loan's terms change: drop the links whose instalment date is no
// longer a schedule row (`dates`), or every link when `dates` is null (the
// loan became a simulation). Their debits become linkable again; otherwise
// a stale link would hold its debit with no row to unlink it from.
export async function pruneLinks(loanId: number, dates: string[] | null, q: Q = db): Promise<void> {
  const where = dates === null || dates.length === 0
    ? eq(loanTransactions.loanId, loanId)
    : and(eq(loanTransactions.loanId, loanId), notInArray(loanTransactions.instalmentDate, dates));
  await q.delete(loanTransactions).where(where);
}

function shiftDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// The user's unlinked debits dated within [from, to], optionally on one
// account and within an absolute-amount band (cents).
export async function unlinkedDebits(
  uid: number,
  opts: { from: string; to: string; accountId?: number; minCents?: number; maxCents?: number; ids?: number[] },
  q: Q = db,
): Promise<LoanLinkTransaction[]> {
  const conds = [
    eq(transactions.userId, uid),
    lt(transactions.amount, '0'),
    gte(transactions.date, opts.from),
    lte(transactions.date, opts.to),
    unlinked,
  ];
  if (opts.accountId !== undefined) conds.push(eq(transactions.accountId, opts.accountId));
  // Debits are negative: |amount| in [min, max] ⇔ amount in [−max, −min].
  if (opts.maxCents !== undefined) conds.push(gte(transactions.amount, fromCents(-opts.maxCents)));
  if (opts.minCents !== undefined) conds.push(lte(transactions.amount, fromCents(-opts.minCents)));
  if (opts.ids !== undefined) conds.push(inArray(transactions.id, opts.ids));
  return q.select(txColumns).from(transactions).where(and(...conds)).orderBy(asc(transactions.date), asc(transactions.id));
}

// Suggested debit per still-unlinked instalment, by the given rule.
export async function suggest(
  uid: number,
  loanId: number,
  schedule: ScheduleRow[],
  rule: MatchRule,
  opts: { ids?: number[] } = {},
  q: Q = db,
): Promise<LoanSuggestion[]> {
  const done = await linkedDates(loanId, q);
  const open = schedule.filter((r) => !done.has(r.date)).map(toInstalment);
  if (open.length === 0) return [];
  // Prefilter in SQL by date and amount band; the matcher has the last word.
  const amounts = open.flatMap((i) => [toCents(i.payment), toCents(i.payment) + toCents(i.insurance)]).filter((c) => c > 0);
  if (amounts.length === 0) return [];
  const min = Math.min(...amounts);
  const max = Math.max(...amounts);
  const pool = await unlinkedDebits(uid, {
    accountId: rule.accountId,
    from: shiftDays(open[0]!.date, -MATCH_WINDOW_DAYS),
    to: shiftDays(open[open.length - 1]!.date, MATCH_WINDOW_DAYS),
    minCents: Math.floor(min * 0.95) - 100,
    maxCents: Math.ceil(max * 1.05) + 100,
    ...(opts.ids ? { ids: opts.ids } : {}),
  }, q);
  const byId = new Map(pool.map((t) => [t.id, t]));
  const byDate = new Map(open.map((i) => [i.date, i]));
  return matchInstalments(open, pool, rule).map((p) => ({
    instalmentDate: p.instalmentDate,
    expected: expectedOf(byDate.get(p.instalmentDate)!),
    transaction: byId.get(p.transactionId)!,
  }));
}

const ID_CHUNK = 1000;

// Import fan-out hook: link the freshly inserted debits of `accountId` to
// every real loan whose saved rule points at that account. Only the given
// ids are considered, so a debit the user unlinked by hand is never linked
// again behind their back. Returns the number of links created.
export async function autoLinkLoanTransactions(uid: number, accountId: number, insertedIds: number[]): Promise<number> {
  if (insertedIds.length === 0) return 0;
  const rows = await db
    .select()
    .from(loans)
    .where(and(
      eq(loans.userId, uid),
      eq(loans.isSimulation, false),
      eq(loans.matchAccountId, accountId),
      isNotNull(loans.matchKeyword),
    ))
    .orderBy(asc(loans.id));
  if (rows.length === 0) return 0;
  let created = 0;
  for (let i = 0; i < insertedIds.length; i += ID_CHUNK) {
    const ids = insertedIds.slice(i, i + ID_CHUNK);
    for (const row of rows) {
      const rule = matchOf(row);
      const schedule = scheduleOf(row);
      if (!rule || !schedule) continue;
      const pairs = await suggest(uid, row.id, schedule, rule, { ids });
      if (pairs.length === 0) continue;
      const inserted = await db
        .insert(loanTransactions)
        .values(pairs.map((p) => ({
          loanId: row.id, transactionId: p.transaction.id, instalmentDate: p.instalmentDate, source: 'auto',
        })))
        .onConflictDoNothing()
        .returning({ id: loanTransactions.transactionId });
      created += inserted.length;
    }
  }
  return created;
}
