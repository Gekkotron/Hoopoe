// Tauri desktop entry point. The Rust shell spawns this binary, parses the
// `HOOPOE_PORT=<n>` line from stdout to learn where the backend bound, then
// points its WebView at http://127.0.0.1:<port>. On window close the shell
// sends SIGTERM — we close Fastify cleanly and exit.
//
// Env is pinned here (not read from the shell) because Tauri users don't set
// env vars — the desktop distribution is a single embedded configuration:
// PGlite driver, no auth, data under DATA_DIR (defaults to CWD).
import {
  mkdir, writeFile, unlink, rm, rename, readFile,
} from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { dataDir } from '../dataDir.js';
import { acquireSingleInstanceLock, AlreadyRunningError } from './singleInstance.js';
import { startParentWatchdog } from './parentWatchdog.js';
import { runUnlockServer } from './unlockServer.js';
import { LAUNCH_TOKEN_ENV, assertLaunchToken } from '../http/launchToken.js';
import {
  readMarker, hasSnapshot, clearEncryption, readSnapshot, writeSnapshot,
} from '../db/snapshotStore.js';
import { encryptBuffer, decryptBuffer } from '../lib/binaryEnvelope.js';
import {
  ensureSessionSecret,
  writeSessionSecretFile,
  LEGACY_TAURI_SESSION_SECRET,
  type SessionSecretResult,
} from './session-secret.js';

// `Buffer`'s `.buffer` is typed `ArrayBufferLike` (it may be backed by a
// `SharedArrayBuffer`), which `BlobPart`/`Uint8Array<ArrayBuffer>` reject.
// `new Uint8Array(buf)` copies into a fresh, plain `ArrayBuffer`-backed view,
// satisfying the type and giving PGlite's `loadDataDir` a Blob it accepts.
function toBlob(buf: Buffer): Blob {
  return new Blob([new Uint8Array(buf)]);
}

// HOOPOE_FATAL is a machine-readable, single-line stdout contract the Rust
// shell greps for (see spawn_sidecar in desktop/src-tauri/src/lib.rs) — an
// error message that happens to contain a newline (an embedded stack trace,
// a multi-line library error, ...) would otherwise get split across
// multiple "lines" on stdout, none of which match the `HOOPOE_FATAL=`
// prefix the shell is scanning for after the first line. Take the first
// line only.
function fatalMessage(err: unknown): string {
  const first = String(err instanceof Error ? err.message : err).split('\n')[0];
  return first ?? '';
}

// Deletes a PGlite datadir atomically: rename-then-remove instead of a
// straight recursive rm, so a crash mid-delete never leaves a half-deleted
// directory sitting at `dirToRemove` — the next boot's PG_VERSION check
// would otherwise have to guess whether that's a live-but-corrupt cluster
// or just debris. A crash between the rename and the final rm leaves the
// `.trash` sibling behind instead, which every boot sweeps unconditionally
// (see the sweep right after PGLITE_PATH is pinned, below).
async function trashDataDir(dirToRemove: string): Promise<void> {
  const trash = `${dirToRemove}.trash`;
  await rm(trash, { recursive: true, force: true });
  await rename(dirToRemove, trash).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') throw e;
  });
  await rm(trash, { recursive: true, force: true });
}

// If the Tauri shell dies without cleaning us up (force quit, crash), exit
// instead of lingering as an orphan that keeps the PGlite datadir open.
startParentWatchdog();

const dir = dataDir();
await mkdir(dir, { recursive: true });

// One-shot rename of pre-Hoopoe on-disk filenames. Idempotent: safe to run
// every boot — skips any pair where the new path already exists or the old
// path is absent. Must run before ensureSessionSecret() (which uses the
// data-dir presence as a legacy install marker) and before PGLITE_PATH is
// read.
for (const [legacy, next] of [
  ['athena.db', 'hoopoe.db'],
  ['athena.db.enc', 'hoopoe.db.enc'],
  ['athena.db.enc.bak', 'hoopoe.db.enc.bak'],
  ['athena.db.enc.tmp', 'hoopoe.db.enc.tmp'],
] as const) {
  const from = path.join(dir, legacy);
  const to = path.join(dir, next);
  if (existsSync(from) && !existsSync(to)) {
    await rename(from, to);
  }
}
await rm(path.join(dir, 'athena.db.trash'), { recursive: true, force: true }).catch(() => { /* best effort */ });

// PGlite tolerates exactly one process per data directory; a concurrent
// second sidecar (typically an orphan from a force-quit shell) wedges
// Postgres-in-WASM in a 100%-CPU busy-wait on the next write. The
// HOOPOE_FATAL line is machine-readable — the Rust shell surfaces it instead
// of timing out waiting for HOOPOE_PORT.
let releaseLock: () => Promise<void>;
try {
  releaseLock = await acquireSingleInstanceLock(dir);
} catch (err) {
  if (err instanceof AlreadyRunningError) {
    process.stdout.write(`HOOPOE_FATAL=${fatalMessage(err)}\n`);
    process.exit(1);
  }
  throw err;
}

// AUTH_MODE=none below makes every request the local user, so the desktop
// entry refuses to boot without the shell's per-launch token. The app itself
// (buildServer.ts) reads the same env var to install the guard.
let launchToken: string;
try {
  launchToken = assertLaunchToken(process.env[LAUNCH_TOKEN_ENV]);
} catch (err) {
  process.stdout.write(`HOOPOE_FATAL=${fatalMessage(err)}\n`);
  await releaseLock().catch(() => { /* best effort — process is exiting anyway */ });
  process.exit(1);
}

process.env.DB_DRIVER = 'pglite';
process.env.AUTH_MODE = 'none';
process.env.PGLITE_PATH = path.join(dir, 'hoopoe.db');
// The Tauri distribution is self-contained: one process serves both the API
// and the built frontend. STATIC_ROOT is left overridable so the Rust shell
// can point at the bundled resource directory.
process.env.SERVE_STATIC ??= 'true';
// env.ts requires SESSION_SECRET >= 32 chars even when auth is off. Every
// Tauri install now gets its OWN random secret at first boot, persisted to
// <dataDir>/session-secret.bin (mode 0o600) — the KDF for TOTP, bank-sync,
// MCP wrap and backup-destination field crypto is per-install, so a stolen
// hoopoe.db no longer decrypts under a public constant. Legacy installs
// (session-secret.bin absent, hoopoe.db present) get a one-shot re-encrypt
// pass right after runMigrations() so their existing ciphertexts survive.
let sessionSecretResult: SessionSecretResult;
try {
  sessionSecretResult = await ensureSessionSecret(dir);
} catch (err) {
  process.stdout.write(`HOOPOE_FATAL=${fatalMessage(err)}\n`);
  await releaseLock().catch(() => { /* best effort — process is exiting anyway */ });
  process.exit(1);
}
process.env.SESSION_SECRET = sessionSecretResult.secret;

// Stamp the app version into /health so release smoke tests can assert the
// running artifact matches the tag. In the shipped bundle, package.json sits
// next to entry.js and carries the desktop version (build-sidecar.mjs copies
// it from tauri.conf.json); in dev the sibling lookup fails and we fall back
// to backend/package.json.
for (const rel of ['./package.json', '../../package.json']) {
  try {
    const pkg = JSON.parse(await readFile(new URL(rel, import.meta.url), 'utf8')) as {
      version?: string;
    };
    if (pkg.version) {
      process.env.HOOPOE_APP_VERSION ??= pkg.version;
      break;
    }
  } catch {
    // try the next candidate
  }
}

// Crash safety: trashDataDir() above never leaves a half-deleted datadir at
// PGLITE_PATH, but it can leave a `.trash` sibling behind if the process
// died between the rename and the final rm. Sweep it unconditionally on
// every boot, before anything below might need PGLITE_PATH's `.trash` slot.
// Opportunistic: swallow failures here rather than let a leftover `.trash`
// (itself harmless — trashDataDir() always cleans it up again next time
// too) turn into a boot-blocking fatal.
await rm(`${process.env.PGLITE_PATH}.trash`, { recursive: true, force: true }).catch(() => { /* best effort */ });

// Advertise the bound port to local MCP clients. `${DATA_DIR}/.mcp-port` is
// the well-known contract: the MCP bridge (mcp/dist/index.js) resolves its
// backend URL from this file when the user sets HOOPOE_PORT_FILE in their
// Claude Desktop / Cursor / mcphost config. See docs/users/mcp.md. Declared
// early (rather than after `build()`, as before) because the locked-boot
// path below needs to publish it as soon as the unlock server binds.
const portFile = path.join(dir, '.mcp-port');

// Everything from here through the final listen/rebind is wrapped in one
// try/catch: any failure in the unlock phase, the crash-recovery/migration
// materialization, the dynamic DB imports, migrations, or the app boot
// itself would otherwise surface as an unhandled rejection — a silent hang
// from the Rust shell's point of view (it just times out after 30s waiting
// for HOOPOE_PORT). Reporting HOOPOE_FATAL instead gives it an immediate,
// legible failure.
try {
  const marker = await readMarker(dir);
  if (marker === null && (await hasSnapshot(dir))) {
    // The security marker is what makes a snapshot on disk meaningful — no
    // marker but a snapshot file present means either corruption or manual
    // tampering with the data directory. Refusing to boot beats silently
    // starting a brand-new empty database next to an encrypted one nobody
    // can now open.
    throw new Error(
      'security marker missing but encrypted snapshot present — refusing to boot a fresh database',
    );
  }

  let unlockedPort: number | undefined;
  if (marker !== null) {
    // runUnlockServer() resolves the moment the listener binds — well
    // before anyone has typed a password — precisely so the port can be
    // published immediately below. The password prompt is only reachable
    // once the Rust shell has pointed its WebView at this port (off the
    // HOOPOE_PORT line), so publishing the port and waiting for `unlocked`
    // must be two separate steps, not one: bundling them (as an earlier
    // version of this file did) meant nothing could ever unlock, because
    // the port was never printed until *after* a correct password had
    // already been submitted to it.
    const { port, unlocked } = await runUnlockServer({ dir, launchToken });
    process.stdout.write(`HOOPOE_PORT=${port}\n`);
    await writeFile(portFile, `${port}\n`, { mode: 0o600 });
    unlockedPort = port;

    // Blocks here until the user actually submits the right password —
    // everything below (crash recovery, activateSnapshots, the dynamic DB
    // imports) only makes sense once we have it.
    const unlock = await unlocked;

    if (marker === 'disable-pending') {
      // The just-decrypted snapshot is the truth in this state — trash any
      // leftover plaintext datadir first (e.g. a completed `enable` whose
      // finalization never ran, or a previous crashed attempt at this very
      // branch) so PGlite.create below always materializes into a clean,
      // nonexistent directory instead of throwing "Database already
      // exists, cannot load from tarball".
      //
      // Accepted trade-off: /api/security/disable only records the intent
      // (writeMarker) — it does not deactivate the debounced snapshotter,
      // so the plaintext datadir kept being the live database and the
      // snapshot kept being resynced from it for the rest of that session.
      // A *graceful* shutdown always flushes one final snapshot before
      // exiting (see shutdown() below), so by the time this boot runs the
      // two should agree. Only a hard crash between the last successful
      // debounced flush and the next graceful shutdown could leave the
      // plaintext datadir fresher than the snapshot — unlike the
      // `marker === 'encrypted'` branch below, this path doesn't attempt to
      // recover from that (no PG_VERSION-gated "datadir is the truth"
      // fallback here), so those last few seconds of writes would be lost
      // in that specific crash window. Kept simple deliberately: a user who
      // explicitly asked to disable encryption is about to see their data
      // in plaintext anyway, and the residual window is bounded by the
      // same debounce/ceiling (snapshotScheduler.ts) that protects every
      // other write.
      await trashDataDir(process.env.PGLITE_PATH);
      const { PGlite } = await import('@electric-sql/pglite');
      const back = await PGlite.create({
        dataDir: process.env.PGLITE_PATH,
        loadDataDir: toBlob(unlock.snapshot),
      });
      await back.close();
      await clearEncryption(dir);
    } else {
      // marker === 'encrypted'.
      const pgVersionFile = path.join(process.env.PGLITE_PATH, 'PG_VERSION');
      if (existsSync(pgVersionFile)) {
        // A real PGlite cluster sits at PGLITE_PATH — a crash before the
        // plaintext cleanup below ever ran (a prior enable-migration, or a
        // prior run of this very branch, got killed mid-flight). The
        // datadir is fresher than the snapshot we just decrypted, so treat
        // it — not the snapshot — as the truth: re-dump it, re-encrypt,
        // then trash the plaintext copy.
        const { PGlite } = await import('@electric-sql/pglite');
        const p = await PGlite.create({ dataDir: process.env.PGLITE_PATH });
        const dump = Buffer.from(await (await p.dumpDataDir('gzip')).arrayBuffer());
        await p.close();
        await writeSnapshot(dir, encryptBuffer(dump, unlock.passphrase));
        await trashDataDir(process.env.PGLITE_PATH);
        (globalThis as Record<string, unknown>).__athenaLoadDataDir = toBlob(dump);
      } else {
        if (existsSync(process.env.PGLITE_PATH)) {
          // Something sits at PGLITE_PATH but it has no PG_VERSION — a
          // half-written directory from an interrupted materialize, not a
          // live database. It is not the truth here; the encrypted
          // snapshot is. Clear the garbage before loading from it.
          await trashDataDir(process.env.PGLITE_PATH);
        }
        (globalThis as Record<string, unknown>).__athenaLoadDataDir =
          toBlob(decryptBuffer(await readSnapshot(dir), unlock.passphrase));
      }
      // Dynamic import, and only *after* the globalThis blob above is set:
      // snapshotScheduler.ts pulls in db/client.ts, which does a
      // top-level-await PGlite connect that reads `__athenaLoadDataDir` off
      // globalThis the instant it's evaluated. Importing it any earlier
      // would make that connect fall back to the filesystem `dataDir`
      // instead of loading the decrypted snapshot from memory — exactly
      // the plaintext disk write this whole flow exists to avoid. (It must
      // also load after the process.env writes above so env.ts parses —
      // see snapshotScheduler.test.ts for the same caveat on the test
      // side.)
      const { activateSnapshots } = await import('../db/snapshotScheduler.js');
      // Safe: the module holds the passphrase in memory until the dynamic
      // imports below wire up the real PGlite instance from the blob just set.
      activateSnapshots(unlock.passphrase);
    }
  }

  // Dynamic imports so the env writes above land before env.ts is evaluated.
  const { build, startBackgroundJobs } = await import('../buildServer.js');
  const { runMigrations } = await import('../db/migrate.js');
  const { pool } = await import('../db/client.js');
  const { ensureLocalUser } = await import('../domain/auth/localUser.js');
  const { isSnapshotActive, flushSnapshots, lastSnapshotSucceeded } = await import('../db/snapshotScheduler.js');

  await runMigrations();

  // Legacy install detected at boot (no session-secret.bin but athena.db
  // present): re-encrypt every SESSION_SECRET-derived ciphertext under the
  // fresh per-install secret in one transaction, then persist the file.
  // Failure rolls back and leaves the file unwritten — next boot retries.
  if (sessionSecretResult.needsMigration) {
    const { migrateSessionSecret } = await import('./session-secret-migration.js');
    const counts = await migrateSessionSecret(
      LEGACY_TAURI_SESSION_SECRET,
      sessionSecretResult.secret,
    );
    await writeSessionSecretFile(sessionSecretResult.secretPath, sessionSecretResult.secret);
    console.warn(
      `[session-secret] migrated legacy install: totp=${counts.userTotp} ` +
        `bank-sync=${counts.bankSyncCredentials} backup=${counts.backupDestinations} ` +
        `mcp=${counts.mcpKeys} notifications=${counts.notificationSecrets}`,
    );
  }

  // Seal any legacy plaintext Discord webhook / CallMeBot key. Runs after the
  // legacy re-encrypt pass so it always uses the final per-install secret.
  {
    const { encryptLegacyNotificationSecrets } = await import('../domain/notifications/secrets.js');
    const sealed = await encryptLegacyNotificationSecrets(process.env.SESSION_SECRET);
    if (sealed > 0) console.warn(`[notifications] encrypted legacy plaintext secrets for ${sealed} user(s)`);
  }

  await ensureLocalUser();

  const app = await build();
  // After runMigrations() and the boot-time rewrites above; build() does not start jobs.
  startBackgroundJobs(app);

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'shutting down');
    try {
      await unlink(portFile).catch(() => { /* file may not exist */ });
      const finalFlushNeeded = isSnapshotActive();
      if (finalFlushNeeded) {
        // flushSnapshots() (not a bare snapshotNow()): if a debounced run is
        // already in flight when shutdown starts, snapshotNow() alone would
        // just mark it "queued" and return immediately without actually
        // waiting for a snapshot to land on disk — closing the pool right
        // after would race the in-flight dump. flushSnapshots() waits out
        // whatever's already running (plus its own queued follow-up) before
        // performing one final flush.
        await flushSnapshots();
      }
      // Only meaningful when a final flush actually ran above — the
      // pipeline logs and swallows its own failures (see
      // snapshotScheduler.ts), so this is the only way to know whether the
      // encrypted snapshot it was supposed to produce actually landed.
      const finalFlushOk = !finalFlushNeeded || lastSnapshotSucceeded();
      // Re-read rather than trusting the boot-time `marker` — a disable
      // request during this session flips it to 'disable-pending', and
      // that finalization happens on the *next* boot, not here.
      const currentMarker = await readMarker(dir);
      await app.close();
      await pool.end();
      if (currentMarker === 'encrypted' && existsSync(process.env.PGLITE_PATH ?? '')) {
        if (finalFlushOk) {
          // Enable-migration finalization: the encrypted snapshot is
          // confirmed written (readMarker only ever returns 'encrypted'
          // after the security route verified it — see
          // http/routes/security.ts), so the plaintext datadir left over
          // from before encryption was enabled is now redundant. Removed
          // only after pool.end(): during an enable-migration session this
          // datadir can still be what backs the live PGlite instance, so it
          // must not be touched while the pool that might hold it open is
          // still live.
          await trashDataDir(process.env.PGLITE_PATH as string);
        } else {
          // The final flush before exit failed (pipeline() logged and
          // swallowed the error) — the encrypted snapshot on disk may not
          // reflect the plaintext datadir's latest state. Leaving the
          // plaintext copy in place is safe: next boot's PG_VERSION branch
          // (see the `marker === 'encrypted'` case above) treats a
          // still-present plaintext datadir as the truth and re-derives the
          // snapshot from it, rather than trusting a possibly-stale
          // ciphertext. Deleting it here instead would risk losing data
          // with no recovery path.
          app.log.error(
            'final snapshot flush failed at shutdown — leaving the plaintext datadir in place for next boot to recover from',
          );
        }
      }
      await releaseLock();
      process.exit(0);
    } catch (err) {
      app.log.error(err, 'error during shutdown');
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  // When the unlock phase already bound a port (locked boot), rebind the
  // real app to that exact port — the Rust shell's WebView already
  // navigated there off the HOOPOE_PORT line printed above, and the unlock
  // server just released it. A short retry absorbs the brief window
  // between its server.close() and the OS actually freeing the socket.
  let address: string | undefined;
  for (let i = 0; i < 25; i++) {
    try {
      address = await app.listen({ host: '127.0.0.1', port: unlockedPort ?? 0 });
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE' || unlockedPort === undefined) throw err;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  if (!address) throw new Error('could not rebind the unlock port');

  // Fastify's listen() returns the bound URL; extract the port for the Rust
  // shell. `server.address()` also works but the URL parse is
  // driver-agnostic.
  const port = new URL(address).port;
  await writeFile(portFile, `${port}\n`, { mode: 0o600 });
  // Single machine-readable line the Rust shell greps for. Must be exact —
  // no logger prefix, no trailing whitespace beyond the newline. Printed
  // only once overall: the locked-boot path above already sent it when it
  // applies.
  if (unlockedPort === undefined) {
    process.stdout.write(`HOOPOE_PORT=${port}\n`);
  }
} catch (err) {
  process.stdout.write(`HOOPOE_FATAL=${fatalMessage(err)}\n`);
  await releaseLock().catch(() => { /* best effort — process is exiting anyway */ });
  process.exit(1);
}
