import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemePicker } from '../ThemePicker';
import { THEME_STORAGE_KEY } from '../../../theme/theme';
import { pinLocale } from '../../../test/i18n';

pinLocale('settings');

beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.theme;
});

describe('ThemePicker', () => {
  it('lists the three themes as a radio group with Nocturne checked by default', () => {
    render(<ThemePicker />);
    expect(screen.getByRole('radiogroup', { name: /thème/i })).toBeInTheDocument();
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(3);
    expect(screen.getByRole('radio', { name: /nocturne/i })).toBeChecked();
    expect(screen.getByRole('radio', { name: /ivoire calme/i })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: /soft/i })).not.toBeChecked();
  });

  it('reflects the stored theme', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'soft');
    render(<ThemePicker />);
    expect(screen.getByRole('radio', { name: /soft/i })).toBeChecked();
  });

  it('applies and persists a choice immediately', async () => {
    const u = userEvent.setup();
    render(<ThemePicker />);
    await u.click(screen.getByRole('radio', { name: /ivoire calme/i }));
    expect(screen.getByRole('radio', { name: /ivoire calme/i })).toBeChecked();
    expect(document.documentElement.dataset.theme).toBe('ivoire');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('ivoire');
  });

  it('moves between themes with the arrow keys', async () => {
    const u = userEvent.setup();
    render(<ThemePicker />);
    await u.click(screen.getByRole('radio', { name: /nocturne/i }));
    await u.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: /ivoire calme/i })).toBeChecked();
    expect(document.documentElement.dataset.theme).toBe('ivoire');
  });
});
