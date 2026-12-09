import { useTranslation } from 'react-i18next';
import type { EnvelopeReportRow } from '../../../api/types';
import { formatAmount } from '../../../lib/format';
import { formatSignedMoney, computeTargetProgress, suggestedAssignmentDelta } from '../envelope-math';
import type { JSX } from 'react';

export function EnvelopeRow(props: {
  row: EnvelopeReportRow;
  currentMonth?: string;                          // "YYYY-MM" — required for the fill-goal CTA
  assignmentSlot: React.ReactNode;
  onReallocateClick: (row: EnvelopeReportRow) => void;
  onSettingsClick: (row: EnvelopeReportRow) => void;
  onFillGoal?: (row: EnvelopeReportRow, newAssignment: string) => void;
}): JSX.Element {
  const { t } = useTranslation('budgets');
  const { row } = props;
  const progress = computeTargetProgress(row, t);
  const balanceNegative = Number(row.balance) < 0;
  const absorbed = row.overspendPolicy === 'reallocate_manual' && Number(row.absorbedByPool) > 0;
  const delta = props.currentMonth && props.onFillGoal
    ? suggestedAssignmentDelta(row, props.currentMonth)
    : 0;
  const canFill = delta > 0.005;
  const newAssignmentIfFilled = canFill
    ? (Number(row.assignment) + delta).toFixed(2)
    : null;
  return (
    <div className="surface p-4 flex flex-col gap-2">
      <div className="grid grid-cols-[1fr_80px_120px_100px_100px_40px] items-center gap-3 text-sm">
        <div className="text-ink-50 font-medium truncate">{row.categoryName}</div>
        <div className="text-ink-400 text-right">{formatAmount(row.balancePriorMonth)}</div>
        <div>{props.assignmentSlot}</div>
        <div className="text-ink-400 text-right">{formatAmount(row.spend)}</div>
        <div className={`text-right ${balanceNegative ? 'text-clay-300' : 'text-sage-300'}`}>
          {absorbed
            ? <span className="text-clay-300">⚠ {t('envelopes.row.absorbed')}</span>
            : formatSignedMoney(row.balance)}
        </div>
        <div className="flex justify-end gap-1">
          <button
            aria-label={t('envelopes.row.reallocateAriaLabel')}
            className="btn-ghost !py-1 !px-1.5 text-xs"
            onClick={() => props.onReallocateClick(row)}
          >→</button>
          <button
            aria-label={t('envelopes.row.settingsAriaLabel')}
            className="btn-ghost !py-1 !px-1.5 text-xs"
            onClick={() => props.onSettingsClick(row)}
          >⋯</button>
        </div>
      </div>
      {progress && (
        <div className="flex items-center gap-2 text-xs text-ink-400">
          <div className="flex-1 h-1.5 bg-ink-800 rounded-sm">
            <div
              className="h-full bg-sage-500 rounded-sm"
              style={{ width: `${(progress.pct * 100).toFixed(0)}%` }}
            />
          </div>
          <span>{progress.label}</span>
          {canFill && newAssignmentIfFilled && (
            <button
              type="button"
              className="btn-ghost !py-0.5 !px-2 text-xs text-sage-300"
              onClick={() => props.onFillGoal!(row, newAssignmentIfFilled)}
              title={t('envelopes.row.fillGoalTitle', { amount: formatAmount(delta.toFixed(2)) })}
            >
              {t('envelopes.row.fillGoalButton', { amount: formatAmount(delta.toFixed(2)) })}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
