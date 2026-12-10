import { createContext, useContext } from 'react';
import type { AnchorId, PageId } from '../tips/tours';

export interface TourContextValue {
  activePageId: PageId | null;
  stepIdx: number;
  registerAnchor: (id: AnchorId, el: HTMLElement | null) => void;
  getAnchor: (id: AnchorId) => HTMLElement | null;
  anchorVersion: number;
  startTour: (pageId: PageId) => void;
  nextStep: () => void;
  prevStep: () => void;
  finishTour: () => void;
  skipTour: () => void;
  abortTour: () => void;
}

export const TourCtx = createContext<TourContextValue | null>(null);

export function useTour(): TourContextValue {
  const ctx = useContext(TourCtx);
  if (!ctx) throw new Error('useTour() must be used inside <TourProvider>');
  return ctx;
}
