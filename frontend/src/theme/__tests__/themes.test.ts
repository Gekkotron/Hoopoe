import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  THEMES,
  THEME_IDS,
  DEFAULT_THEME,
  INK_STEPS,
  TINT_STEPS,
  hexToChannels,
  tailwindColors,
  themeBaseStyles,
} from '../themes';

// The hex values tailwind.config.js shipped before themes existed. Nocturne
// must reproduce them exactly so the default look doesn't move.
const LEGACY_NOCTURNE = {
  ink: {
    950: '#0b0d11', 900: '#11141a', 850: '#161a21', 800: '#1d2230', 700: '#272d3b', 600: '#3a4252',
    500: '#5b6478', 400: '#7c8493', 300: '#a0a7b4', 200: '#cdd2db', 100: '#e6e8ed', 50: '#f4f5f8',
  },
  sage: {
    50: '#eef9f4', 100: '#d6f1e4', 200: '#aee2cb', 300: '#7dd3c0', 400: '#52baa6',
    500: '#349e8b', 600: '#247c6e', 700: '#1d6258', 800: '#194f48', 900: '#16413b',
  },
  clay: {
    50: '#fcf2ee', 100: '#f7dfd5', 200: '#efbeae', 300: '#e69782', 400: '#dc7861',
    500: '#c75a45', 600: '#a64635', 700: '#83392c', 800: '#693026', 900: '#592a23',
  },
  // Tailwind's default amber / sky, used for warnings and info.
  amber: {
    50: '#fffbeb', 100: '#fef3c7', 200: '#fde68a', 300: '#fcd34d', 400: '#fbbf24',
    500: '#f59e0b', 600: '#d97706', 700: '#b45309', 800: '#92400e', 900: '#78350f',
  },
  sky: {
    50: '#f0f9ff', 100: '#e0f2fe', 200: '#bae6fd', 300: '#7dd3fc', 400: '#38bdf8',
    500: '#0ea5e9', 600: '#0284c7', 700: '#0369a1', 800: '#075985', 900: '#0c4a6e',
  },
} as const;

describe('themes', () => {
  it('offers Nocturne, Ivoire calme and Soft, Nocturne first and default', () => {
    expect(THEME_IDS).toEqual(['nocturne', 'ivoire', 'soft']);
    expect(DEFAULT_THEME).toBe('nocturne');
  });

  it('keeps Nocturne identical to the pre-theme palette', () => {
    const c = THEMES.nocturne.colors;
    for (const palette of ['ink', 'sage', 'clay', 'amber', 'sky'] as const) {
      for (const [step, hex] of Object.entries(LEGACY_NOCTURNE[palette])) {
        expect(c[palette][step as keyof (typeof c)[typeof palette]], `${palette}-${step}`).toBe(hex);
      }
    }
    expect(c.accent.DEFAULT).toBe(LEGACY_NOCTURNE.sage[300]);
    expect(c.accent.strong).toBe(LEGACY_NOCTURNE.sage[200]);
    expect(c.accent.contrast).toBe(LEGACY_NOCTURNE.ink[950]);
    expect(THEMES.nocturne.colorScheme).toBe('dark');
  });

  it('defines every step of every palette in every theme', () => {
    for (const id of THEME_IDS) {
      const c = THEMES[id].colors;
      for (const s of INK_STEPS) expect(c.ink[s], `${id} ink-${s}`).toMatch(/^#[0-9a-f]{6}$/);
      for (const p of ['sage', 'clay', 'amber', 'sky'] as const) {
        for (const s of TINT_STEPS) expect(c[p][s], `${id} ${p}-${s}`).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
  });

  it('uses the brainstorm anchors for the light themes', () => {
    expect(THEMES.ivoire.colors.ink['950']).toBe('#faf6ee');
    expect(THEMES.ivoire.colors.ink['900']).toBe('#fffdf8');
    expect(THEMES.ivoire.colors.ink['100']).toBe('#2b2823');
    expect(THEMES.soft.colors.ink['950']).toBe('#f5f2ff');
    expect(THEMES.soft.colors.ink['900']).toBe('#ffffff');
    expect(THEMES.soft.colors.ink['100']).toBe('#1e1a2e');
    expect(THEMES.soft.colors.accent.DEFAULT).toBe('#6d4cf6');
    expect(THEMES.ivoire.colorScheme).toBe('light');
    expect(THEMES.soft.colorScheme).toBe('light');
    expect(THEMES.soft.fonts.sans).toContain('Plus Jakarta Sans');
  });
});

describe('tailwind wiring', () => {
  it('converts hex to space-separated RGB channels', () => {
    expect(hexToChannels('#0b0d11')).toBe('11 13 17');
    expect(hexToChannels('#FFFDF8')).toBe('255 253 248');
  });

  it('points every Tailwind colour at a channel variable with an alpha slot', () => {
    const colors = tailwindColors();
    expect(colors.ink['950']).toBe('rgb(var(--ink-950) / <alpha-value>)');
    expect(colors.sage['300']).toBe('rgb(var(--sage-300) / <alpha-value>)');
    expect(colors.amber['500']).toBe('rgb(var(--amber-500) / <alpha-value>)');
    expect(colors.accent.DEFAULT).toBe('rgb(var(--accent) / <alpha-value>)');
    expect(colors.accent.strong).toBe('rgb(var(--accent-strong) / <alpha-value>)');
    expect(colors.accent.contrast).toBe('rgb(var(--accent-contrast) / <alpha-value>)');
  });

  it('emits one variable block per theme, Nocturne also on bare :root', () => {
    const base = themeBaseStyles();
    const noct = base[":root, :root[data-theme='nocturne']"]!;
    expect(noct['--ink-950']).toBe('11 13 17');
    expect(noct['--accent']).toBe('125 211 192');
    expect(noct['color-scheme']).toBe('dark');
    const ivoire = base[":root[data-theme='ivoire']"]!;
    expect(ivoire['--ink-950']).toBe('250 246 238');
    expect(ivoire['color-scheme']).toBe('light');
    expect(ivoire['--font-display']).toContain('Fraunces');
    const soft = base[":root[data-theme='soft']"]!;
    expect(soft['--font-sans']).toContain('Plus Jakarta Sans');
    expect(soft['--radius-surface']).toBe('18px');
  });
});

describe('index.html pre-paint script', () => {
  const html = readFileSync(resolve(__dirname, '../../../index.html'), 'utf8');

  it('knows every theme id, its meta colour and the storage key', () => {
    expect(html).toContain("'hoopoe.theme'");
    for (const id of THEME_IDS) {
      expect(html, id).toContain(`${id}: '${THEMES[id].metaColor}'`);
    }
  });
});
