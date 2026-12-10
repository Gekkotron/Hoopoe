import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { CategoryReportRow } from '../api/types';
import { useCategories } from '../lib/useReferenceData';
import { CategoryDonut, type CategorySegment } from './CategoryDonut';
import { RangePicker } from './RangePicker';
import { fromDateFor, toDateFor, type ChartRange, type RangeKey } from './rangeUtils';
import { ErrorState } from './StateBlocks';

export type { RangeKey } from './rangeUtils';
export type DonutMode = 'expense' | 'income';

interface Props {
  defaultRange?: RangeKey;
  defaultMode?: DonutMode;
  currency?: string;
  /** Optional controlled range. When provided, the internal range picker
      hides — the parent supplies the range (used on the Dashboard where a
      single top-of-page picker drives multiple surfaces). */
  range?: ChartRange;
  onRangeChange?: (r: ChartRange) => void;
  /** When set to a specific account id, the report is filtered server-side
      to that account only. 'all' or undefined aggregates across every
      account the user owns (legacy default). */
  accountId?: number | 'all';
  /** Multi-account filter used by the Dashboard's "All available accounts"
      scope. When present, wins over `accountId` and drives a CSV
      `accountIds` server param (SQL IN clause). Empty array = no rows. */
  accountIds?: number[];
}

export function CategoryBreakdown({
  defaultRange = '3m',
  defaultMode = 'expense',
  currency = 'EUR',
  range: controlledRange,
  onRangeChange,
  accountId,
  accountIds,
}: Props) {
  const { t } = useTranslation('charts');
  const [internalRange, setInternalRange] = useState<RangeKey>(defaultRange);
  const [mode, setMode] = useState<DonutMode>(defaultMode);
  const isControlled = controlledRange !== undefined;
  const range = isControlled ? controlledRange : internalRange;
  const setRange = isControlled ? (onRangeChange ?? (() => {})) : setInternalRange;

  // Month ranges are bounded on BOTH sides (last N complete months) so the
  // totals stay reconcilable with the Moyennes mensuelles tiles.
  const fromDate = useMemo(() => fromDateFor(range), [range]);
  const toDate = useMemo(() => toDateFor(range), [range]);
  const scopedAccountId = typeof accountId === 'number' ? accountId : undefined;
  // Multi-account filter wins. Normalised for a stable query key: sorted,
  // deduped, and stringified so React Query doesn't refetch on prop-shuffle.
  // An empty accountIds array is meaningful: "no accounts" (e.g. the
  // Dashboard's 'available' scope with every account locked) — we skip the
  // query entirely and render an empty donut instead of falling through to
  // "no filter" which would show all accounts.
  const multiSelectExplicit = accountIds !== undefined;
  const multiSelectEmpty = multiSelectExplicit && accountIds.length === 0;
  const scopedAccountIds = accountIds && accountIds.length > 0
    ? Array.from(new Set(accountIds)).sort((a, b) => a - b)
    : undefined;
  const accountIdsKey = multiSelectEmpty
    ? '__empty__'
    : scopedAccountIds
      ? scopedAccountIds.join(',')
      : (scopedAccountId ?? 'all');

  const reportQ = useQuery({
    queryKey: [
      'reports',
      'categories',
      { fromDate: fromDate ?? 'all', toDate: toDate ?? 'all', accountIds: accountIdsKey },
    ],
    queryFn: () =>
      api<{ rows: CategoryReportRow[] }>('/api/reports/categories', {
        query: {
          ...(fromDate ? { fromDate } : {}),
          ...(toDate ? { toDate } : {}),
          ...(scopedAccountIds
            ? { accountIds: scopedAccountIds.join(',') }
            : scopedAccountId
              ? { accountId: scopedAccountId }
              : {}),
        },
      }),
    enabled: !multiSelectEmpty,
  });
  const categoriesQ = useCategories();

  const donutData: CategorySegment[] = useMemo(() => {
    const rows = reportQ.data?.rows ?? [];
    const cats = categoriesQ.data ?? [];
    const byCatId = new Map(cats.map((c) => [c.id, c] as const));

    // Aggregate the per-month rows into a single total per category, filtered
    // by sign so the donut only shows expenses or only revenues. Categories
    // flagged is_internal_transfer are money moving between the user's own
    // accounts — neither income nor expense — and every other dashboard
    // surface (Moyennes tiles, Insights, Sankey) already excludes them, so
    // the donut must too or its total contradicts N × the monthly average.
    const aggregated = new Map<number | null, number>();
    for (const row of rows) {
      if (row.category_is_internal_transfer) continue;
      const amt = Number(row.total);
      if (!Number.isFinite(amt) || amt === 0) continue;
      if (mode === 'expense' && amt >= 0) continue;
      if (mode === 'income' && amt <= 0) continue;
      const prev = aggregated.get(row.category_id) ?? 0;
      aggregated.set(row.category_id, prev + amt);
    }

    return Array.from(aggregated.entries())
      .map(([catId, sum]) => {
        const c = catId !== null ? byCatId.get(catId) : null;
        return {
          id: catId,
          name: c?.name ?? t('categoryBreakdown.noCategory'),
          color: c?.color ?? null,
          amount: Math.abs(sum),
        } satisfies CategorySegment;
      })
      .filter((s) => s.amount > 0);
  }, [reportQ.data, categoriesQ.data, mode, t]);

  const isLoading = reportQ.isLoading || categoriesQ.isLoading;
  const isError = reportQ.isError || categoriesQ.isError;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-5 justify-end">
        {/* Range picker — hidden when the parent controls the range (the
            Dashboard's page-header picker drives every surface). */}
        {!isControlled && <RangePicker value={internalRange} onChange={setRange} />}
        {/* Mode toggle */}
        <div className="inline-flex rounded-lg border border-ink-800 bg-ink-900/60 p-0.5 text-xs">
          <button
            onClick={() => setMode('expense')}
            className={`px-3 py-1.5 rounded-md transition ${
              mode === 'expense' ? 'bg-ink-850 text-ink-100' : 'text-ink-400 hover:text-ink-100'
            }`}
          >
            {t('categoryBreakdown.modeExpense')}
          </button>
          <button
            onClick={() => setMode('income')}
            className={`px-3 py-1.5 rounded-md transition ${
              mode === 'income' ? 'bg-ink-850 text-ink-100' : 'text-ink-400 hover:text-ink-100'
            }`}
          >
            {t('categoryBreakdown.modeIncome')}
          </button>
        </div>
      </div>

      {isLoading ? (
        <div className="h-60 animate-pulse rounded-lg bg-ink-900" />
      ) : isError ? (
        <ErrorState
          variant="inline"
          title={t('categoryBreakdown.loadError')}
          error={reportQ.error ?? categoriesQ.error}
          onRetry={() => {
            void reportQ.refetch();
            void categoriesQ.refetch();
          }}
        />
      ) : (
        <CategoryDonut
          data={donutData}
          currency={currency}
          centerLabel={mode === 'expense' ? t('categoryBreakdown.modeExpense') : t('categoryBreakdown.modeIncome')}
        />
      )}
    </div>
  );
}
