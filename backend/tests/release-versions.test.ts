// Every shipped package carries the release version. tauri.conf.json is the
// reference: release.yml refuses a tag that doesn't match it, so the others
// must move with it. Bump them all together (see the header of
// .github/workflows/release.yml).
// The suite is skipped where the repo root is absent (the backend-only
// container image copies just backend/tests).
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (rel: string) => readFileSync(root + rel, 'utf8');
const json = (rel: string) => JSON.parse(read(rel));
const release = (): string => json('desktop/src-tauri/tauri.conf.json').version;

describe.skipIf(!existsSync(`${root}desktop/src-tauri/tauri.conf.json`))('release versions', () => {
  it.each(['backend', 'frontend', 'mcp'])('%s/package.json and its lockfile match tauri.conf.json', (pkg) => {
    expect(json(`${pkg}/package.json`).version).toBe(release());
    const lock = json(`${pkg}/package-lock.json`);
    expect(lock.version).toBe(release());
    expect(lock.packages[''].version).toBe(release());
  });

  it('desktop/src-tauri/Cargo.toml matches tauri.conf.json', () => {
    expect(read('desktop/src-tauri/Cargo.toml')).toMatch(new RegExp(`^version = "${release().replace(/\./g, '\\.')}"$`, 'm'));
  });

  it('the MCP server announces the release version', () => {
    expect(read('mcp/src/index.ts')).toContain(`version: '${release()}'`);
  });
});
