import { Trans, useTranslation } from 'react-i18next';
import { InfoTip } from '../InfoTip';
import { PAINT_COLOR, type AmountMode, type Step } from './constants';
import type { JSX } from 'react';

interface Props {
  step: Step;
  stepIdx: number;
  totalSteps: number;
  amountMode: AmountMode;
  done: boolean;
  canClear: boolean;
  onClear: () => void;
  // Pages step only: how many pages are currently kept.
  keptCount?: number;
}

const AUTO_ADVANCE: Step[] = ['date', 'description'];

// Pinned card describing exactly what to select on the current step, so the
// user never has to scroll up to re-read the instructions.
export function StepInstructions({
  step, stepIdx, totalSteps, amountMode, done, canClear, onClear, keptCount,
}: Props): JSX.Element {
  const { t } = useTranslation('pdf-template');
  const color = PAINT_COLOR[step] ?? '#7dd3c0';
  const variant = step === 'amount' ? (amountMode === 'signed' ? 'Signed' : 'Pair') : '';
  const key = `instructions.${step}`;
  return (
    <div className="mt-3 rounded-lg border border-ink-700 bg-ink-850 p-3 flex flex-wrap items-start gap-x-4 gap-y-2">
      <div className="min-w-0 flex-1 basis-64">
        <div className="text-[11px] uppercase tracking-wide text-ink-400">
          {t('instructions.stepLabel', { n: stepIdx + 1, total: totalSteps })}
        </div>
        <div className="flex items-center gap-2 mt-0.5">
          <span
            aria-hidden="true"
            className="inline-block w-3 h-3 rounded-xs shrink-0"
            style={{ backgroundColor: color }}
          />
          <h3 className="text-base font-semibold text-ink-50 leading-snug">
            <Trans
              i18nKey={`pdf-template:${key}.title${variant}`}
              components={{ 1: <span style={{ color }} /> }}
            />
          </h3>
          <InfoTip text={t(`steps.${step}.tooltip`)} />
        </div>
        <p className="mt-1 text-sm text-ink-300">{t(`${key}.hint${variant}`)}</p>
        {AUTO_ADVANCE.includes(step) && (
          <p className="mt-1 text-xs text-ink-400">{t('instructions.autoAdvance')}</p>
        )}
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <span
          className={
            'px-2 py-0.5 rounded-full border text-xs ' +
            (done
              ? 'border-sage-300/60 text-sage-300 bg-sage-300/10'
              : 'border-ink-600 text-ink-400')
          }
        >
          {step === 'pages'
            ? t('instructions.pagesKept', { count: keptCount ?? 0 })
            : done ? t('instructions.selected') : t('instructions.notDrawn')}
        </span>
        <button
          type="button"
          onClick={onClear}
          disabled={!canClear}
          className="px-3 py-1 rounded-lg border border-ink-700 text-ink-200 text-xs hover:bg-ink-800 transition disabled:opacity-30 disabled:cursor-not-allowed"
        >
          {step === 'header' || step === 'pages' ? t('instructions.reset') : t('instructions.clear')}
        </button>
      </div>
    </div>
  );
}
