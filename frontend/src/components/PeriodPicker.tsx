import { useTranslation } from 'react-i18next';
import type { JSX } from 'react';
import { todayLocalIso } from '../lib/dates';
import { RangePicker } from './RangePicker';
import { fromDateFor, isCustomRange, type ChartRange } from './rangeUtils';

interface Props {
  value: ChartRange;
  onChange: (r: ChartRange) => void;
}

function oneYearBefore(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${Number(y) - 1}-${m}-${d}`;
}

// The Dashboard's period control: the shared presets plus a "Custom" chip
// that reveals two date inputs. Opening Custom seeds the window from the
// active preset (or the last 12 months for "All") so the charts don't jump.
export function PeriodPicker({ value, onChange }: Props): JSX.Element {
  const { t } = useTranslation('charts');
  const custom = isCustomRange(value) ? value : null;
  const today = todayLocalIso();

  const startCustom = () => {
    if (custom) return;
    const from = fromDateFor(value) ?? oneYearBefore(today);
    onChange({ from, to: today });
  };

  const setFrom = (from: string) => {
    if (!custom || !from) return;
    onChange({ from, to: custom.to < from ? from : custom.to });
  };
  const setTo = (to: string) => {
    if (!custom || !to) return;
    onChange({ from: custom.from > to ? to : custom.from, to });
  };

  return (
    <div className="flex items-center gap-2 flex-wrap">
      <div className="inline-flex items-center gap-0.5">
        <RangePicker value={custom ? null : (value as Exclude<ChartRange, object>)} onChange={onChange} />
        <button
          type="button"
          onClick={startCustom}
          aria-pressed={custom !== null}
          className={`ml-1 px-2.5 py-1.5 rounded-md border text-xs font-mono transition ${
            custom
              ? 'border-ink-700 bg-ink-850 text-ink-100'
              : 'border-ink-800 bg-ink-900/60 text-ink-400 hover:text-ink-100'
          }`}
        >
          {t('rangePicker.labels.custom')}
        </button>
      </div>
      {custom && (
        <div className="inline-flex items-center gap-1.5 text-xs">
          <input
            type="date"
            aria-label={t('rangePicker.customFrom')}
            value={custom.from}
            max={custom.to}
            onChange={(e) => setFrom(e.target.value)}
            className="input-sm w-[9.5rem] font-mono"
          />
          <span className="text-ink-500" aria-hidden>→</span>
          <input
            type="date"
            aria-label={t('rangePicker.customTo')}
            value={custom.to}
            min={custom.from}
            onChange={(e) => setTo(e.target.value)}
            className="input-sm w-[9.5rem] font-mono"
          />
        </div>
      )}
    </div>
  );
}
