import { createContext, useContext } from 'react';
import type { TipId } from '../tips/content';

export interface TipsContextValue {
  dismissed: Record<string, string>;
  isDismissed: (id: TipId) => boolean;
  dismiss: (id: TipId) => Promise<void>;
  undismiss: (id: TipId) => Promise<void>;
  reset: () => Promise<void>;
  ready: boolean;
}

export const TipsCtx = createContext<TipsContextValue | null>(null);

export function useTips(): TipsContextValue {
  const ctx = useContext(TipsCtx);
  if (!ctx) throw new Error('useTips() must be used inside <TipsProvider>');
  return ctx;
}
