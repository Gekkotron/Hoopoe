import { useEffect } from 'react';
import { signalAppReady } from '../lib/appReady';

// Signals the pre-React splash in index.html (see <style>#splash and the
// companion inline <script>) that it can start fading out. Mounted INSIDE
// the Suspense boundary so the event fires only after the first lazy route
// chunk has resolved and painted real content — otherwise the splash would
// lift to expose the empty Suspense fallback for a frame.
export function AppReadySignal() {
  useEffect(() => {
    signalAppReady();
  }, []);
  return null;
}
