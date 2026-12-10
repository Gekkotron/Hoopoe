import type { FastifyInstance } from 'fastify';
import { userId } from '../../plugins/auth.js';
import { BudgetQuery } from './schemas.js';
import { annotateBudgetRow, priorPeriodKeys, resolveBudgetWindow } from './period-math.js';
import { loadUserRates } from '../../../domain/fx/rates-repo.js';
import { loadUserDisplayCurrency } from '../../../domain/settings/loader.js';
import { resolveDisplayCurrency } from './balance.js';
import {
  buildBudgetConsolidatedBlock,
  type BudgetConsolidatedBlock,
} from './budget-consolidate.js';
import {
  fetchBudgetHistory,
  fetchBudgetRows,
  fetchUnbudgetedCandidates,
} from './budget-queries.js';

// Re-exported so external importers (tests, downstream routes) that used to
// pull the helper from './budget.js' don't have to know it moved.
export { buildBudgetConsolidatedBlock } from './budget-consolidate.js';

export function registerBudgetRoute(app: FastifyInstance): void {
  // Planned-vs-actual per budgeted expense category for one period (a
  // calendar month or a calendar year, per `period`), optionally scoped to
  // one account. Reuses the tx_effective CTE from /api/reports/categories so
  // splits count per split-category and internal transfers are excluded.
  // Only categories that have a budget row (matching `period` + account
  // scope) appear. spent = -SUM(amount) (expenses are stored negative); a
  // budgeted category with no spend that period returns "0.00". Parent
  // budgets roll up own + direct children (depth cap = 2). `projected`
  // extrapolates spend across the whole window once >= 3 days have elapsed,
  // is locked to `spent` for periods already in the past, and is `null`
  // otherwise (too early in the current period to extrapolate).
  app.get('/api/reports/budget', async (req, reply) => {
    const uid = userId(req);
    const parsed = BudgetQuery.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid query', issues: parsed.error.issues });
    }
    const { period, accountId } = parsed.data;

    // Resolve the period bounds and windowDays/elapsedDays against the
    // user's local day (see resolveBudgetWindow). `now` is that day as a
    // UTC-midnight Date, so the UTC period math below stays exact.
    const {
      start: periodStart,
      endExclusive: periodEndExclusive,
      windowDays,
      elapsedDays,
      monthOut,
      yearOut,
      today: now,
    } = resolveBudgetWindow(period, { month: parsed.data.month, year: parsed.data.year }, new Date());

    const startIso = periodStart.toISOString().slice(0, 10); // YYYY-MM-DD
    const endIso = periodEndExclusive.toISOString().slice(0, 10);
    const historyStart = period === 'monthly'
      ? new Date(Date.UTC(periodStart.getUTCFullYear(), periodStart.getUTCMonth() - 6, 1))
      : new Date(Date.UTC(periodStart.getUTCFullYear() - 6, 0, 1));

    const budgetRows = await fetchBudgetRows(uid, period, startIso, endIso, accountId ?? null);
    // When accountId IS provided, hide budgets scoped to OTHER accounts (SQL
    // already lets global rows and rows scoped to this account through; this
    // pass makes that intent explicit and defensive).
    const rowsFiltered = budgetRows.filter((r) =>
      accountId == null ? true : r.account_id == null || r.account_id === accountId
    );

    const historyRows = await fetchBudgetHistory(
      uid,
      period,
      historyStart.toISOString().slice(0, 10),
      startIso,
      accountId ?? null,
    );

    // Group history rows by budget-row id (not category_id) then by period_key.
    // A category can have both a GLOBAL and an ACCOUNT-SCOPED budget (Task 2),
    // so keying by category_id here would double-count: the outer /result
    // query already groups by b.id per row, so history must match that grain.
    const historyByBudget = new Map<number, Map<string, string>>();
    for (const r of historyRows) {
      let inner = historyByBudget.get(r.budget_id);
      if (!inner) { inner = new Map(); historyByBudget.set(r.budget_id, inner); }
      inner.set(r.period_key, r.spent);
    }

    // Rows whose parent category is ALSO budgeted must be excluded from the
    // totals: the parent's rolled-up spend/limit already includes this row's,
    // so summing both double-counts it. Mirrors the frontend's `topLevelRows`
    // filter — both are kept (defense-in-depth) so a future change to either
    // side can't silently reintroduce the double-count.
    const budgetedCategoryIds = new Set(rowsFiltered.map((r) => r.category_id));

    let totalLimit = 0;
    let totalSpent = 0;
    let totalProjected: number | null = 0;
    const consolidationRows: Array<{ currency: string; limit: string; spent: string; remaining: string; projected: string | null }> = [];
    const rows = rowsFiltered.map((r) => {
      const limit = Number(r.limit);
      const spent = Number(r.spent);
      const priorKeys = priorPeriodKeys(period, periodStart);
      const catHist = historyByBudget.get(r.id) ?? new Map<string, string>();
      const historyValuesNum = priorKeys.map((k) => Number(catHist.get(k) ?? '0'));

      const annotated = annotateBudgetRow({
        spent, limit, elapsedDays, windowDays, periodEndExclusive, now, historyValuesNum,
      });

      const includeInTotals = r.parent_id == null || !budgetedCategoryIds.has(r.parent_id);
      if (includeInTotals) {
        totalLimit += limit;
        totalSpent += spent;
        if (totalProjected !== null) {
          if (annotated.projected == null) totalProjected = null;
          else totalProjected += Number(annotated.projected);
        }
        consolidationRows.push({
          currency: r.currency,
          limit: r.limit,
          spent: spent.toFixed(2),
          remaining: (limit - spent).toFixed(2),
          projected: annotated.projected,
        });
      }

      return {
        id: r.id,
        categoryId: r.category_id,
        name: r.name,
        color: r.color,
        parentId: r.parent_id,
        accountId: r.account_id,
        period: r.period as 'monthly' | 'yearly',
        limit: r.limit,
        currency: r.currency,
        spent: spent.toFixed(2),
        remaining: (limit - spent).toFixed(2),
        pct: limit > 0 ? Math.round((spent / limit) * 100) : 0,
        over: spent > limit,
        projected: annotated.projected,
        history: annotated.history,
        anomaly: annotated.anomaly,
        suggestedLimit: annotated.suggestedLimit,
      };
    });

    const q = req.query as { display?: string } | undefined;
    const displayParam = q?.display;
    const settingsDisplay = displayParam === undefined ? await loadUserDisplayCurrency(uid) : null;
    const resolved = resolveDisplayCurrency(displayParam, settingsDisplay);
    if (resolved === 'invalid') {
      return reply.code(400).send({ error: 'invalid display currency' });
    }

    let consolidated: BudgetConsolidatedBlock | null = null;
    if (resolved !== null) {
      const rates = await loadUserRates(uid);
      consolidated = buildBudgetConsolidatedBlock(consolidationRows, resolved, rates, startIso);
    }

    const response: {
      period: 'monthly' | 'yearly';
      month?: string; year?: string;
      windowDays: number; elapsedDays: number;
      rows: typeof rows;
      totals: { limit: string; spent: string; remaining: string; projected: string | null };
      consolidated: BudgetConsolidatedBlock | null;
      unbudgetedCandidates: Array<{
        categoryId: number;
        name: string;
        color: string | null;
        parentId: number | null;
        average: string;
      }>;
    } = {
      period,
      windowDays, elapsedDays,
      rows,
      totals: {
        limit: totalLimit.toFixed(2),
        spent: totalSpent.toFixed(2),
        remaining: (totalLimit - totalSpent).toFixed(2),
        projected: totalProjected == null ? null : totalProjected.toFixed(2),
      },
      consolidated,
      unbudgetedCandidates: [],
    };
    if (monthOut) response.month = monthOut;
    if (yearOut) response.year = yearOut;

    // Unbudgeted candidates: expense categories with no active budget in the
    // current period AND positive average spend over the last 3 completed
    // periods (same period-type as the request). Reuses `budgetedCategoryIds`
    // computed above for the totals-double-count fix.
    const candidateHistoryStart = period === 'monthly'
      ? new Date(Date.UTC(periodStart.getUTCFullYear(), periodStart.getUTCMonth() - 3, 1))
      : new Date(Date.UTC(periodStart.getUTCFullYear() - 3, 0, 1));
    const candidateRows = await fetchUnbudgetedCandidates(
      uid,
      period,
      candidateHistoryStart.toISOString().slice(0, 10),
      startIso,
      accountId ?? null,
    );
    response.unbudgetedCandidates = candidateRows
      .filter((c) => !budgetedCategoryIds.has(c.category_id))
      .map((c) => ({
        categoryId: c.category_id,
        name: c.name,
        color: c.color,
        parentId: c.parent_id,
        average: c.average,
      }));

    return response;
  });
}
