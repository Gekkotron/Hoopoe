import { createContext, useContext } from 'react';

export interface LockContextValue {
  locked: boolean;
  lockAvailable: boolean;
  lockNow: () => void;
  unlock: (password: string) => Promise<void>;
}

export const LockCtx = createContext<LockContextValue | null>(null);

export function useLock() {
  const ctx = useContext(LockCtx);
  if (!ctx) throw new Error('useLock() used outside <LockProvider>');
  return ctx;
}
