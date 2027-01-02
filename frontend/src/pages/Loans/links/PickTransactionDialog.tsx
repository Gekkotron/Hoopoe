import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { linkLoanTransaction, loanLinkCandidates } from '../../../api/loans';
import { ErrorState, LoadingBlock } from '../../../components/StateBlocks';
import { formatAmount, formatDate } from '../../../lib/format';

interface Props {
  loanId: number;
  instalmentDate: string;
  currency: string;
  onClose: () => void;
  onDone: () => void;
}

// Link one instalment by hand: the unlinked debits of any account within
// 15 days of it, closest amount first.
export function PickTransactionDialog({ loanId, instalmentDate, currency, onClose, onDone }: Props) {
  const { t } = useTranslation('loans');
  const q = useQuery({
    queryKey: ['loans', 'links', loanId, 'candidates', instalmentDate],
    queryFn: () => loanLinkCandidates(loanId, instalmentDate),
  });
  const link = useMutation({
    mutationFn: (transactionId: number) => linkLoanTransaction(loanId, instalmentDate, transactionId),
    onSuccess: onDone,
  });
  const title = t('links.pickTitle', { date: formatDate(instalmentDate) });
  const candidates = q.data?.candidates;

  return (
    <div role="dialog" aria-modal="true" aria-label={title}
      className="fixed inset-0 z-50 bg-ink-950/70 backdrop-blur-xs flex items-center justify-center p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="surface p-4 w-full max-w-lg space-y-3 max-h-[90vh] overflow-y-auto">
        <h2 className="display text-xl text-ink-50 leading-snug">{title}</h2>
        {q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : !candidates ? (
          <LoadingBlock />
        ) : candidates.length === 0 ? (
          <p className="text-sm text-ink-400">{t('links.noCandidates')}</p>
        ) : (
          <ul className="space-y-1">
            {candidates.map((c) => (
              <li key={c.id}>
                <button type="button" disabled={link.isPending} onClick={() => link.mutate(c.id)}
                  className="w-full flex items-baseline gap-2 text-left text-xs px-2 py-1 rounded hover:bg-ink-800">
                  <span className="text-ink-300 w-20 shrink-0">{formatDate(c.date)}</span>
                  <span className="flex-1 truncate text-ink-100">{c.label}</span>
                  <span className="font-mono tabular-nums private">{formatAmount(c.amount, currency)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {link.error && <div role="alert" className="text-[11px] text-clay-300">{link.error.message}</div>}
        <div className="flex justify-end">
          <button type="button" className="btn-secondary" onClick={onClose}>{t('actions.cancel')}</button>
        </div>
      </div>
    </div>
  );
}
