import { useCallback, useState } from 'react';
import { DEFAULT_THEME, THEMES, isThemeId, type ThemeId } from './themes';

// Runtime side of the theme picker. The choice is a per-device preference
// kept in localStorage (like the language), so it applies before sign-in:
// index.html's inline script reads the same key before first paint.

export const THEME_STORAGE_KEY = 'hoopoe.theme';

export function readTheme(): ThemeId {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isThemeId(stored)) return stored;
  } catch {
    // storage blocked (private mode): fall back to the default
  }
  return DEFAULT_THEME;
}

export function applyTheme(id: ThemeId): void {
  document.documentElement.dataset.theme = id;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEMES[id].metaColor);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, id);
  } catch {
    // full or blocked storage: the theme still applies to this session
  }
}

export function useTheme(): [ThemeId, (id: ThemeId) => void] {
  const [theme, setTheme] = useState<ThemeId>(readTheme);
  const choose = useCallback((id: ThemeId) => {
    applyTheme(id);
    setTheme(id);
  }, []);
  return [theme, choose];
}
