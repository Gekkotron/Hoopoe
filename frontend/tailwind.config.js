import { tailwindColors, themeBaseStyles } from './src/theme/themes.ts';

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        // Per theme (src/theme/themes.ts): Hanken Grotesk, or Plus Jakarta Sans in Soft
        sans: ['var(--font-sans)'],
        // Fraunces for display figures and italic emphasis (Plus Jakarta Sans in Soft)
        display: ['var(--font-display)'],
        // JetBrains Mono for tabular amounts (Plus Jakarta Sans in Soft)
        mono: ['var(--font-mono)'],
      },
      // Every colour points at an RGB-channel CSS variable, switched per
      // theme by <html data-theme>. Values live in src/theme/themes.ts.
      colors: tailwindColors(),
      boxShadow: {
        'soft': 'var(--shadow-soft)',
        'card': 'var(--shadow-card)',
      },
      borderRadius: {
        'surface': 'var(--radius-surface)',
      },
      backgroundImage: {
        'noise':
          // Tiny SVG noise overlay baked as data URI — no external request.
          "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.045 0'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>\")",
      },
    },
  },
  plugins: [
    // Per-theme variable blocks (:root[data-theme=…]); see src/theme/themes.ts.
    ({ addBase }) => addBase(themeBaseStyles()),
  ],
};
