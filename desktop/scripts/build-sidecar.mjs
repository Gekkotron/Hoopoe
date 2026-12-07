#!/usr/bin/env node
// Builds a self-contained desktop/sidecar/ directory the Tauri shell can spawn.
//
// Layout produced:
//   desktop/sidecar/node                — bundled Node runtime for the target
//   desktop/sidecar/entry.js            — esbuild bundle of backend/src/entry/tauri.ts
//   desktop/sidecar/node_modules/       — externals Node resolves at runtime
//                                         (native addons + assets — see README)
//   desktop/sidecar/migrations/         — *.sql copied for runMigrations()
//   desktop/sidecar/prebuilds/          — standalone asset files (traineddata etc.)
//   desktop/sidecar/package.json        — declares { "type": "module" } for entry.js
//
// The "prebuilds/" name in PLAN.md is aspirational: native packages like sharp
// only resolve when placed under node_modules/, so the native-addon tree lives
// there. prebuilds/ carries the standalone asset files the app loads by path.
//
// Runs standalone on a dev host — no CI required. Cross-compiling for another
// OS/arch is the packaging workflow's job (see PLAN.md); this script defaults
// to the host platform.
//
// Usage:
//   node desktop/scripts/build-sidecar.mjs
//   NODE_TARGET=v22.23.5 TARGET_OS=darwin TARGET_ARCH=arm64 node desktop/scripts/build-sidecar.mjs

import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkShasumsPin, expectedSha256, verifyFileSha256 } from './node-checksum.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');
const BACKEND = path.join(REPO, 'backend');
const SIDECAR = path.join(REPO, 'desktop', 'sidecar');
const CACHE = path.join(REPO, 'desktop', '.node-cache');

// Bump with a matching SHASUMS_PINS entry in node-checksum.mjs.
const NODE_VERSION = process.env.NODE_TARGET ?? 'v22.23.5';
const TARGET_OS = process.env.TARGET_OS ?? process.platform; // darwin | linux | win32
const TARGET_ARCH = process.env.TARGET_ARCH ?? process.arch; // arm64 | x64

const log = (msg) => console.log(`[build-sidecar] ${msg}`);

function run(cmd, args, opts = {}) {
  // On Windows, npm/curl are shipped as .cmd/.exe launchers; spawn without a
  // shell won't resolve them via PATHEXT. Enabling shell mode is enough — args
  // are still passed as an array, so we don't reintroduce quoting hazards.
  const r = spawnSync(cmd, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    ...opts,
  });
  if (r.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} exited with ${r.status}`);
  }
}

// --- 1. Prepare sidecar dir ---------------------------------------------

log(`target = ${TARGET_OS}-${TARGET_ARCH}, node = ${NODE_VERSION}`);
if (existsSync(SIDECAR)) rmSync(SIDECAR, { recursive: true, force: true });
mkdirSync(SIDECAR, { recursive: true });
mkdirSync(CACHE, { recursive: true });

// --- 2. Fetch the Node binary for the target ----------------------------

function nodeArchiveName() {
  if (TARGET_OS === 'win32') return `node-${NODE_VERSION}-win-${TARGET_ARCH}.zip`;
  const os = TARGET_OS === 'darwin' ? 'darwin' : 'linux';
  return `node-${NODE_VERSION}-${os}-${TARGET_ARCH}.tar.xz`;
}

function nodeDownloadUrl(file) {
  // Official distribution covers common desktop arches. If a future exotic
  // target isn't there, swap the base URL for https://unofficial-builds.nodejs.org/download/release
  return `https://nodejs.org/dist/${NODE_VERSION}/${file}`;
}

// SHASUMS256.txt for NODE_VERSION, checked against the pin in node-checksum.mjs.
// A version without a pin (a NODE_TARGET override) is only checked against
// what nodejs.org serves, with a warning.
function fetchShasums() {
  const cached = path.join(CACHE, `SHASUMS256-${NODE_VERSION}.txt`);
  if (!existsSync(cached)) {
    const url = nodeDownloadUrl('SHASUMS256.txt');
    log(`downloading ${url}`);
    run('curl', ['-fsSL', '-o', cached, url]);
  }
  const text = readFileSync(cached, 'utf8');
  try {
    if (!checkShasumsPin(text, NODE_VERSION)) {
      log(`WARNING: no pinned SHASUMS256.txt hash for ${NODE_VERSION}; trusting nodejs.org's copy`);
    }
  } catch (err) {
    rmSync(cached, { force: true });
    throw err;
  }
  return text;
}

async function downloadNode() {
  const archive = nodeArchiveName();
  const expected = expectedSha256(fetchShasums(), archive);
  const cached = path.join(CACHE, archive);
  if (existsSync(cached)) {
    try {
      await verifyFileSha256(cached, expected);
      log(`node archive cached and verified: ${cached}`);
      return cached;
    } catch (err) {
      log(`discarding cached archive: ${err.message}`);
      rmSync(cached, { force: true });
    }
  }
  const url = nodeDownloadUrl(archive);
  log(`downloading ${url}`);
  run('curl', ['-fsSL', '-o', cached, url]);
  try {
    await verifyFileSha256(cached, expected);
  } catch (err) {
    rmSync(cached, { force: true });
    throw err;
  }
  log(`node archive verified (sha256 ${expected})`);
  return cached;
}

function extractNode(archivePath) {
  const workdir = path.join(CACHE, `${path.basename(archivePath)}.extracted`);
  if (existsSync(workdir)) rmSync(workdir, { recursive: true, force: true });
  mkdirSync(workdir, { recursive: true });
  // Node's Windows archive is a .zip; on Windows the shell is Git-Bash whose
  // GNU tar does NOT understand .zip, so we shell out to PowerShell's
  // Expand-Archive. macOS/Linux use `tar` for .tar.xz.
  if (TARGET_OS === 'win32') {
    run('powershell', [
      '-NoProfile',
      '-Command',
      `Expand-Archive -Path '${archivePath}' -DestinationPath '${workdir}' -Force`,
    ]);
  } else {
    run('tar', ['-xf', archivePath, '-C', workdir]);
  }
  const [top] = readdirSync(workdir);
  const src =
    TARGET_OS === 'win32'
      ? path.join(workdir, top, 'node.exe')
      : path.join(workdir, top, 'bin', 'node');
  const dst = path.join(SIDECAR, TARGET_OS === 'win32' ? 'node.exe' : 'node');
  cpSync(src, dst);
  chmodSync(dst, 0o755);
  log(`node binary → ${path.relative(REPO, dst)}`);
}

extractNode(await downloadNode());

// --- 3. Install runtime deps into desktop/sidecar/node_modules ----------
// Install from BACKEND's committed package.json + package-lock.json via
// `npm ci --omit=dev` so transitive versions are deterministic across
// builds. The previous `npm install --no-package-lock` re-resolved the
// full tree on every build, which turned any upstream major-bump into a
// silent release-blocker (e.g. content-disposition 2.0.1 → 3.0.0 ESM-only
// broke @fastify/static's CJS require path).
//
// After npm ci completes, the sidecar's package.json is overwritten with a
// small shim that sets { type: "module" } (so entry.js loads as ESM) and
// stamps the DESKTOP app version — entry/tauri.ts reads this at boot and
// publishes it on /health so release smoke tests can assert the running
// artifact matches the tag.

const backendPkg = JSON.parse(readFileSync(path.join(BACKEND, 'package.json'), 'utf8'));
const runtimeDeps = backendPkg.dependencies;

const tauriConf = JSON.parse(
  readFileSync(path.join(REPO, 'desktop', 'src-tauri', 'tauri.conf.json'), 'utf8'),
);

cpSync(path.join(BACKEND, 'package.json'), path.join(SIDECAR, 'package.json'));
cpSync(path.join(BACKEND, 'package-lock.json'), path.join(SIDECAR, 'package-lock.json'));

log('installing runtime deps (npm ci --omit=dev, from backend lockfile) …');
run('npm', ['ci', '--omit=dev', '--no-audit', '--no-fund'], { cwd: SIDECAR });

const sidecarPkg = {
  name: 'hoopoe-sidecar',
  private: true,
  version: tauriConf.version,
  type: 'module',
  dependencies: runtimeDeps,
};
writeFileSync(path.join(SIDECAR, 'package.json'), JSON.stringify(sidecarPkg, null, 2));

// --- 4. esbuild the entry ----------------------------------------------

const externals = Object.keys(runtimeDeps);
log(`esbuild entry.js (externals: ${externals.length} packages)`);

const esbuild = path.join(BACKEND, 'node_modules', '.bin', 'esbuild');
run(esbuild, [
  path.join(BACKEND, 'src', 'entry', 'tauri.ts'),
  '--bundle',
  '--platform=node',
  '--format=esm',
  '--target=node22',
  '--sourcemap',
  `--outfile=${path.join(SIDECAR, 'entry.js')}`,
  // Fastify + friends do runtime `require('foo')` on CJS deps. In ESM output
  // esbuild polyfills `require`; make sure any bare specifier stays external
  // so the sidecar's node_modules/ resolves it at runtime.
  ...externals.map((d) => `--external:${d}`),
  // The tsx dev runner and Node's ESM loader see .js imports in .ts sources.
  '--loader:.node=file',
]);

// --- 5. Copy migrations ------------------------------------------------
// runMigrations() resolves ./migrations relative to import.meta.url of
// migrate.js. In the bundle, that URL is desktop/sidecar/entry.js, so the
// resolver looks at desktop/sidecar/migrations/. Copy them there.

const migSrc = path.join(BACKEND, 'src', 'db', 'migrations');
const migDst = path.join(SIDECAR, 'migrations');
mkdirSync(migDst, { recursive: true });
for (const f of readdirSync(migSrc)) {
  if (f.endsWith('.sql')) cpSync(path.join(migSrc, f), path.join(migDst, f));
}
log(`migrations → ${path.relative(REPO, migDst)} (${readdirSync(migDst).length} files)`);

// --- 6. prebuilds/ — standalone asset files ----------------------------
// The native addons live under node_modules/ (see step 3). This directory is
// for asset files the app loads by explicit path — currently reserved for
// tesseract .traineddata packs. The plan mentions PGlite .wasm and pdfjs
// worker; both are resolved via their own package (pglite loads its wasm
// via new URL(..., import.meta.url); pdfjs worker is resolved by its
// package.json exports), so they don't need to be copied here — the packages
// are present in node_modules/.

const prebuilds = path.join(SIDECAR, 'prebuilds');
mkdirSync(prebuilds, { recursive: true });

const traineddata = ['eng.traineddata', 'fra.traineddata'];
for (const t of traineddata) {
  const src = path.join(REPO, t);
  if (existsSync(src)) {
    cpSync(src, path.join(prebuilds, t));
  }
}

// --- 7. Summary --------------------------------------------------------

log('done. To smoke-test:');
log(`  ./desktop/sidecar/node ./desktop/sidecar/entry.js`);
log('  (expect: HOOPOE_PORT=<n> on stdout; curl 127.0.0.1:<n>/health → {ok:true})');
