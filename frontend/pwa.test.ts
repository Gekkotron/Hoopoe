import { describe, it, expect, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getManifest } from 'workbox-build';
import { emojiDataChunk, pwaWorkbox } from './pwa.ts';

// The emoji picker's name lists are lazy chunks: the service worker must not
// precache them, or every installed client downloads ~1.2 MB on install even
// if it never opens a picker. Runs the real workbox manifest builder over a
// fake build output. Lives next to pwa.ts (not in src/) so the node
// tsconfig project that owns pwa.ts and vite.config.ts type-checks it.

const here = dirname(fileURLToPath(import.meta.url));

const dist = mkdtempSync(join(tmpdir(), 'hoopoe-pwa-'));
afterAll(() => rmSync(dist, { recursive: true, force: true }));

function emit(path: string): void {
  mkdirSync(join(dist, path, '..'), { recursive: true });
  writeFileSync(join(dist, path), 'x');
}

describe('PWA precache', () => {
  it('names the emojibase chunks after their language', () => {
    expect(emojiDataChunk('/app/node_modules/emojibase-data/en/compact.json')).toBe('emoji-data-en');
    expect(emojiDataChunk('C:\\app\\node_modules\\emojibase-data\\fr\\compact.json')).toBe('emoji-data-fr');
    expect(emojiDataChunk('/app/node_modules/react/index.js')).toBeUndefined();
    expect(emojiDataChunk('/app/src/lib/emojiCatalog.ts')).toBeUndefined();
  });

  it('precaches the app shell but not the emoji chunks', async () => {
    for (const f of [
      'index.html', 'assets/index-a1b2.js', 'assets/index-c3d4.css', 'assets/Rules-e5f6.js',
      'assets/emoji-data-en-1a2b.js', 'assets/emoji-data-fr-3c4d.js',
    ]) emit(f);
    const { globPatterns, globIgnores } = pwaWorkbox;
    const { manifestEntries } = await getManifest({ globDirectory: dist, globPatterns, globIgnores });
    const urls = (manifestEntries ?? []).map((e) => (typeof e === 'string' ? e : e.url)).sort();
    expect(urls).toEqual([
      'assets/Rules-e5f6.js', 'assets/index-a1b2.js', 'assets/index-c3d4.css', 'index.html',
    ]);
  });

  it('caches the emoji chunks at runtime once a picker loads them', () => {
    const rule = pwaWorkbox.runtimeCaching.find((r) => r.urlPattern.test('/assets/emoji-data-fr-3c4d.js'));
    expect(rule?.handler).toBe('CacheFirst');
    expect(pwaWorkbox.runtimeCaching.some((r) => r.urlPattern.test('/api/emoji-data-x.js'))).toBe(false);
  });

  it('is what vite.config.ts uses', () => {
    const viteConfig = readFileSync(join(here, 'vite.config.ts'), 'utf8');
    expect(viteConfig).toMatch(/workbox:\s*pwaWorkbox\b/);
    expect(viteConfig).toMatch(/emojiDataChunk\(id\)/);
  });
});
