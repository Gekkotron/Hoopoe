import { describe, it, expect, vi } from 'vitest';
import { isChunkLoadError, reloadOnceForChunkError, CHUNK_RELOAD_KEY } from '../chunkReload';

function memoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() { return store.size; },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    getItem: (k: string) => (store.has(k) ? (store.get(k) as string) : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => store.clear(),
  };
}

describe('isChunkLoadError', () => {
  it.each([
    // Chromium
    'Failed to fetch dynamically imported module: https://hoopoe.local/assets/Dashboard-abc123.js',
    // Firefox
    'error loading dynamically imported module: https://hoopoe.local/assets/Dashboard-abc123.js',
    // Safari
    'Importing a module script failed.',
    // Vite's CSS preload helper
    'Unable to preload CSS for /assets/Dashboard-abc123.css',
  ])('recognizes %s', (message) => {
    expect(isChunkLoadError(new TypeError(message))).toBe(true);
  });

  it('recognizes an error named ChunkLoadError', () => {
    const err = new Error('Loading chunk 3 failed');
    err.name = 'ChunkLoadError';
    expect(isChunkLoadError(err)).toBe(true);
  });

  it('ignores ordinary render errors and non-errors', () => {
    expect(isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'map')"))).toBe(false);
    expect(isChunkLoadError('Failed to fetch dynamically imported module')).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
  });
});

describe('reloadOnceForChunkError', () => {
  it('reloads and records the attempt the first time', () => {
    const reload = vi.fn();
    const storage = memoryStorage();
    expect(reloadOnceForChunkError({ reload, storage, now: () => 1_000_000 })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(storage.getItem(CHUNK_RELOAD_KEY)).toBe('1000000');
  });

  it('refuses a second reload within the guard window, so a missing chunk cannot loop', () => {
    const reload = vi.fn();
    const storage = memoryStorage();
    storage.setItem(CHUNK_RELOAD_KEY, '1000000');
    expect(reloadOnceForChunkError({ reload, storage, now: () => 1_005_000 })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('allows a new reload once the guard window has passed (a later upgrade)', () => {
    const reload = vi.fn();
    const storage = memoryStorage();
    storage.setItem(CHUNK_RELOAD_KEY, '1000000');
    expect(reloadOnceForChunkError({ reload, storage, now: () => 1_000_000 + 60_000 })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload when storage is unavailable, since it could not stop a loop', () => {
    const reload = vi.fn();
    const storage = memoryStorage();
    storage.setItem = () => { throw new DOMException('denied', 'SecurityError'); };
    expect(reloadOnceForChunkError({ reload, storage, now: () => 1 })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
