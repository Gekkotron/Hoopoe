// Pure decision logic for the watch-folder importer — file classification,
// account-folder matching, and outcome renaming — kept dependency-free
// (importing import-service.js would drag in db/client.js and its env
// checks) so it unit-tests in isolation.

export type WatchFormat = 'ofx' | 'csv' | 'pdf';
export type WatchOutcome = 'imported' | 'failed' | 'needs-template';
// A file touched more recently than this may still be mid-copy (SMB/NFS
// copies grow the file in place). Importing a truncated CSV would insert a
// cut-off last row and then rename the file .imported, so the rest of the
// statement would never be picked up.
export const WATCH_MIN_AGE_MS = 10_000;

// Same ceilings as the upload routes (imports.ts: 20 MB, PDF_MAX_BYTES 10 MB);
// the watcher reads the whole file into memory.
export const WATCH_MAX_BYTES = 20 * 1024 * 1024;
export const WATCH_PDF_MAX_BYTES = 10 * 1024 * 1024;

export function maxBytesFor(format: WatchFormat): number {
  return format === 'pdf' ? WATCH_PDF_MAX_BYTES : WATCH_MAX_BYTES;
}

export function isSettled(mtimeMs: number, nowMs: number): boolean {
  return nowMs - mtimeMs >= WATCH_MIN_AGE_MS;
}

const OUTCOME_SUFFIXES = ['.imported', '.failed', '.needs-template', '.error.txt'];

// Extension map kept in lock-step with inferFormat in import-service.ts.
export function candidateFormat(name: string): WatchFormat | null {
  const ext = name.toLowerCase().split('.').pop();
  if (ext === 'ofx' || ext === 'qfx') return 'ofx';
  if (ext === 'csv') return 'csv';
  if (ext === 'pdf') return 'pdf';
  return null;
}

export function isCandidateFile(name: string): boolean {
  if (name.startsWith('.')) return false;
  const lower = name.toLowerCase();
  if (OUTCOME_SUFFIXES.some((s) => lower.endsWith(s))) return false;
  return candidateFormat(name) !== null;
}

// Accent- and case-insensitive folder → account match. NFD strips the
// combining marks so "Épargne Éloïse" and "epargne eloise" meet in the
// middle.
function normalizeName(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

export type AccountMatch =
  | { kind: 'ok'; accountId: number; userId: number }
  | { kind: 'unmatched' }
  | { kind: 'collision' };

// A collision (two accounts normalizing to the same name, same user or
// not) is reported rather than resolved — the watcher must never guess
// where money data lands.
export function matchAccountFolder(
  folder: string,
  accounts: ReadonlyArray<{ id: number; userId: number; name: string }>,
): AccountMatch {
  const needle = normalizeName(folder);
  const hits = accounts.filter((a) => normalizeName(a.name) === needle);
  if (hits.length === 0) return { kind: 'unmatched' };
  if (hits.length > 1) return { kind: 'collision' };
  return { kind: 'ok', accountId: hits[0]!.id, userId: hits[0]!.userId };
}

export type WatchOwner =
  | { kind: 'ok'; userId: number }
  | { kind: 'unknown-user' }
  | { kind: 'ambiguous' }
  | { kind: 'no-user' };

// Whose accounts the watch folder may route into. A folder name alone must
// not pick between accounts of different people: with several users, the
// admin names one in WATCH_IMPORTS_USER; a single-user install needs nothing.
export function resolveWatchOwner(
  users: ReadonlyArray<{ id: number; username: string }>,
  configured: string | undefined,
): WatchOwner {
  const wanted = configured?.trim();
  if (wanted) {
    const hit = users.find((u) => u.username === wanted);
    return hit ? { kind: 'ok', userId: hit.id } : { kind: 'unknown-user' };
  }
  if (users.length === 0) return { kind: 'no-user' };
  if (users.length > 1) return { kind: 'ambiguous' };
  return { kind: 'ok', userId: users[0]!.id };
}

// Errors worth another try on the next poll: the database or the share was
// briefly unreachable, not the file being wrong. Everything else (parse
// errors, constraint violations, size limits) is permanent and gets .failed.
const TRANSIENT_CODES = new Set([
  // Node network and file-share errors
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN',
  'EHOSTUNREACH', 'ENETUNREACH', 'EBUSY', 'EAGAIN',
  // postgres.js connection errors
  'CONNECTION_CLOSED', 'CONNECTION_ENDED', 'CONNECTION_DESTROYED', 'CONNECT_TIMEOUT',
  // SQLSTATE: admin/crash shutdown, cannot connect now, serialization, deadlock
  '57P01', '57P02', '57P03', '40001', '40P01',
]);

export function isTransientWatchError(err: unknown): boolean {
  let cur: unknown = err;
  // Drizzle wraps the driver error in `cause`; bound the walk.
  for (let depth = 0; depth < 5 && typeof cur === 'object' && cur !== null; depth++) {
    const code = (cur as { code?: unknown }).code;
    if (typeof code === 'string') {
      if (TRANSIENT_CODES.has(code)) return true;
      // SQLSTATE class 08 (connection exception), 53 (insufficient resources)
      if (/^(08|53)[0-9A-Z]{3}$/.test(code)) return true;
    }
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

export function outcomePath(filePath: string, outcome: WatchOutcome): string {
  return `${filePath}.${outcome}`;
}
