import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Supply-chain guard for the CI and release builds. Every third-party action
// is pinned to a full commit SHA (a tag can be moved; a SHA can't), with the
// version in a trailing comment so Dependabot's github-actions updates keep
// bumping both. The toolchains the release installs are pinned to exact
// versions, and the Node runtime bundled into the desktop app has a pinned
// SHASUMS256.txt hash. Same line-based reading as the other workflow tests.

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const workflowsDir = join(repoRoot, '.github', 'workflows');
const workflowFiles = readdirSync(workflowsDir).filter((f) => /\.ya?ml$/.test(f));
const read = (...parts: string[]) => readFileSync(join(repoRoot, ...parts), 'utf8');

/** Every `uses:` value in a workflow, comment included, with its line number. */
function usesLines(file: string): { line: number; ref: string }[] {
  return read('.github', 'workflows', file)
    .split('\n')
    .flatMap((l, i) => {
      const m = /^\s*(?:-\s+)?uses:\s*(.+?)\s*$/.exec(l);
      return m ? [{ line: i + 1, ref: m[1] }] : [];
    });
}

const PINNED = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40} # \S+$/;

describe('GitHub Actions supply-chain pinning', () => {
  describe.each(workflowFiles)('%s', (file) => {
    it('pins every action to a commit SHA with a version comment', () => {
      const uses = usesLines(file);
      expect(uses.length).toBeGreaterThan(0);
      const unpinned = uses.filter(({ ref }) => !ref.startsWith('./') && !PINNED.test(ref));
      expect(unpinned).toEqual([]);
    });

    it('installs no global npm package at a floating version', () => {
      const floating = read('.github', 'workflows', file)
        .split('\n')
        .filter((l) => /npm (install|i) (-g|--global)\b/.test(l))
        .filter((l) => !/@\d+\.\d+\.\d+(\s|$)/.test(l));
      expect(floating).toEqual([]);
    });
  });

  it('builds the desktop app with an exact Rust toolchain', () => {
    const release = read('.github', 'workflows', 'release.yml');
    const step = release.split(/\n(?= {6}- )/).find((s) => /dtolnay\/rust-toolchain@/.test(s));
    expect(step).toBeDefined();
    expect(step).toMatch(/\n\s+toolchain:\s*\d+\.\d+\.\d+\s*\n/);
  });

  it('pins the SHASUMS256.txt hash of the Node version the sidecar bundles', () => {
    const script = read('desktop', 'scripts', 'build-sidecar.mjs');
    const version = /process\.env\.NODE_TARGET \?\? '(v\d+\.\d+\.\d+)'/.exec(script)?.[1];
    expect(version).toBeDefined();
    const pins = read('desktop', 'scripts', 'node-checksum.mjs');
    expect(pins).toMatch(new RegExp(`'${version!.replaceAll('.', '\\.')}': '[0-9a-f]{64}'`));
  });
});
