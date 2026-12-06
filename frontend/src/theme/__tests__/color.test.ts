import { describe, it, expect } from 'vitest';
import { themeColor, themeFont } from '../color';

describe('themeColor', () => {
  it('references the theme channel variable, opaque by default', () => {
    expect(themeColor('sage', '300')).toBe('rgb(var(--sage-300))');
    expect(themeColor('ink', '950')).toBe('rgb(var(--ink-950))');
  });

  it('adds an alpha when asked', () => {
    expect(themeColor('clay', '400', 0.25)).toBe('rgb(var(--clay-400) / 0.25)');
  });

  it('exposes the theme font stacks', () => {
    expect(themeFont).toEqual({
      sans: 'var(--font-sans)',
      display: 'var(--font-display)',
      mono: 'var(--font-mono)',
    });
  });
});
