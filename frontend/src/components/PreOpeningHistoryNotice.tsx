import { useState, type JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import type { Account } from '../api/types';
import { extendAccountHistory, type ExtendHistoryPreview } from '../api/accounts';
import { errorMessage } from '../api/errorMessage';
import { formatAmount, formatDate } from '../lib/format';
import { ConfirmDialog } from './ConfirmDialog';

/** Accounts holding transactions dated before their opening date: those
    rows are left out of every balance, so their history is invisible. */
function accountsWithPreOpeningHistory(accounts: Account[]): Account[] {
  return accounts.filter(
    (a) => !a.closedAt && (a.transactionCount ?? 0) > (a.countedTransactionCount ?? 0),
  );
}

// Shown wherever a balance is charted. Typical cause: the account was
// created at its current balance, then older statements were imported.
// The fix moves the opening date back while keeping today's balance; the
// dialog shows the exact before/after from a dry run before applying.
export function PreOpeningHistoryNotice({ accounts }: { accounts: Account[] }): JSX.Element | null {
  const { t } = useTranslation(['accounts', 'common']);
  const qc = useQueryClient();
  const [target, setTarget] = useState<{ account: Account; preview: ExtendHistoryPreview } | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const affected = accountsWithPreOpeningHistory(accounts);
  if (affected.length === 0) return null;

  const openPreview = async (account: Account) => {
    setError(null);
    setBusyId(account.id);
    try {
      const preview = await extendAccountHistory(account.id, true);
      setTarget({ account, preview });
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusyId(null);
    }
  };

  const apply = async () => {
    if (!target) return;
    setBusyId(target.account.id);
    setError(null);
    try {
      await extendAccountHistory(target.account.id, false);
      setTarget(null);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['accounts'] }),
        qc.invalidateQueries({ queryKey: ['reports'] }),
        qc.invalidateQueries({ queryKey: ['transactions'] }),
      ]);
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="rounded-lg border border-amber-800/50 bg-amber-900/15 px-4 py-3 text-sm space-y-2" role="status">
      {affected.map((a) => {
        const count = (a.transactionCount ?? 0) - (a.countedTransactionCount ?? 0);
        return (
          <div key={a.id} className="flex items-center justify-between gap-3 flex-wrap">
            <span className="text-ink-200">
              {t('preOpening.notice', { count, name: a.name, date: formatDate(a.openingDate) })}
            </span>
            {a.lockYears == null ? (
              <button
                type="button"
                className="btn-ghost text-xs"
                disabled={busyId !== null}
                onClick={() => { void openPreview(a); }}
              >
                {busyId === a.id && !target ? '…' : t('preOpening.action')}
              </button>
            ) : (
              <span className="text-xs text-ink-500">{t('preOpening.locked')}</span>
            )}
          </div>
        );
      })}
      {error && !target && <div className="text-clay-200 text-xs">{error}</div>}
      <ConfirmDialog
        open={target !== null}
        title={t('preOpening.confirmTitle', { name: target?.account.name ?? '' })}
        description={target && (
          <>
            <p>
              {t('preOpening.confirmBody', {
                count: target.preview.transactionCount,
                fromDate: formatDate(target.preview.previousOpeningDate),
                toDate: formatDate(target.preview.openingDate),
                fromBalance: formatAmount(target.preview.previousOpeningBalance, target.account.currency),
                toBalance: formatAmount(target.preview.openingBalance, target.account.currency),
              })}
            </p>
            <p className="mt-2">{t('preOpening.confirmGap')}</p>
          </>
        )}
        confirmLabel={t('preOpening.confirm')}
        busy={busyId !== null}
        error={error}
        onConfirm={() => { void apply(); }}
        onCancel={() => { setTarget(null); setError(null); }}
      />
    </div>
  );
}
