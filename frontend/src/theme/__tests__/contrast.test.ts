import { describe, it, expect } from 'vitest';
import { THEMES, type ThemeId, type ThemeTokens } from '../themes';
import { composite, contrastRatio } from '../contrast';

// WCAG AA on the light themes, over the class pairings the app really uses
// (grep the codebase for the class names quoted in each label). Alpha
// backgrounds are composited onto the surface they sit on, the way the
// browser paints them.

type Pair = { label: string; fg: string; bg: string; min: number };

const TEXT = 4.5;
const NON_TEXT = 3;

function pairs(t: ThemeTokens): Pair[] {
  const { ink, sage, clay, amber, sky, accent } = t.colors;
  const grounds = {
    'page ink-950': ink['950'],
    'card ink-900': ink['900'],
    'hover ink-850': ink['850'],
    'surface ink-900/60 on page': composite(ink['900'], 0.6, ink['950']),
  };
  const out: Pair[] = [];
  const textOnGrounds: Record<string, string> = {
    'text-ink-50': ink['50'],
    'text-ink-100': ink['100'],
    'text-ink-200': ink['200'],
    'text-ink-300': ink['300'],
    'text-ink-400': ink['400'],
    'text-ink-500': ink['500'],
    'text-sage-200': sage['200'],
    'text-sage-300': sage['300'],
    'text-clay-200': clay['200'],
    'text-clay-300': clay['300'],
    'text-amber-100': amber['100'],
    'text-amber-200': amber['200'],
    'text-amber-300': amber['300'],
    'text-sky-200': sky['200'],
    'text-sky-300': sky['300'],
    'text-accent': accent.DEFAULT,
  };
  for (const [fgName, fg] of Object.entries(textOnGrounds)) {
    for (const [bgName, bg] of Object.entries(grounds)) {
      out.push({ label: `${fgName} on ${bgName}`, fg, bg, min: TEXT });
    }
  }
  for (const [bgName, bg] of Object.entries(grounds)) {
    // Muted hints and disabled-looking labels: held to the non-text bar.
    out.push({ label: `text-ink-600 on ${bgName}`, fg: ink['600'], bg, min: NON_TEXT });
  }
  out.push(
    // Buttons and badges (index.css @layer components).
    { label: '.btn-primary text', fg: accent.contrast, bg: accent.DEFAULT, min: TEXT },
    { label: '.btn-primary:hover text', fg: accent.contrast, bg: accent.strong, min: TEXT },
    { label: 'text-ink-950 on bg-sage-300', fg: ink['950'], bg: sage['300'], min: TEXT },
    {
      label: '.btn-danger text',
      fg: clay['200'],
      bg: composite(clay['800'], 0.4, ink['950']),
      min: TEXT,
    },
    {
      label: '.badge-sage text',
      fg: sage['200'],
      bg: composite(sage['900'], 0.3, ink['900']),
      min: TEXT,
    },
    {
      label: '.badge-clay text',
      fg: clay['200'],
      bg: composite(clay['900'], 0.3, ink['900']),
      min: TEXT,
    },
    {
      label: 'amber warning box (text-amber-300 on bg-amber-900/25)',
      fg: amber['300'],
      bg: composite(amber['900'], 0.25, ink['950']),
      min: TEXT,
    },
    {
      label: 'nav badge (text-clay-200 on bg-clay-500/25)',
      fg: clay['200'],
      bg: composite(clay['500'], 0.25, ink['950']),
      min: TEXT,
    },
    // Non-text: progress bars and the focus ring (WCAG 1.4.11).
    { label: 'bg-sage-500 bar on card', fg: sage['500'], bg: ink['900'], min: NON_TEXT },
    { label: 'bg-clay-500 bar on card', fg: clay['500'], bg: ink['900'], min: NON_TEXT },
    { label: 'bg-amber-500 bar on card', fg: amber['500'], bg: ink['900'], min: NON_TEXT },
    {
      label: 'focus ring on page',
      fg: composite(accent.DEFAULT, t.focusRingAlpha, ink['950']),
      bg: ink['950'],
      min: NON_TEXT,
    },
  );
  return out;
}

const LIGHT: ThemeId[] = ['ivoire', 'soft'];

describe.each(LIGHT)('%s theme meets WCAG AA', (id) => {
  const theme = THEMES[id];
  it.each(pairs(theme).map((p) => [p.label, p] as const))('%s', (_label, p) => {
    const ratio = contrastRatio(p.fg, p.bg);
    expect(ratio, `${p.fg} on ${p.bg} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(p.min);
  });
});

describe('contrast helpers', () => {
  it('black on white is 21:1 and a colour on itself is 1:1', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#7dd3c0', '#7dd3c0')).toBeCloseTo(1, 5);
  });

  it('is symmetric', () => {
    expect(contrastRatio('#2b2823', '#faf6ee')).toBeCloseTo(contrastRatio('#faf6ee', '#2b2823'), 10);
  });

  it('composites an alpha colour over its background', () => {
    expect(composite('#ffffff', 0.5, '#000000')).toBe('#808080');
    expect(composite('#ff0000', 1, '#00ff00')).toBe('#ff0000');
    expect(composite('#ff0000', 0, '#00ff00')).toBe('#00ff00');
  });
});
