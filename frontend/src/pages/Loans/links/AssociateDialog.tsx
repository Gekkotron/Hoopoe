import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { associateLoanLinks, suggestLoanLinks, type LoanMatch, type LoanSuggestion } from '../../../api/loans';
import { formatAmount, formatDate } from '../../../lib/format';
import { useAccounts } from '../../../lib/useReferenceData';
import { TextField } from '../editor/Field';

interface Props {
  loanId: number;
  match: LoanMatch | null;
  currency: string;
  onClose: () => void;
  onDone: () => void;
}

// Pick the debited account and a label keyword, preview one debit per
// unlinked instalment, then link the checked ones. Saving also stores the
// rule, so later imports of that account are linked automatically.
export function AssociateDialog({ loanId, match, currency, onClose, onDone }: Props) {
  const { t } = useTranslation('loans');
  const accounts = useAccounts().data ?? [];
  const [accountId, setAccountId] = useState(match ? String(match.accountId) : '');
  const [keyword, setKeyword] = useState(match?.keyword ?? '');
  const [found, setFound] = useState<LoanSuggestion[] | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const rule = { accountId: Number(accountId), keyword: keyword.trim() };
  const ready = accountId !== '' && rule.keyword !== '';

  const search = useMutation({
    mutationFn: () => suggestLoanLinks(loanId, rule),
    onSuccess: ({ suggestions }) => {
      setFound(suggestions);
      setChecked(new Set(suggestions.map((s) => s.instalmentDate)));
    },
  });
  const save = useMutation({
    mutationFn: () => associateLoanLinks(loanId, {
      ...rule,
      links: (found ?? [])
        .filter((s) => checked.has(s.instalmentDate))
        .map((s) => ({ instalmentDate: s.instalmentDate, transactionId: s.transaction.id })),
    }),
    onSuccess: onDone,
  });
  const error = search.error ?? save.error;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready) search.mutate();
  };
  const toggle = (date: string) => setChecked((prev) => {
    const next = new Set(prev);
    if (next.has(date)) next.delete(date); else next.add(date);
    return next;
  });
  const fmt = (v: string) => formatAmount(v, currency);

  return (
    <div role="dialog" aria-modal="true" aria-label={t('links.dialogTitle')}
      className="fixed inset-0 z-50 bg-ink-950/70 backdrop-blur-xs flex items-center justify-center p-4" onClick={onClose}>
      <form noValidate onSubmit={submit} onClick={(e) => e.stopPropagation()}
        className="surface p-4 w-full max-w-lg space-y-3 max-h-[90vh] overflow-y-auto">
        <h2 className="display text-xl text-ink-50 leading-snug">{t('links.dialogTitle')}</h2>
        <div>
          <label htmlFor="link-account" className="label block mb-1">{t('links.account')}</label>
          <select id="link-account" className="input w-full" value={accountId}
            onChange={(e) => { setAccountId(e.target.value); setFound(null); }}>
            <option value="" disabled>{t('links.chooseAccount')}</option>
            {accounts.map((a) => <option key={a.id} value={String(a.id)}>{a.name}</option>)}
          </select>
        </div>
        <TextField id="link-keyword" label={t('links.keyword')} value={keyword}
          onChange={(v) => { setKeyword(v); setFound(null); }} />
        <p className="text-[11px] text-ink-500">{t('links.keywordHint')}</p>
        <div className="flex justify-end">
          <button type="submit" className="btn-secondary" disabled={!ready || search.isPending}>{t('links.search')}</button>
        </div>

        {found && (found.length === 0 ? (
          <p className="text-sm text-ink-400">{t('links.none')}</p>
        ) : (
          <fieldset className="space-y-1">
            <legend className="label mb-1">{t('links.found')}</legend>
            {found.map((s) => (
              <label key={s.instalmentDate} className="flex items-baseline gap-2 text-xs">
                <input type="checkbox" checked={checked.has(s.instalmentDate)} onChange={() => toggle(s.instalmentDate)} />
                <span className="text-ink-300 w-20 shrink-0">{formatDate(s.instalmentDate)}</span>
                <span className="flex-1 truncate text-ink-100">{s.transaction.label}</span>
                <span className="font-mono tabular-nums private">{fmt(s.transaction.amount.replace(/^-/, ''))}</span>
                <span className="text-ink-500 private">{t('links.expected', { amount: fmt(s.expected) })}</span>
              </label>
            ))}
          </fieldset>
        ))}

        {error && <div role="alert" className="text-[11px] text-clay-300">{error instanceof Error ? error.message : String(error)}</div>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>{t('actions.cancel')}</button>
          {found && (
            <button type="button" className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>
              {checked.size > 0 ? t('links.confirm', { count: checked.size }) : t('links.saveRule')}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
