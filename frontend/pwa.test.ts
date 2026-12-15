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

// Bare package specifiers a source file loads, in every form: static and
// side-effect imports and `export … from` re-exports (indented or not),
// dynamic import(), and require() / require.resolve() (which also covers TS
// `import x = require(…)`). Dynamic loads accept a template-literal specifier
// unless it interpolates, since that cannot be checked statically. An
// import/export statement must start its line, so a quoted import inside a
// string (like the fixtures below) does not count. Relative paths and node:
// builtins are not packages.
function packageImports(source: string): string[] {
  const pattern =
    /^[ \t]*(?:import|export)\s[^;'"]*?\bfrom\s*['"]([^'"]+)['"]|^[ \t]*import\s*['"]([^'"]+)['"]|(?<![\w$])(?:import|require(?:\s*\.\s*resolve)?)\s*\(\s*['"`]([^'"`$]+)['"`]/gm;
  return [...source.matchAll(pattern)]
    .map((m) => m.slice(1).find((spec) => spec !== undefined)!)
    .filter((spec) => !spec.startsWith('.') && !spec.startsWith('node:'));
}

// A package that resolves only because npm hoisted it out of another
// package's dependencies (workbox-build, via vite-plugin-pwa) breaks the
// build and this test the day that package drops or moves it.
describe('node-side build files', () => {
  it('sees every import and re-export form', () => {
    // This file is itself scanned below: spell the dynamic calls through a
    // variable so the fixtures don't read as imports of this file.
    const dynamic = 'import';
    const req = 'require';
    const source = [
      "import { a } from 'static-single';",
      'import { b } from "static-double";',
      'import {\n  c,\n  d,\n} from "multi-line";',
      "import type { E } from '@scope/types/sub';",
      "import 'side-effect-single';",
      'import "side-effect-double";',
      "export { f } from 're-export';",
      'export * from "re-export-all";',
      `const g = await ${dynamic}('dynamic-single');`,
      `const h = () => ${dynamic}( "dynamic-double" );`,
      "import { i } from './relative';",
      "import { j } from 'node:fs';",
      `const k = ${dynamic}('../relative-dynamic');`,
      `const l = await ${dynamic}(\`dynamic-backtick\`);`,
      `const m = await ${dynamic}(\`./locale-\${'$'}{lang}\`);`,
      "  import { n } from 'indented-static';",
      "\timport 'indented-side-effect';",
      "  export * from 'indented-re-export';",
      `const o = ${req}('cjs-require');`,
      `const p = ${req}.resolve("cjs-resolve");`,
      `import q = ${req}('ts-import-equals');`,
      `const r = ${req}(\`cjs-backtick\`);`,
      `const s = ${req}('./relative-require');`,
    ].join('\n');
    expect(packageImports(source)).toEqual([
      'static-single', 'static-double', 'multi-line', '@scope/types/sub',
      'side-effect-single', 'side-effect-double', 're-export', 're-export-all',
      'dynamic-single', 'dynamic-double', 'dynamic-backtick',
      'indented-static', 'indented-side-effect', 'indented-re-export',
      'cjs-require', 'cjs-resolve', 'ts-import-equals', 'cjs-backtick',
    ]);
  });

  const readJson = (file: string) => JSON.parse(readFileSync(join(here, file), 'utf8'));

  it('import only packages that package.json declares', () => {
    const pkg = readJson('package.json');
    const declared = new Set(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }));
    const files: string[] = readJson('tsconfig.node.json').include;
    const undeclared: string[] = [];
    for (const file of files) {
      const source = readFileSync(join(here, file), 'utf8');
      for (const spec of packageImports(source)) {
        const parts = spec.split('/');
        const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
        if (!declared.has(name)) undeclared.push(`${file}: ${name}`);
      }
    }
    expect(files.length).toBeGreaterThan(0);
    expect(undeclared).toEqual([]);
  });
});
