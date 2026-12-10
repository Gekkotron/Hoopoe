import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api } from '../api/client';
import type { TipId } from '../tips/content';
import { TipsCtx, type TipsContextValue } from './useTips';

// Fails closed on network errors: if hydration errors we still set ready
// to true with dismissed={}, so the UI does not stall on a broken
// endpoint. The next mutation will attempt to re-sync via its own POST.
export function TipsProvider({ children }: { children: ReactNode }) {
  const [dismissed, setDismissed] = useState<Record<string, string>>({});
  const [ready, setReady] = useState(false);
  // Mirrors `dismissed` for the mutation callbacks below so they can read
  // the latest value for rollback without depending on `dismissed` itself —
  // a `useCallback` dep on `dismissed` would recreate dismiss/undismiss/reset
  // (and re-render every useTips() consumer) on every dismissal.
  const dismissedRef = useRef(dismissed);
  useEffect(() => {
    dismissedRef.current = dismissed;
  }, [dismissed]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api<{ dismissed: Record<string, string> }>('/api/tips/dismissed');
        if (!cancelled) setDismissed(res.dismissed ?? {});
      } catch {
        // Fail closed — see comment above.
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const dismiss = useCallback(async (id: TipId) => {
    const prev = dismissedRef.current;
    setDismissed({ ...prev, [id]: new Date().toISOString() });
    try {
      await api('/api/tips/dismiss', { method: 'POST', json: { id } });
    } catch (err) {
      setDismissed(prev);
      throw err;
    }
  }, []);

  const undismiss = useCallback(async (id: TipId) => {
    const prev = dismissedRef.current;
    const next = { ...prev };
    delete next[id];
    setDismissed(next);
    try {
      await api('/api/tips/undismiss', { method: 'POST', json: { id } });
    } catch (err) {
      setDismissed(prev);
      throw err;
    }
  }, []);

  const reset = useCallback(async () => {
    const prev = dismissedRef.current;
    setDismissed({});
    try {
      await api('/api/tips/reset', { method: 'POST' });
    } catch (err) {
      setDismissed(prev);
      throw err;
    }
  }, []);

  const value = useMemo<TipsContextValue>(
    () => ({
      dismissed,
      isDismissed: (id) => id in dismissed,
      dismiss,
      undismiss,
      reset,
      ready,
    }),
    [dismissed, ready, dismiss, undismiss, reset],
  );

  return <TipsCtx.Provider value={value}>{children}</TipsCtx.Provider>;
}
