import { createContext, useContext } from 'react';

export interface ShortcutsCtx {
  open: () => void;
}

export const Ctx = createContext<ShortcutsCtx>({ open: () => {} });

export function useShortcuts(): ShortcutsCtx {
  return useContext(Ctx);
}
