import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { THEME_STORAGE_KEY, applyTheme, readTheme, useTheme } from '../theme';
import { THEMES } from '../themes';

function metaThemeColor(): HTMLMetaElement | null {
  return document.querySelector('meta[name="theme-color"]');
}

beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  metaThemeColor()?.remove();
  const meta = document.createElement('meta');
  meta.name = 'theme-color';
  meta.content = '#0b0d11';
  document.head.appendChild(meta);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('readTheme', () => {
  it('defaults to nocturne when nothing is stored', () => {
    expect(readTheme()).toBe('nocturne');
  });

  it('returns a stored valid theme', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'ivoire');
    expect(readTheme()).toBe('ivoire');
  });

  it('ignores an unknown stored value', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'solarized');
    expect(readTheme()).toBe('nocturne');
  });

  it('survives a localStorage that throws', () => {
    vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    expect(readTheme()).toBe('nocturne');
  });
});

describe('applyTheme', () => {
  it('sets data-theme on <html>, the meta theme-color and persists', () => {
    applyTheme('soft');
    expect(document.documentElement.dataset.theme).toBe('soft');
    expect(metaThemeColor()?.content).toBe(THEMES.soft.metaColor);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('soft');
  });

  it('still applies when storage is unavailable', () => {
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    applyTheme('ivoire');
    expect(document.documentElement.dataset.theme).toBe('ivoire');
  });
});

describe('useTheme', () => {
  it('starts from the stored theme and switches on demand', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'ivoire');
    const { result } = renderHook(() => useTheme());
    expect(result.current[0]).toBe('ivoire');
    act(() => result.current[1]('nocturne'));
    expect(result.current[0]).toBe('nocturne');
    expect(document.documentElement.dataset.theme).toBe('nocturne');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('nocturne');
  });
});
