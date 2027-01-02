import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, it, expect } from 'vitest';

// Every dialog goes through components/Modal (focus trap, focus restore,
// Escape, accessible name). This guard catches a hand-rolled one.
const SRC = join(process.cwd(), 'src');

// Full-screen or role="dialog" on purpose, without being a modal dialog.
const ALLOWED = new Set([
  'components/Modal.tsx',
  // Coach-mark: non-modal by design, the page stays usable under it.
  'components/TourBubble.tsx',
  // Backdrop of the mobile navigation drawer.
  'components/Layout/index.tsx',
]);

const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.tsx') && !f.includes('__tests__'))
  .map((f) => ({ file: relative(SRC, join(SRC, f)).replaceAll('\\', '/'), code: readFileSync(join(SRC, f), 'utf8') }));

describe('dialogs', () => {
  it('are all built on <Modal>', () => {
    const handRolled = sources
      .filter(({ file, code }) => !ALLOWED.has(file) && !/<Modal\b/.test(code))
      .filter(({ code }) => /role="(alert)?dialog"|aria-modal|\bfixed inset-0\b/.test(code))
      .map(({ file }) => file);
    expect(handRolled).toEqual([]);
  });

  it('never set the dialog role by hand next to <Modal>', () => {
    const mixed = sources
      .filter(({ file, code }) => !ALLOWED.has(file) && /role="(alert)?dialog"|aria-modal/.test(code))
      .map(({ file }) => file);
    expect(mixed).toEqual([]);
  });

  it('all have a <ModalTitle>, which names them', () => {
    const unnamed = sources
      .filter(({ file, code }) => file !== 'components/Modal.tsx' && /<Modal\b/.test(code) && !/<ModalTitle\b/.test(code))
      .map(({ file }) => file);
    expect(unnamed).toEqual([]);
  });
});
