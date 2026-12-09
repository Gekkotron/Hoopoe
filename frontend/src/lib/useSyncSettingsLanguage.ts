import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettings } from './useSettings';

// Keeps the server's `language` setting in step with the UI language, so
// text the backend renders on its own (inbox API, Discord, WhatsApp) uses
// the language the user reads the app in. Covers both the language switcher
// and the detector's first pick. One attempt per language: a failed PATCH
// rolls the optimistic value back, and retrying on that would loop.
export function useSyncSettingsLanguage(): void {
  const { i18n } = useTranslation();
  const { settings, isReady, patch } = useSettings();
  const lang = i18n.language?.startsWith('fr') ? 'fr' : 'en';
  const attempted = useRef<string | null>(null);

  useEffect(() => {
    if (!isReady || settings.language === lang || attempted.current === lang) return;
    attempted.current = lang;
    patch({ language: lang });
  }, [isReady, settings.language, lang, patch]);
}
