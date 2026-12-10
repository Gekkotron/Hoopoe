import { forwardRef, memo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Account, Category, Transaction, BalanceCheckpoint } from '../../api/types';
import { formatAmount, formatDate, amountSignClass } from '../../lib/format';
import { formatCategoryPath } from '../../lib/categories';
import { isCheckpointDrifted } from '../../components/BalanceChart/checkpoints';
import { CheckpointPinCell } from './CheckpointPinCell';
import { TransactionSplitRows } from './TransactionSplitRows';

export type TransactionRowProps = {
  tx: Transaction;
  account: Account | undefined;
  // Categories sorted for the picker select and a lookup map keyed by id.
  // Both are hoisted to the Transactions page so all rows share the same
  // memoized values — sorting/rebuilding once per render, not once per row.
  sortedCategories: Category[];
  catById: Map<number, Category>;
  selected: boolean;
  onToggleSelect: (id: number, checked: boolean) => void;
  onUpdateCategory: (id: number, patch: { categoryId: number | null }) => void;
  onUpdateNotes: (id: number, patch: { notes: string | null }) => void;
  onEdit: (tx: Transaction) => void;
  onDelete: (tx: Transaction) => void;
  expanded: boolean;
  onToggleExpanded: (id: number) => void;
  showBalance: boolean;
  isEndOfDay: boolean;
  checkpoint: BalanceCheckpoint | undefined;
  checkpointPending: boolean;
  onToggleCheckpoint: (tx: Transaction, checked: boolean) => void;
  // Visual keyboard cursor (j/k) — independent from checkbox selection.
  cursor?: boolean;
};

// React.memo skips the row when every prop is reference-equal. That relies
// on the Transactions page hoisting handlers with useCallback and map lookups
// (accountById, checkpointByDate) into useMemo — a keystroke in the search
// box otherwise rebuilds them and would defeat the memo. See the sibling
// TransactionRow.memo test for the invariant.
export const TransactionRow = memo(forwardRef<HTMLTableRowElement, TransactionRowProps>(
  function TransactionRow(
    {
      tx,
      account,
      sortedCategories,
      catById,
      selected,
      onToggleSelect,
      onUpdateCategory,
      onUpdateNotes,
      onEdit,
      onDelete,
      expanded,
      onToggleExpanded,
      showBalance,
      isEndOfDay,
      checkpoint,
      checkpointPending,
      onToggleCheckpoint,
      cursor = false,
    },
    ref,
  ) {
  const { t } = useTranslation(['transactions', 'common']);
  const currency = account?.currency ?? 'EUR';
  const selectedCategory = tx.categoryId != null ? catById.get(tx.categoryId) : undefined;
  // Amber warning when the saved checkpoint no longer matches the recomputed
  // running balance — a transaction was edited, deleted, or back-imported
  // since the balance was frozen. Direct value comparison is correct here
  // (unlike the chart's start/end-of-day disambiguation): the checkpoint was
  // created from this very row's end-of-day running balance.
  const checkpointDelta =
    checkpoint != null && tx.runningBalance != null
      ? Number(tx.runningBalance) - Number(checkpoint.expectedAmount)
      : null;
  const checkpointDrifted =
    checkpoint != null &&
    tx.runningBalance != null &&
    isCheckpointDrifted(Number(checkpoint.expectedAmount), Number(tx.runningBalance));
  const driftMessage = checkpointDrifted
    ? t('row.checkpointDrift', {
        expected: formatAmount(checkpoint!.expectedAmount, currency),
        actual: formatAmount(tx.runningBalance!, currency),
        delta: `${(checkpointDelta ?? 0) >= 0 ? '+' : ''}${formatAmount(checkpointDelta ?? 0, currency)}`,
      })
    : null;
  return (
    <>
      <tr ref={ref} className={`group border-b border-ink-800/40 last:border-0 hover:bg-ink-850/40 transition ${selected ? 'bg-sage-900/10' : ''} ${cursor ? 'ring-1 ring-inset ring-sage-700/60 bg-ink-850/60' : ''}`}>
        <td className="px-2 py-2.5 text-center">
          <input
            type="checkbox"
            className="align-middle accent-sage-300"
            checked={selected}
            onChange={(e) => onToggleSelect(tx.id, e.target.checked)}
            aria-label={t('row.selectAriaLabel', { label: tx.rawLabel })}
          />
        </td>
        <td className="px-4 py-2.5 text-ink-300 whitespace-nowrap font-mono text-xs">{formatDate(tx.date)}</td>
        <td className="px-4 py-2.5 text-ink-400 whitespace-nowrap hidden sm:table-cell">{account?.name ?? '?'}</td>
        <td className="px-4 py-2.5 text-ink-100">
          <div className="truncate max-w-[12rem] lg:max-w-xs flex items-center gap-1.5" title={tx.rawLabel}>
            <span className="truncate">{tx.rawLabel}</span>
            {(tx.attachmentCount ?? 0) > 0 && (
              <span
                aria-label={t('row.attachmentIndicatorAriaLabel', { count: tx.attachmentCount })}
                title={t('row.attachmentIndicatorTitle', { count: tx.attachmentCount })}
                className="text-ink-400 shrink-0 inline-flex items-center gap-0.5 text-[10px]"
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 14 14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden
                >
                  <path d="M10.2 3.3 4.6 8.9a1.9 1.9 0 0 0 2.7 2.7l6.1-6.1a3.2 3.2 0 0 0-4.5-4.5L2.8 7.1a4.5 4.5 0 0 0 6.4 6.4l5.4-5.4" />
                </svg>
                {(tx.attachmentCount ?? 0) > 1 && <span>{tx.attachmentCount}</span>}
              </span>
            )}
          </div>
          {tx.transferGroupId && (
            <div className="text-[11px] text-amber-300/80 mt-0.5 flex items-center gap-1">
              <span aria-hidden>↹</span> {t('row.internalTransferBadge')}
            </div>
          )}
          <div className="sm:hidden text-[11px] text-ink-500 mt-0.5">{account?.name}</div>
        </td>
        <td className="px-4 py-2.5">
          {tx.splits.length > 0 ? (
            <button
              type="button"
              className="btn-ghost !py-1 !px-2 text-xs text-sage-200"
              onClick={() => onToggleExpanded(tx.id)}
              aria-expanded={expanded}
            >
              {expanded ? '▾' : '▸'} {t('row.splitBadge', { count: tx.splits.length })}
            </button>
          ) : (
            <>
              {/* Sized to the selected option, not the widest one: an invisible
                  copy of the current label (CSS content, so it isn't DOM text) shares the
                  grid cell and sets the width; pr-7 leaves room for the chevron. */}
              <div className="inline-grid">
                <span
                  aria-hidden
                  data-label={selectedCategory ? formatCategoryPath(selectedCategory, catById) : '—'}
                  className="invisible whitespace-nowrap border px-2 pr-7 text-xs [grid-area:1/1] after:content-[attr(data-label)]"
                />
                <select
                  className="input-sm [grid-area:1/1]"
                  value={tx.categoryId ?? ''}
                  disabled={!!tx.transferGroupId}
                  onChange={(e) =>
                    onUpdateCategory(tx.id, {
                      categoryId: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                >
                  <option value="">—</option>
                  {sortedCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {formatCategoryPath(c, catById)}
                    </option>
                  ))}
                </select>
              </div>
              {tx.categorySource === 'manual' && <div className="text-[10px] text-ink-500 mt-1">{t('row.manualTag')}</div>}
            </>
          )}
        </td>
        <td className="px-4 py-2.5 hidden md:table-cell">
          <input
            defaultValue={tx.notes ?? ''}
            key={`notes-${tx.id}-${tx.notes ?? ''}`}
            placeholder="…"
            className="input-sm w-40 placeholder:text-ink-700"
            onBlur={(e) => {
              const v = e.target.value;
              const current = tx.notes ?? '';
              if (v !== current) {
                onUpdateNotes(tx.id, { notes: v || null });
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              if (e.key === 'Escape') (e.target as HTMLInputElement).value = tx.notes ?? '';
            }}
          />
        </td>
        <td className={`px-4 py-2.5 text-right font-mono whitespace-nowrap tabular-nums ${amountSignClass(tx.amount)}`}>
          {formatAmount(tx.amount, account?.currency ?? 'EUR')}
        </td>
        {showBalance && (
          <CheckpointPinCell
            tx={tx} account={account}
            isEndOfDay={isEndOfDay}
            checkpoint={checkpoint}
            checkpointPending={checkpointPending}
            onToggleCheckpoint={onToggleCheckpoint}
            checkpointDrifted={checkpointDrifted}
            driftMessage={driftMessage}
          />
        )}
        <td className="px-3 py-2.5 text-right whitespace-nowrap">
          <div className="inline-flex gap-0.5">
            <button
              onClick={() => onEdit(tx)}
              className="p-1.5 rounded-sm text-ink-600 hover:text-ink-100 hover:bg-ink-900 transition"
              title={t('edit', { ns: 'common' })}
              aria-label={t('edit', { ns: 'common' })}
            >
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
                <path d="M2 10l6-6 2 2-6 6L2 12V10z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
              </svg>
            </button>
            <button
              onClick={() => onDelete(tx)}
              className="p-1.5 rounded-sm text-ink-600 hover:text-clay-300 hover:bg-ink-900 transition"
              title={t('delete', { ns: 'common' })}
              aria-label={t('delete', { ns: 'common' })}
            >
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
                <path d="M3 4h8M5.5 4V2.5h3V4M4 4l0.7 8h4.6L10 4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
        </td>
      </tr>
      {expanded && tx.splits.length > 0 && (
        <TransactionSplitRows tx={tx} catById={catById} account={account} showBalance={showBalance} />
      )}
    </>
  );
  },
));
