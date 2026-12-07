import { readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { db } from '../../db/client.js';
import { accounts, users } from '../../db/schema.js';
import { markDirty } from '../../db/snapshotScheduler.js';
import { runImport } from './import-service.js';
import { importPdf } from './pdf/index.js';
import {
  candidateFormat,
  isCandidateFile,
  isSettled,
  isTransientWatchError,
  matchAccountFolder,
  maxBytesFor,
  outcomePath,
  resolveWatchOwner,
} from './watch-folder-core.js';

// Opt-in watch-folder importer: when WATCH_IMPORTS_DIR is set, statements
// dropped into `$WATCH_IMPORTS_DIR/<account name>/` run through the normal
// import pipeline (dedup, rules, transfer + recurring detection) and the
// file is renamed in place to record the outcome (.imported / .failed +
// .error.txt / .needs-template), which also makes re-polls idempotent.
// Only one user's accounts are candidates: WATCH_IMPORTS_USER, or the sole
// user of a single-user install. A transient failure (database or share
// briefly unreachable) leaves the file in place for the next poll.
//
// Polling, not fs.watch — inotify-style events are unreliable on the SMB/
// NFS shares this feature exists for.
const POLL_INTERVAL_MS = 60_000;

interface WatchLog {
  info(msg: string): void;
  warn(msg: string): void;
  error(msg: string): void;
}

export interface WatchScanResult {
  imported: number;
  failed: number;
  needsTemplate: number;
  // Left in place after a transient error, retried on the next poll.
  deferred: number;
}

export interface WatchScanOptions {
  // Username whose accounts the folders map to (WATCH_IMPORTS_USER).
  user?: string;
}

export async function scanWatchFolderOnce(
  dir: string,
  log: WatchLog,
  opts: WatchScanOptions = {},
): Promise<WatchScanResult> {
  const result: WatchScanResult = { imported: 0, failed: 0, needsTemplate: 0, deferred: 0 };

  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    log.error(`[watch-imports] cannot read ${dir}: ${err instanceof Error ? err.message : String(err)}`);
    return result;
  }

  const rootCandidates = entries.filter((e) => e.isFile() && isCandidateFile(e.name));
  if (rootCandidates.length > 0) {
    log.warn(
      `[watch-imports] ${rootCandidates.length} file(s) at the watch-folder root are ignored — ` +
      'drop statements into a subfolder named after the destination account',
    );
  }

  const subdirs = entries.filter((e) => e.isDirectory());
  if (subdirs.length === 0) return result;

  // Resolved once, on the first folder that holds a candidate file, so an
  // idle watch folder costs no query and logs nothing.
  let accountRows: Array<{ id: number; userId: number; name: string }> | null = null;
  const ownerAccounts = async (): Promise<typeof accountRows> => {
    const owner = resolveWatchOwner(
      await db.select({ id: users.id, username: users.username }).from(users),
      opts.user,
    );
    if (owner.kind !== 'ok') {
      log.warn(
        '[watch-imports] ' +
        (owner.kind === 'unknown-user'
          ? `WATCH_IMPORTS_USER "${opts.user}" matches no user`
          : owner.kind === 'ambiguous'
            ? 'several users exist: set WATCH_IMPORTS_USER to the username whose accounts the folders map to'
            : 'no user exists yet') +
        ' — files left untouched',
      );
      return null;
    }
    // Only the owner's accounts, so a folder name never routes a statement
    // into another person's account. Legacy ownerless rows (null userId)
    // fall out of the same filter.
    return (
      await db
        .select({ id: accounts.id, userId: accounts.userId, name: accounts.name })
        .from(accounts)
    ).filter((a): a is { id: number; userId: number; name: string } => a.userId === owner.userId);
  };

  for (const sub of subdirs) {
    const subPath = join(dir, sub.name);
    let names: string[];
    try {
      // Dirent.isFile() is false for symlinks, so a link planted in the
      // folder can't make the importer read a file outside the watch dir.
      names = (await readdir(subPath, { withFileTypes: true }))
        .filter((e) => e.isFile())
        .map((e) => e.name);
    } catch {
      continue;
    }
    const candidates = names.filter(isCandidateFile).sort();
    if (candidates.length === 0) continue;

    accountRows ??= await ownerAccounts();
    if (accountRows === null) return result;
    const match = matchAccountFolder(sub.name, accountRows);
    if (match.kind !== 'ok') {
      // Never guess where money data lands — leave the files in place so
      // renaming the folder (or the account) later just works.
      log.warn(
        `[watch-imports] folder "${sub.name}" ` +
        (match.kind === 'collision'
          ? 'matches more than one account'
          : 'matches no account name') +
        ` — ${candidates.length} file(s) left untouched`,
      );
      continue;
    }

    for (const name of candidates) {
      const filePath = join(subPath, name);
      const format = candidateFormat(name)!;
      try {
        const st = await stat(filePath);
        // Still being written (or just landed): leave it for the next poll.
        if (!isSettled(st.mtimeMs, Date.now())) continue;
        if (st.size > maxBytesFor(format)) {
          throw new Error(`file too large (${st.size} bytes, max ${maxBytesFor(format)})`);
        }
        const buffer = await readFile(filePath);
        if (format === 'pdf') {
          const r = await importPdf({
            filename: name, accountId: match.accountId, userId: match.userId,
            buffer, headless: true,
          });
          if (r.kind === 'skipped') {
            await rename(filePath, outcomePath(filePath, 'needs-template'));
            result.needsTemplate++;
            log.warn(`[watch-imports] ${name}: no usable PDF template (${r.reason}) — train one via the import wizard, then re-drop the file`);
            continue;
          }
          if (r.kind !== 'imported') continue; // unreachable in headless mode
          log.info(`[watch-imports] ${name} → "${sub.name}": ${r.result.insertedCount} inserted, ${r.result.dedupSkipped} deduplicated`);
        } else {
          const r = await runImport({
            filename: name, accountId: match.accountId, userId: match.userId,
            format, buffer,
          });
          log.info(`[watch-imports] ${name} → "${sub.name}": ${r.insertedCount} inserted, ${r.dedupSkipped} deduplicated`);
        }
        await rename(filePath, outcomePath(filePath, 'imported'));
        result.imported++;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (isTransientWatchError(err)) {
          // The file isn't at fault (database restarting, share hiccup):
          // leave it as is so the next poll tries again.
          result.deferred++;
          log.warn(`[watch-imports] ${name}: ${msg} — will retry on the next poll`);
          continue;
        }
        result.failed++;
        log.error(`[watch-imports] ${name} failed: ${msg}`);
        try {
          await writeFile(`${filePath}.error.txt`, `${msg}\n`);
          await rename(filePath, outcomePath(filePath, 'failed'));
        } catch {
          // Rename/write failed (e.g. share went read-only) — the next
          // scan will simply retry the file.
        }
      }
    }
  }
  return result;
}

export function startWatchFolder(app: FastifyInstance): void {
  const dir = process.env.WATCH_IMPORTS_DIR;
  if (!dir) return;
  app.log.info(`[watch-imports] watching ${dir} (every ${POLL_INTERVAL_MS / 1000}s)`);
  let running = false;
  const tick = (): void => {
    if (running) return; // a slow NAS scan must never overlap the next tick
    running = true;
    void scanWatchFolderOnce(dir, app.log, { user: process.env.WATCH_IMPORTS_USER })
      .then((result) => {
        // Watch-folder imports write straight through `db` (see
        // scanWatchFolderOnce above), bypassing the onResponse hook that
        // every HTTP-driven mutation uses to call markDirty() (buildServer.ts).
        // Without this, an encrypted install relying solely on watch-folder
        // imports would never get a fresh snapshot — mark dirty here
        // whenever at least one file actually landed in the database this
        // tick. No-op when snapshots aren't active (see markDirty()).
        if (result.imported > 0) markDirty();
      })
      .catch((err) => app.log.error({ err }, '[watch-imports] scan failed'))
      .finally(() => { running = false; });
  };
  tick();
  const handle = setInterval(tick, POLL_INTERVAL_MS);
  handle.unref();
  app.addHook('onClose', async () => clearInterval(handle));
}
