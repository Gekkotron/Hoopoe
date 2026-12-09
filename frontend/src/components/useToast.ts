import { createContext, useContext } from 'react';

export type ToastItem = { id: number; title: string; body: string };

export type ToastApi = { push: (t: Omit<ToastItem, 'id'>) => void };

export const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast requires <ToastProvider>');
  return ctx;
}
