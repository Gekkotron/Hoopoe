import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { AppErrorBoundary } from '../AppErrorBoundary';
import { CHUNK_RELOAD_KEY } from '../../lib/chunkReload';
import { pinLocale } from '../../test/i18n';

pinLocale();

function Boom({ error }: { error: Error }): never {
  throw error;
}

describe('AppErrorBoundary', () => {
  beforeEach(() => {
    sessionStorage.clear();
    // React logs every caught render error to console.error; keep the
    // test output readable.
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders its children when nothing throws', () => {
    render(
      <AppErrorBoundary onReload={vi.fn()}>
        <p>all good</p>
      </AppErrorBoundary>,
    );
    expect(screen.getByText('all good')).toBeInTheDocument();
  });

  it('replaces a crashed tree with a fallback and a reload button', () => {
    const reload = vi.fn();
    render(
      <AppErrorBoundary onReload={reload}>
        <Boom error={new TypeError("Cannot read properties of undefined (reading 'map')")} />
      </AppErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();
    // Ordinary render errors never reload on their own.
    expect(reload).not.toHaveBeenCalled();
    // Default test language is French (see pinLocale).
    fireEvent.click(screen.getByRole('button', { name: 'Recharger' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('lifts the boot splash when the fallback appears', () => {
    delete document.documentElement.dataset.appReady;
    const onReady = vi.fn();
    document.addEventListener('app:ready', onReady);
    render(
      <AppErrorBoundary onReload={vi.fn()}>
        <Boom error={new Error('boom')} />
      </AppErrorBoundary>,
    );
    document.removeEventListener('app:ready', onReady);
    expect(onReady).toHaveBeenCalled();
    expect(document.documentElement.dataset.appReady).toBe('1');
  });

  it('reloads automatically once when a lazy chunk fails to load', () => {
    const reload = vi.fn();
    render(
      <AppErrorBoundary onReload={reload}>
        <Boom error={new TypeError('Failed to fetch dynamically imported module: /assets/Dashboard-old.js')} />
      </AppErrorBoundary>,
    );
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).not.toBeNull();
  });

  it('shows the fallback instead of reloading again when the chunk is still missing', () => {
    const reload = vi.fn();
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
    render(
      <AppErrorBoundary onReload={reload}>
        <Boom error={new TypeError('Failed to fetch dynamically imported module: /assets/Dashboard-old.js')} />
      </AppErrorBoundary>,
    );
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Recharger' })).toBeInTheDocument();
  });
});
