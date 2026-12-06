// Single source of truth for Hoopoe's themes. tailwind.config.js imports
// this file to build its colour map and the per-theme CSS variables, and
// the contrast tests import it too, so what is tested is what ships.
//
// Every palette is a set of *roles*, not hues: `ink-950` is always the page
// background and `ink-100` the body text, `sage-300` a positive amount,
// `clay-300` a negative one, `-800`/`-900` the tinted badge backgrounds.
// Light themes keep the roles and invert the lightness.
// See docs/superpowers/specs/2026-12-06-theme-picker-design.md.

export const THEME_IDS = ['nocturne', 'ivoire', 'soft'] as const;
export type ThemeId = (typeof THEME_IDS)[number];
export const DEFAULT_THEME: ThemeId = 'nocturne';

export const INK_STEPS = ['950', '900', '850', '800', '700', '600', '500', '400', '300', '200', '100', '50'] as const;
export const TINT_STEPS = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900'] as const;
export type InkStep = (typeof INK_STEPS)[number];
export type TintStep = (typeof TINT_STEPS)[number];
type Tint = Record<TintStep, string>;

export const TINT_PALETTES = ['sage', 'clay', 'amber', 'sky'] as const;

export interface ThemeTokens {
  colorScheme: 'dark' | 'light';
  /** `<meta name="theme-color">` and the pre-paint page colour. */
  metaColor: string;
  colors: {
    ink: Record<InkStep, string>;
    sage: Tint;
    clay: Tint;
    amber: Tint;
    sky: Tint;
    /** Brand accent: primary button, focus ring, active nav, logo. */
    accent: { DEFAULT: string; strong: string; contrast: string };
  };
  fonts: { sans: string; display: string; mono: string };
  radiusSurface: string;
  shadowSoft: string;
  shadowCard: string;
  /** The two radial washes painted on <body>. */
  halo1: string;
  halo2: string;
  noiseOpacity: number;
  focusRingAlpha: number;
}

const FONTS_CLASSIC = {
  sans: "'Hanken Grotesk Variable', 'Hanken Grotesk', system-ui, sans-serif",
  display: "'Fraunces Variable', Fraunces, Georgia, serif",
  mono: "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, monospace",
};

const nocturne: ThemeTokens = {
  colorScheme: 'dark',
  metaColor: '#0b0d11',
  colors: {
    // Warm-cool charcoal base — not pure slate, has a tiny bit of warmth.
    ink: {
      950: '#0b0d11', // page background
      900: '#11141a', // surfaces, cards
      850: '#161a21', // hover / secondary surface
      800: '#1d2230', // borders strong
      700: '#272d3b', // dividers, ring
      600: '#3a4252',
      500: '#5b6478',
      400: '#7c8493',
      300: '#a0a7b4',
      200: '#cdd2db',
      100: '#e6e8ed', // body text
      50: '#f4f5f8', // hero text
    },
    // Sage emerald — softer than tailwind emerald, paper-friendly.
    sage: {
      50: '#eef9f4', 100: '#d6f1e4', 200: '#aee2cb', 300: '#7dd3c0', 400: '#52baa6',
      500: '#349e8b', 600: '#247c6e', 700: '#1d6258', 800: '#194f48', 900: '#16413b',
    },
    // Terracotta — softer than rose for negatives, warm.
    clay: {
      50: '#fcf2ee', 100: '#f7dfd5', 200: '#efbeae', 300: '#e69782', 400: '#dc7861',
      500: '#c75a45', 600: '#a64635', 700: '#83392c', 800: '#693026', 900: '#592a23',
    },
    // Tailwind's default amber and sky, as the app used them before themes.
    amber: {
      50: '#fffbeb', 100: '#fef3c7', 200: '#fde68a', 300: '#fcd34d', 400: '#fbbf24',
      500: '#f59e0b', 600: '#d97706', 700: '#b45309', 800: '#92400e', 900: '#78350f',
    },
    sky: {
      50: '#f0f9ff', 100: '#e0f2fe', 200: '#bae6fd', 300: '#7dd3fc', 400: '#38bdf8',
      500: '#0ea5e9', 600: '#0284c7', 700: '#0369a1', 800: '#075985', 900: '#0c4a6e',
    },
    accent: { DEFAULT: '#7dd3c0', strong: '#aee2cb', contrast: '#0b0d11' },
  },
  fonts: FONTS_CLASSIC,
  radiusSurface: '1rem',
  shadowSoft: '0 1px 2px rgba(0,0,0,0.2), 0 1px 0 rgba(255,255,255,0.03) inset',
  shadowCard: '0 1px 0 rgba(255,255,255,0.04) inset, 0 12px 32px -16px rgba(0,0,0,0.6)',
  halo1: 'rgba(125, 211, 192, 0.06)',
  halo2: 'rgba(220, 120, 97, 0.04)',
  noiseOpacity: 0.5,
  focusRingAlpha: 0.4,
};

// Ivoire calme — brainstorm 2026-10-27, ivory-directions.html option 1.
// Mockup anchors: ivory #faf6ee, sidebar #f3ecdf, paper #fffdf8, rules
// #e7dfcf, ink #2b2823, sage #6f9a82 / deep #4c7561 / light #eef3ec,
// amber #e9a23b, terracotta #c4614a. Text steps are darker than the
// mockup's (#8b8374 secondary, #c4614a negative) so they pass AA.
const AMBER_ON_LIGHT: Tint = {
  50: '#3d2604', 100: '#4d3005', 200: '#6b4309', 300: '#85540c', 400: '#e9a23b',
  500: '#b8740f', 600: '#efc27c', 700: '#f3d39d', 800: '#f1d9ae', 900: '#f8e3bd',
};
const SKY_ON_LIGHT: Tint = {
  50: '#123447', 100: '#1a4760', 200: '#235a78', 300: '#2c6888', 400: '#4a8db3',
  500: '#3f84ab', 600: '#a9cde2', 700: '#c9e0ee', 800: '#dcebf4', 900: '#edf5fa',
};

const ivoire: ThemeTokens = {
  colorScheme: 'light',
  metaColor: '#faf6ee',
  colors: {
    ink: {
      950: '#faf6ee', // ivory page
      900: '#fffdf8', // paper cards
      850: '#f3ecdf', // hover / sidebar ivory
      800: '#e7dfcf', // rules
      700: '#dad0bc',
      600: '#8a8170',
      500: '#6f6757',
      400: '#625a4b',
      300: '#4d473c',
      200: '#3a352d',
      100: '#2b2823', // ink
      50: '#1d1b17',
    },
    sage: {
      50: '#1e3a2d', 100: '#284b3b', 200: '#355e4b', 300: '#476e5b', 400: '#5d8670',
      500: '#6a917b', 600: '#a8c6b3', 700: '#c6dccd', 800: '#dfeade', 900: '#eef3ec',
    },
    clay: {
      50: '#4a1d14', 100: '#5e2619', 200: '#7f3424', 300: '#9e4431', 400: '#b65640',
      500: '#c4614a', 600: '#e0a493', 700: '#ebc3b6', 800: '#f4dcd3', 900: '#faece7',
    },
    amber: AMBER_ON_LIGHT,
    sky: SKY_ON_LIGHT,
    accent: { DEFAULT: '#476e5b', strong: '#355e4b', contrast: '#fffdf8' },
  },
  fonts: FONTS_CLASSIC,
  radiusSurface: '1.125rem',
  shadowSoft: '0 1px 2px rgba(60,40,10,0.06), 0 4px 12px -6px rgba(60,40,10,0.12)',
  shadowCard: '0 1px 2px rgba(60,40,10,0.05), 0 14px 32px -18px rgba(60,40,10,0.22)',
  // The amber "lamp" behind the net worth, and a whisper of sage.
  halo1: 'rgba(240, 170, 70, 0.16)',
  halo2: 'rgba(111, 154, 130, 0.10)',
  noiseOpacity: 0.25,
  focusRingAlpha: 0.75,
};

// Soft — brainstorm 2026-10-27, style-directions.html option C.
// Mockup anchors: lavender #f5f2ff, cards #ffffff, borders #ebe5fb, text
// #1e1a2e, secondary #7a7393, violet #6d4cf6, positive #0f9f75, negative
// #e5484d. Sage carries the green for money; the violet is the accent.
const soft: ThemeTokens = {
  colorScheme: 'light',
  metaColor: '#f5f2ff',
  colors: {
    ink: {
      950: '#f5f2ff', // lavender page
      900: '#ffffff', // cards
      850: '#f1edfc', // hover
      800: '#ebe5fb', // borders
      700: '#dcd4f2',
      600: '#8a83a3',
      500: '#67607f',
      400: '#5b5473',
      300: '#453f5a',
      200: '#322d44',
      100: '#1e1a2e',
      50: '#141120',
    },
    sage: {
      50: '#04392a', 100: '#064a37', 200: '#075c44', 300: '#0b6f52', 400: '#0c8a65',
      500: '#0f9f75', 600: '#7fd3b8', 700: '#b3e6d4', 800: '#cdeee2', 900: '#e3f7ef',
    },
    clay: {
      50: '#5c1013', 100: '#761519', 200: '#961d22', 300: '#b8282e', 400: '#d93a40',
      500: '#e5484d', 600: '#f19a9c', 700: '#f6bfc1', 800: '#fad6d7', 900: '#fdeced',
    },
    amber: AMBER_ON_LIGHT,
    sky: SKY_ON_LIGHT,
    accent: { DEFAULT: '#6d4cf6', strong: '#5a38e0', contrast: '#ffffff' },
  },
  fonts: {
    sans: "'Plus Jakarta Sans Variable', 'Plus Jakarta Sans', system-ui, sans-serif",
    display: "'Plus Jakarta Sans Variable', 'Plus Jakarta Sans', system-ui, sans-serif",
    mono: "'Plus Jakarta Sans Variable', 'Plus Jakarta Sans', system-ui, sans-serif",
  },
  radiusSurface: '18px',
  shadowSoft: '0 1px 2px rgba(76,52,180,0.08), 0 4px 12px -8px rgba(76,52,180,0.25)',
  shadowCard: '0 6px 18px -10px rgba(76,52,180,0.35)',
  halo1: 'rgba(109, 76, 246, 0.08)',
  halo2: 'rgba(15, 159, 117, 0.05)',
  noiseOpacity: 0.2,
  focusRingAlpha: 0.75,
};

export const THEMES: Record<ThemeId, ThemeTokens> = { nocturne, ivoire, soft };

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Tailwind wiring (used by tailwind.config.js)
// ---------------------------------------------------------------------------

export function hexToChannels(hex: string): string {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).join(' ');
}

const ref = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

/** Tailwind `theme.extend.colors`: every step points at a channel variable. */
export function tailwindColors() {
  const scale = <S extends string>(palette: string, steps: readonly S[]) =>
    Object.fromEntries(steps.map((s) => [s, ref(`${palette}-${s}`)])) as Record<S, string>;
  return {
    ink: scale('ink', INK_STEPS),
    sage: scale('sage', TINT_STEPS),
    clay: scale('clay', TINT_STEPS),
    amber: scale('amber', TINT_STEPS),
    sky: scale('sky', TINT_STEPS),
    accent: { DEFAULT: ref('accent'), strong: ref('accent-strong'), contrast: ref('accent-contrast') },
  };
}

function themeVariables(t: ThemeTokens): Record<string, string> {
  const vars: Record<string, string> = { 'color-scheme': t.colorScheme };
  for (const s of INK_STEPS) vars[`--ink-${s}`] = hexToChannels(t.colors.ink[s]);
  for (const p of TINT_PALETTES) {
    for (const s of TINT_STEPS) vars[`--${p}-${s}`] = hexToChannels(t.colors[p][s]);
  }
  vars['--accent'] = hexToChannels(t.colors.accent.DEFAULT);
  vars['--accent-strong'] = hexToChannels(t.colors.accent.strong);
  vars['--accent-contrast'] = hexToChannels(t.colors.accent.contrast);
  vars['--font-sans'] = t.fonts.sans;
  vars['--font-display'] = t.fonts.display;
  vars['--font-mono'] = t.fonts.mono;
  vars['--radius-surface'] = t.radiusSurface;
  vars['--shadow-soft'] = t.shadowSoft;
  vars['--shadow-card'] = t.shadowCard;
  vars['--halo-1'] = t.halo1;
  vars['--halo-2'] = t.halo2;
  vars['--noise-opacity'] = String(t.noiseOpacity);
  vars['--focus-ring-alpha'] = String(t.focusRingAlpha);
  return vars;
}

/** Base-layer CSS: one variable block per theme. Nocturne also owns bare
 *  `:root`, so a missing or unknown data-theme falls back to it. */
export function themeBaseStyles(): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const id of THEME_IDS) {
    const selector = id === DEFAULT_THEME ? `:root, :root[data-theme='${id}']` : `:root[data-theme='${id}']`;
    out[selector] = themeVariables(THEMES[id]);
  }
  return out;
}
