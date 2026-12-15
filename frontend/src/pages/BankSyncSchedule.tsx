import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useSettings } from '../lib/useSettings';
import { DEFAULTS } from '../lib/settings';
import { formatDateTime } from '../lib/format';
import type { BankSyncAutoInfo } from './SettingsBankSync-lib';
import type { JSX } from 'react';

// PSD2 lets an aggregator read an account without the user present at most
// 4 times in 24 h; the backend settings schema enforces the same cap.
export const MAX_SYNC_HOURS = 4;

const formatHour = (h: number): string => `${String(h).padStart(2, '0')}:00`;

// Auto-sync schedule block of the bank-sync tab: pick 1 to 4 retrieval hours
// (stored in user settings as bankSyncHours, applied by the backend
// scheduler) and show the previous / next unattended fetch. The
// next-occurrence timestamp is computed server-side (server clock is what
// the scheduler runs on), so a saved change refreshes the status query to
// get the recomputed value.
export function BankSyncSchedule({ auto }: { auto: BankSyncAutoInfo | undefined }): JSX.Element {
  const { t } = useTranslation('settings');
  const qc = useQueryClient();
  const { settings, isReady, mutation } = useSettings();
  // A settings payload from before the hours list existed has no
  // bankSyncHours: fall back to the default instead of crashing the tab.
  const hours = settings.bankSyncHours?.length ? settings.bankSyncHours : [...DEFAULTS.bankSyncHours];
  const busy = !isReady || mutation.isPending;

  const save = (next: number[]): void =>
    mutation.mutate(
      { bankSyncHours: [...new Set(next)].sort((a, b) => a - b) },
      { onSuccess: () => qc.invalidateQueries({ queryKey: ['bank-sync-status'] }) },
    );
  const free = Array.from({ length: 24 }, (_, h) => h).filter((h) => !hours.includes(h));

  return (
    <div data-testid="bank-sync-schedule" className="rounded-lg border border-ink-800/60 p-3 flex flex-col gap-2">
      <div className="label">{t('settings.bankSync.schedule.label')}</div>
      {auto && !auto.enabled ? (
        <p className="text-sm text-ink-400">{t('settings.bankSync.schedule.disabled')}</p>
      ) : (
        <>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm text-ink-200">{t('settings.bankSync.schedule.hourLabel')}</span>
            <ul className="flex items-center gap-1.5 flex-wrap" aria-label={t('settings.bankSync.schedule.hourLabel')}>
              {hours.map((h) => (
                <li
                  key={h}
                  className="flex items-center gap-1 text-sm rounded-full pl-2.5 pr-1 py-0.5 border border-ink-700 bg-ink-900/40 text-ink-100"
                >
                  <span className="tabular-nums">{formatHour(h)}</span>
                  <button
                    type="button"
                    className="rounded-full w-5 h-5 leading-none text-ink-400 hover:text-ink-100 hover:bg-ink-800 disabled:opacity-40 disabled:hover:bg-transparent"
                    aria-label={t('settings.bankSync.schedule.removeHour', { time: formatHour(h) })}
                    title={hours.length === 1 ? t('settings.bankSync.schedule.lastHourHint') : undefined}
                    disabled={busy || hours.length === 1}
                    onClick={() => save(hours.filter((x) => x !== h))}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
            {hours.length < MAX_SYNC_HOURS && (
              <select
                className="input max-w-44"
                aria-label={t('settings.bankSync.schedule.addHour')}
                value=""
                disabled={busy}
                onChange={(e) => {
                  if (e.target.value !== '') save([...hours, Number(e.target.value)]);
                }}
              >
                <option value="" disabled>
                  {`+ ${t('settings.bankSync.schedule.addHour')}`}
                </option>
                {free.map((h) => (
                  <option key={h} value={h}>
                    {formatHour(h)}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="flex flex-col gap-0.5 text-xs text-ink-400">
            <span>
              {auto?.lastSyncedAt
                ? t('settings.bankSync.schedule.lastRun', { date: formatDateTime(auto.lastSyncedAt) })
                : t('settings.bankSync.schedule.neverRun')}
            </span>
            {auto?.nextAt && (
              <span>{t('settings.bankSync.schedule.nextRun', { date: formatDateTime(auto.nextAt) })}</span>
            )}
            {hours.length >= MAX_SYNC_HOURS && <span>{t('settings.bankSync.schedule.maxReached')}</span>}
            <span>{t('settings.bankSync.schedule.hint')}</span>
          </div>
        </>
      )}
    </div>
  );
}
