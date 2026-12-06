import type { InkStep, TintStep } from './themes';

// For SVG charts that set colours as attributes: a value that follows the
// active theme, e.g. themeColor('sage', '300') → 'rgb(var(--sage-300))'.
export function themeColor(palette: 'ink', step: InkStep, alpha?: number): string;
export function themeColor(palette: 'sage' | 'clay' | 'amber' | 'sky', step: TintStep, alpha?: number): string;
export function themeColor(palette: string, step: string, alpha?: number): string {
  const v = `var(--${palette}-${step})`;
  return alpha === undefined ? `rgb(${v})` : `rgb(${v} / ${alpha})`;
}

export const themeFont = {
  sans: 'var(--font-sans)',
  display: 'var(--font-display)',
  mono: 'var(--font-mono)',
} as const;
