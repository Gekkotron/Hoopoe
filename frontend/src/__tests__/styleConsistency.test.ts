// Guards the shared look against drift. Every screen should paint with the
// theme tokens (src/theme/themes.ts) and reuse the patterns in index.css, so
// that Nocturne, Ivoire and Soft all look finished everywhere. These rules
// scan the component sources, the same way the build-deps guard does.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const SRC = resolve(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === '__tests__' || name === 'test' ? [] : sourceFiles(path);
    }
    return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [path] : [];
  });
}

const FILES = sourceFiles(SRC).map((path) => ({
  path: relative(SRC, path),
  text: readFileSync(path, 'utf8'),
}));

/** `file:line: match` for every match of `re` in the scanned sources. */
function offenders(re: RegExp, files = FILES): string[] {
  return files.flatMap(({ path, text }) =>
    text.split('\n').flatMap((line, i) =>
      [...line.matchAll(re)].map((m) => `${path}:${i + 1}: ${m[0]}`),
    ),
  );
}

describe('style consistency', () => {
  it('scans the component sources', () => {
    expect(FILES.length).toBeGreaterThan(100);
  });

  it('paints modal backdrops with the themed scrim, not black', () => {
    // bg-black dims the light themes to grey; bg-ink-950/70 + blur washes
    // the page in the theme's own background colour.
    expect(offenders(/\bbg-black\/\d+/g)).toEqual([]);
  });

  it('uses only the themed colour palettes', () => {
    // ink, sage, clay, amber and sky follow the theme; Tailwind's stock
    // palettes stay the same colour in every theme.
    const stock =
      /\b(?:text|bg|border|ring|fill|stroke|from|via|to|divide|outline|placeholder|decoration)-(?:slate|gray|zinc|neutral|stone|red|orange|yellow|lime|green|emerald|teal|cyan|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/g;
    expect(offenders(stock)).toEqual([]);
  });

  it('keeps hex colours out of inline styles', () => {
    // An inline hex pins one theme's colour (the PDF builder stayed dark
    // on the light themes). User-chosen category colours are variables,
    // not literals, so they are unaffected.
    expect(offenders(/style=\{\{[^}]*(?:color|background(?:Color)?):\s*['"]#[0-9a-fA-F]{3,8}['"]/g)).toEqual([]);
  });

  it('gives dialogs the shared title size', () => {
    // Every dialog titles itself with `display text-xl text-ink-50`; a
    // 14px serif title reads as a label, not a heading.
    const dialogs = FILES.filter(({ text }) => text.includes('role="dialog"'));
    expect(offenders(/\bdisplay text-sm\b/g, dialogs)).toEqual([]);
  });

  it('titles every page with .page-title', () => {
    // Full-screen cards (login, TOTP step, lock screen) have their own
    // compact heading; every routed page uses the shared page title.
    const cards = new Set(['pages/Login.tsx', 'pages/LoginTotpStep.tsx', 'components/LockScreen.tsx']);
    const pages = FILES.filter(({ path }) => !cards.has(path));
    const h1s = offenders(/<h1\b[^>]*>/g, pages);
    expect(h1s.filter((h1) => !/className="[^"]*\bpage-title\b/.test(h1))).toEqual([]);
  });
});
