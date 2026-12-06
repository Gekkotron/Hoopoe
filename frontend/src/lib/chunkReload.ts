// After an upgrade, a tab still running the previous build asks for lazy
// route chunks (and locale bundles) whose hashed filenames no longer exist.
// The dynamic import rejects and, without help, the app goes blank. The fix
// is a full reload: it fetches the new index.html (served no-cache) and
// with it the new chunk names.
//
// A reload only helps once. If the chunk is still missing afterwards (a
// broken deploy, a flaky proxy), reloading again would loop forever, so the
// last attempt is stamped in sessionStorage and a second failure within
// CHUNK_RELOAD_WINDOW_MS falls through to the error boundary's fallback.

export const CHUNK_RELOAD_KEY = 'hoopoe.chunkReloadAt';
export const CHUNK_RELOAD_WINDOW_MS = 10_000;

// Each engine words a failed dynamic import differently; the last pattern
// is Vite's own CSS preload helper.
const CHUNK_ERROR_PATTERNS = [
  /Failed to fetch dynamically imported module/i, // Chromium
  /error loading dynamically imported module/i, // Firefox
  /Importing a module script failed/i, // Safari
  /Unable to preload CSS/i, // Vite
];

export function isChunkLoadError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'ChunkLoadError') return true;
  return CHUNK_ERROR_PATTERNS.some((re) => re.test(error.message));
}

interface ReloadOptions {
  reload?: () => void;
  storage?: Storage;
  now?: () => number;
}

/**
 * Reload the page to recover from a stale chunk, unless a reload for the
 * same reason happened moments ago. Returns whether a reload was started.
 */
export function reloadOnceForChunkError({
  reload = () => window.location.reload(),
  storage,
  now = Date.now,
}: ReloadOptions = {}): boolean {
  try {
    const store = storage ?? window.sessionStorage;
    const last = Number(store.getItem(CHUNK_RELOAD_KEY));
    const at = now();
    if (last && at - last < CHUNK_RELOAD_WINDOW_MS) return false;
    store.setItem(CHUNK_RELOAD_KEY, String(at));
  } catch {
    // No storage means no loop guard: let the fallback offer a manual reload.
    return false;
  }
  reload();
  return true;
}
