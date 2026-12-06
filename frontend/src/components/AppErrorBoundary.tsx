import { Component, useEffect } from 'react';
import type { ErrorInfo, JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { isChunkLoadError, reloadOnceForChunkError } from '../lib/chunkReload';
import { signalAppReady } from '../lib/appReady';

// Top-level error boundary. Without it, any render error, or a lazy route
// chunk that no longer exists after an upgrade, unmounts the whole tree
// and leaves a blank page. Chunk-load errors reload the page once on
// their own (see lib/chunkReload); everything else shows a fallback with a
// reload button.

interface Props {
  children: ReactNode;
  /** Injected by tests; defaults to a full page reload. */
  onReload?: () => void;
}

interface State {
  error: Error | null;
  autoReloading: boolean;
}

const defaultReload = () => window.location.reload();

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { error: null, autoReloading: false };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('[AppErrorBoundary]', error, info.componentStack);
    if (isChunkLoadError(error) && reloadOnceForChunkError({ reload: this.reload })) {
      this.setState({ autoReloading: true });
    }
  }

  private reload = (): void => {
    (this.props.onReload ?? defaultReload)();
  };

  render(): ReactNode {
    const { error, autoReloading } = this.state;
    if (!error) return this.props.children;
    // The page is about to reload: don't flash an error screen.
    if (autoReloading) return null;
    return <CrashFallback error={error} onReload={this.reload} />;
  }
}

function CrashFallback({ error, onReload }: { error: Error; onReload: () => void }): JSX.Element {
  // useSuspense: false because this renders outside every Suspense
  // boundary, and the locale bundle may itself be a stale chunk. Each
  // string carries an English default for that case.
  const { t } = useTranslation('common', { useSuspense: false });
  // A crash before the first route painted would otherwise sit behind the
  // splash until its 8 s safety net.
  useEffect(() => {
    signalAppReady();
  }, []);
  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-10">
      <div role="alert" className="surface-soft flex flex-col items-center gap-3 px-6 py-10 text-center max-w-md">
        <div className="display text-lg text-ink-100">
          {t('crash.title', { defaultValue: 'Something went wrong' })}
        </div>
        <p className="text-sm text-ink-400">
          {t('crash.hint', {
            defaultValue: 'Hoopoe hit an unexpected error. Reloading the page usually fixes it, especially right after an update.',
          })}
        </p>
        {error.message && (
          <p className="text-xs text-ink-500 break-words font-mono">{error.message}</p>
        )}
        <button type="button" className="btn-primary mt-2" onClick={onReload}>
          {t('crash.reload', { defaultValue: 'Reload' })}
        </button>
      </div>
    </div>
  );
}
