import { useState } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Link } from 'react-router-dom';
import { useTranslation, Trans } from 'react-i18next';
import type { Account } from '../../api/types';
import { formatAmount, amountSignClass, formatDate } from '../../lib/format';
import { BalanceCheckpointsDrawer } from './BalanceCheckpointsDrawer';
import { AccountCardGoals } from './AccountCardGoals';
import { AccountCardValue } from './AccountCardValue';
import { lockedAmount } from './valuation-lib';
import { todayLocalIso } from '../../lib/dates';

// IBAN rendered with 4-char groups (what printed statements look like) so the
// user can scan it; copy writes the compact form the bank actually stores.
function formatIban(iban: string): string {
  const compact = iban.replace(/\s+/g, '').toUpperCase();
  return compact.replace(/(.{4})/g, '$1 ').trim();
}

export function AccountCard({
  account: a,
  onEdit,
  onMerge,
  onExpand,
  onUpdateValue,
  expanded,
}: {
  account: Account;
  onEdit: (account: Account) => void;
  onMerge?: (account: Account) => void;
  onExpand: (id: number) => void;
  onUpdateValue?: (account: Account) => void;
  expanded: boolean;
}) {
  const { t } = useTranslation(['accounts', 'common']);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: a.id });
  const [ibanCopied, setIbanCopied] = useState(false);
  const copyIban = async () => {
    if (!a.iban) return;
    try {
      await navigator.clipboard.writeText(a.iban.replace(/\s+/g, '').toUpperCase());
      setIbanCopied(true);
      setTimeout(() => setIbanCopied(false), 1500);
    } catch {
      // Clipboard denied — bail silently; the IBAN is still visible for manual copy.
    }
  };
  const showsValue = a.type === 'investment' || a.type === 'savings';
  // Locked-part maths mirrors the backend: a valuation adjustment counts as
  // locked only while the account-level lock is active.
  const blocked = lockedAmount(a, todayLocalIso());
  const hasBlocked = Math.abs(blocked) >= 0.005;
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 10 : undefined,
  };

  return (
    <div ref={setNodeRef} style={style} className="surface p-5 relative group">
      {/* Reserve room on the right for the absolute-positioned drag handle
          + modifier cluster (top-3 right-3). Cluster is ~127px wide, so we
          reserve pr-36 (144px). The currency badge sits inline right after
          the account name (min-w-0 on the name lets it truncate before it
          shoves the badge). */}
      <div className="flex items-baseline gap-2 pr-36">
        <div className="text-sm font-medium text-ink-100 truncate min-w-0">{a.name}</div>
        <span className="badge shrink-0">{a.currency}</span>
        {a.closedAt && (
          <span
            className="badge shrink-0 border-clay-800/60 bg-clay-900/30 text-clay-200"
            title={t('card.closedTitle', { date: formatDate(a.closedAt) })}
          >
            {t('card.closedBadge')}
          </span>
        )}
      </div>
      <div className="label mt-0.5">{t(`form.typeOptions.${a.type}`, { defaultValue: a.type })}</div>
      {showsValue ? (
        <AccountCardValue account={a} onUpdateValue={onUpdateValue} />
      ) : (
        <div className={`display mt-4 text-3xl tabular-nums ${amountSignClass(a.currentBalance ?? '0')}`}>
          {formatAmount(a.currentBalance ?? '0', a.currency)}
        </div>
      )}
      {hasBlocked && (
        <div className="text-[11px] text-amber-300/90 mt-1 font-mono">
          <Trans i18nKey="accounts:card.blocked">
            of which <span className="private">{{ amount: formatAmount(blocked, a.currency) } as unknown as string}</span> locked
          </Trans>
          {a.lockYears != null && (
            <span className="text-ink-500"> · {t('card.lockYears', { count: a.lockYears })}</span>
          )}
        </div>
      )}
      {a.type === 'investment' && !hasBlocked && (
        <div className="text-[11px] text-sky-300/90 mt-1 font-mono">{t('card.invested')}</div>
      )}
      <div className="text-[11px] text-ink-500 mt-3 font-mono leading-relaxed">
        {t('card.opened', { date: formatDate(a.openingDate) })}{' '}
        <span className="private">{formatAmount(a.openingBalance, a.currency)}</span>
      </div>
      {a.iban && (
        <div className="text-[11px] text-ink-500 mt-1 font-mono leading-relaxed flex items-center gap-2">
          <span className="text-ink-600 uppercase tracking-[0.14em] text-[10px]">IBAN</span>
          <span className="private text-ink-300 truncate" title={formatIban(a.iban)}>
            {formatIban(a.iban)}
          </span>
          <button
            type="button"
            onClick={copyIban}
            className="text-ink-500 hover:text-ink-100 transition shrink-0"
            title={ibanCopied ? t('card.ibanCopied') : t('card.copyIban')}
            aria-label={ibanCopied ? t('card.ibanCopied') : t('card.copyIban')}
          >
            {ibanCopied ? (
              <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden>
                <path d="M2 6l2.5 2.5L9 3.5" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            ) : (
              <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden>
                <rect x="3.5" y="3.5" width="6" height="6" rx="1" stroke="currentColor" strokeWidth="0.8" />
                <path d="M2 7.5V2.5a1 1 0 0 1 1-1h5" stroke="currentColor" strokeWidth="0.8" strokeLinecap="round" />
              </svg>
            )}
          </button>
        </div>
      )}
      {/* Top-right cluster: drag handle + modify */}
      <div className="absolute top-3 right-3 flex items-center gap-1">
        <button
          type="button"
          className="p-1 rounded-sm text-ink-600 hover:text-ink-100 hover:bg-ink-900 transition cursor-grab active:cursor-grabbing touch-none"
          title={t('card.reorderTitle')}
          aria-label={t('card.reorderAriaLabel')}
          {...attributes}
          {...listeners}
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden>
            <circle cx="4" cy="3" r="1" fill="currentColor" />
            <circle cx="8" cy="3" r="1" fill="currentColor" />
            <circle cx="4" cy="6" r="1" fill="currentColor" />
            <circle cx="8" cy="6" r="1" fill="currentColor" />
            <circle cx="4" cy="9" r="1" fill="currentColor" />
            <circle cx="8" cy="9" r="1" fill="currentColor" />
          </svg>
        </button>
        <button
          className="ml-1 inline-flex items-center gap-1 text-[11px] text-ink-500 hover:text-ink-100 transition"
          onClick={() => onEdit(a)}
          title={t('edit', { ns: 'common' })}
        >
          <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden>
            <path d="M2 7.5l5-5 1.5 1.5-5 5L2 9.5V7.5z" stroke="currentColor" strokeWidth="0.8" strokeLinejoin="round" />
          </svg>
          {t('card.editButton')}
        </button>
        {onMerge && (
          <details className="relative ml-1">
            <summary
              className="p-1 rounded-sm text-ink-600 hover:text-ink-100 hover:bg-ink-900 transition cursor-pointer list-none"
              title={t('card.actionsTitle')}
              aria-label={t('card.actionsAriaLabel', { name: a.name })}
            >
              <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden>
                <circle cx="6" cy="2" r="1" />
                <circle cx="6" cy="6" r="1" />
                <circle cx="6" cy="10" r="1" />
              </svg>
            </summary>
            <div className="absolute right-0 mt-1 min-w-[10rem] surface p-1 z-10">
              <button
                type="button"
                className="block w-full text-left px-2 py-1 text-sm text-ink-200 hover:bg-ink-900 rounded-sm"
                onClick={(e) => {
                  e.preventDefault();
                  (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open');
                  onMerge(a);
                }}
              >
                {t('card.mergeWith')}
              </button>
            </div>
          </details>
        )}
      </div>
      <div className="mt-3 pt-3 border-t border-ink-800/60 flex items-center justify-between gap-3">
        <button
          type="button"
          className="flex items-center gap-1 text-[11px] text-ink-500 hover:text-ink-100 transition"
          onClick={() => onExpand(a.id)}
          aria-expanded={expanded}
        >
          <span className={`inline-block transition-transform ${expanded ? 'rotate-90' : ''}`}>▸</span>
          {t('card.checkpointsToggle')}
        </button>
        <Link
          to={`/transactions?accountId=${a.id}`}
          className="text-[11px] text-ink-500 hover:text-ink-100 transition"
        >
          {t('card.transactionsLink')}
        </Link>
      </div>
      <AccountCardGoals accountId={a.id} currency={a.currency} />
      {expanded && (
        <div className="mt-3">
          <BalanceCheckpointsDrawer accountId={a.id} currency={a.currency} />
        </div>
      )}
    </div>
  );
}
