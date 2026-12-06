import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { THEMES, THEME_IDS, type ThemeId } from '../../theme/themes';
import { useTheme } from '../../theme/theme';

// Three cards backed by native radios, so arrow keys, focus and screen
// readers behave like any radio group. Each swatch paints its own theme's
// colours, whatever theme is active.
function Swatch({ id }: { id: ThemeId }): JSX.Element {
  const c = THEMES[id].colors;
  return (
    <div
      aria-hidden="true"
      className="h-14 w-full rounded-lg border p-2 flex items-end gap-1.5"
      style={{ background: c.ink['950'], borderColor: c.ink['800'] }}
    >
      <div className="flex-1 h-full rounded-md p-1.5 flex flex-col justify-between" style={{ background: c.ink['900'] }}>
        <div className="h-1.5 w-2/3 rounded-full" style={{ background: c.ink['100'] }} />
        <div className="flex gap-1">
          <div className="h-1.5 w-1/3 rounded-full" style={{ background: c.sage['300'] }} />
          <div className="h-1.5 w-1/4 rounded-full" style={{ background: c.clay['300'] }} />
        </div>
      </div>
      <div className="h-5 w-5 rounded-full" style={{ background: c.accent.DEFAULT }} />
    </div>
  );
}

export function ThemePicker(): JSX.Element {
  const { t } = useTranslation('settings');
  const [theme, setTheme] = useTheme();

  return (
    <div role="radiogroup" aria-label={t('settings.appearance.groupLabel')} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      {THEME_IDS.map((id) => {
        const checked = theme === id;
        return (
          <label
            key={id}
            className={`relative flex cursor-pointer flex-col gap-2 rounded-xl border p-3 transition focus-within:ring-2 focus-within:ring-accent/60 ${
              checked ? 'border-accent bg-ink-850' : 'border-ink-800 hover:border-ink-700'
            }`}
          >
            <input
              type="radio"
              name="hoopoe-theme"
              value={id}
              checked={checked}
              onChange={() => setTheme(id)}
              className="sr-only"
            />
            <Swatch id={id} />
            <span className="text-sm font-medium text-ink-100">{t(`settings.appearance.themes.${id}.name`)}</span>
            <span className="text-xs text-ink-400">{t(`settings.appearance.themes.${id}.description`)}</span>
          </label>
        );
      })}
    </div>
  );
}
