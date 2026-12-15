import { useTranslation } from 'react-i18next';
import type { LoanLinks, LoanScheduleRow } from '../../../api/loans';
import { useAccounts } from '../../../lib/useReferenceData';
import { hasSomethingToPay } from './payable';

interface Props {
  links: LoanLinks;
  schedule: LoanScheduleRow[];
  asOf: string;
  onAssociate: () => void;
}

// Header of a real loan's bank debits: how many past instalments have
// their debit linked, the saved rule, and the button that links them.
export function LoanLinksSection({ links, schedule, asOf, onAssociate }: Props) {
  const { t } = useTranslation('loans');
  const accounts = useAccounts().data;
  const pastDates = new Set(schedule.filter((r) => r.date <= asOf && hasSomethingToPay(r)).map((r) => r.date));
  // Only links on a past instalment with something to pay count. Saving new
  // terms drops the links whose date left the schedule, so every link has a
  // row to unlink it from.
  const matched = links.links.filter((l) => pastDates.has(l.instalmentDate)).length;
  const past = pastDates.size;
  const account = links.match ? accounts?.find((a) => a.id === links.match!.accountId)?.name ?? '' : '';
  return (
    <section className="surface-soft p-3 flex flex-wrap items-start justify-between gap-3">
      <div className="space-y-1">
        <h3 className="label">{t('links.title')}</h3>
        <div className="text-sm text-ink-100">{t('links.matched', { count: matched, total: past })}</div>
        <p className="text-[11px] text-ink-500">
          {links.match ? t('links.rule', { account, keyword: links.match.keyword }) : t('links.noRule')}
        </p>
      </div>
      <button type="button" className="btn-secondary" onClick={onAssociate}>{t('links.associate')}</button>
    </section>
  );
}
