import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { JSX } from 'react';
import { formatDate } from '../lib/format';

export type RangeKey = '1m' | '3m' | '6m' | '12m' | 'all';

/** Explicit inclusive window, picked on the Dashboard ("Custom"). Never
    persisted: Réglages only stores a preset RangeKey. */
export interface CustomRange { from: string; to: string }
export type ChartRange = RangeKey | CustomRange;

export function isCustomRange(range: ChartRange): range is CustomRange {
  return typeof range === 'object';
}

// `months` → the last N COMPLETE calendar months, i.e. [1st of the month N
// months back, last day of the previous month] — the in-progress month is
// excluded, matching the Moyennes mensuelles convention so "donut total
// over N mois" always equals N × the displayed monthly average. This
// applies to 1m too: on Sep 2 the "1m" range is [Aug 1, Aug 31], not a
// rolling 30-day window (which mixed in half of the current month and
// silently shifted the donut/Sankey off the Moyennes total). Neither field
// set → "all time" (no bounds). The display label and "sur X" suffix are
// translated — see rangeSuffixLabel() below — keyed off
// `charts.rangePicker` using a translation-key-safe id (RANGES[i].key with
// the leading digit dropped, e.g. '1m' -> 'm1') since i18next keys can't
// start with a digit. Legacy `'30d'` stored settings are coerced to `'1m'`
// on the backend (see settings/schema.ts).
interface RangeSpec { key: RangeKey; days?: number; months?: number }

export const RANGES: readonly RangeSpec[] = [
  { key: '1m',  months: 1 },
  { key: '3m',  months: 3 },
  { key: '6m',  months: 6 },
  { key: '12m', months: 12 },
  { key: 'all' },
] as const;

const LABEL_KEY: Record<RangeKey, string> = {
  '1m': 'm1',
  '3m': 'm3',
  '6m': 'm6',
  '12m': 'm12',
  all: 'all',
};

function todayMinusDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** ISO YYYY-MM-DD lower bound for a range, or undefined for 'all'. */
export function fromDateFor(range: ChartRange): string | undefined {
  if (isCustomRange(range)) return range.from;
  const r = RANGES.find((x) => x.key === range);
  const now = new Date();
  if (r?.months !== undefined) return isoDate(new Date(now.getFullYear(), now.getMonth() - r.months, 1));
  if (r?.days !== undefined) return todayMinusDays(r.days);
  return undefined;
}

/** ISO YYYY-MM-DD upper bound — last day of the previous month for
    complete-month ranges, undefined for day-based and 'all' ranges
    (those run through today). A custom range ends on its own `to`. */
export function toDateFor(range: ChartRange): string | undefined {
  if (isCustomRange(range)) return range.to;
  const r = RANGES.find((x) => x.key === range);
  if (r?.months === undefined) return undefined;
  const now = new Date();
  return isoDate(new Date(now.getFullYear(), now.getMonth(), 0));
}

/** Short human label for the "sur X" affordance ("sur 30 j" / "depuis l'ouverture").
    `t` must be bound to (or declare) the 'charts' namespace. */
export function rangeSuffixLabel(range: ChartRange, t: TFunction): string {
  if (isCustomRange(range)) {
    return t('rangePicker.suffix.custom', { ns: 'charts', from: formatDate(range.from), to: formatDate(range.to) });
  }
  return t(`rangePicker.suffix.${LABEL_KEY[range]}`, { ns: 'charts' });
}

interface Props {
  /** null when none of the presets is active (a custom range is). */
  value: RangeKey | null;
  onChange: (r: RangeKey) => void;
  /** Optional aria-label for the wrapping group. */
  ariaLabel?: string;
}

export function RangePicker({ value, onChange, ariaLabel }: Props): JSX.Element {
  const { t } = useTranslation('charts');
  return (
    <div
      role="group"
      aria-label={ariaLabel ?? t('rangePicker.ariaLabel')}
      className="inline-flex rounded-lg border border-ink-800 bg-ink-900/60 p-0.5 text-xs"
    >
      {RANGES.map((r) => (
        <button
          key={r.key}
          type="button"
          onClick={() => onChange(r.key)}
          aria-pressed={value === r.key}
          className={`px-2.5 py-1.5 rounded-md transition font-mono ${
            value === r.key
              ? 'bg-ink-850 text-ink-100'
              : 'text-ink-400 hover:text-ink-100'
          }`}
        >
          {t(`rangePicker.labels.${LABEL_KEY[r.key]}`)}
        </button>
      ))}
    </div>
  );
}
