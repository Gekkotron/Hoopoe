import { useTranslation } from 'react-i18next';
import { type Step } from './constants';
import type { JSX } from 'react';

interface Props {
  steps: Step[];
  currentStep: Step;
  isDone: (s: Step) => boolean;
  canGoTo: (s: Step) => boolean;
  onSelect: (s: Step) => void;
}

export function StepIndicator({ steps, currentStep, isDone, canGoTo, onSelect }: Props): JSX.Element {
  const { t } = useTranslation('pdf-template');
  return (
    <ol className="flex flex-wrap gap-1.5 text-xs">
      {steps.map((s, i) => {
        const active = s === currentStep;
        const done = !active && isDone(s);
        const reachable = canGoTo(s);
        return (
          <li key={s}>
            <button
              type="button"
              aria-current={active ? 'step' : undefined}
              disabled={!reachable}
              onClick={() => onSelect(s)}
              className={
                'px-2.5 py-1 rounded-full border transition whitespace-nowrap disabled:cursor-not-allowed ' +
                (active
                  ? 'bg-sage-300 text-ink-950 border-sage-300 font-semibold'
                  : done
                  ? 'border-sage-300/60 text-sage-300 hover:bg-sage-300/10'
                  : reachable
                  ? 'border-ink-600 text-ink-200 hover:bg-ink-850'
                  : 'border-ink-700 text-ink-500 opacity-60')
              }
            >
              {done ? '✓' : i + 1}. {t(`steps.${s}.short`)}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
