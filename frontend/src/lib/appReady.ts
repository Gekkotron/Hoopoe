// Tells the pre-React splash in index.html that real content is on screen
// and it can fade out (see its inline <script>). Fired by AppReadySignal in
// main.tsx once the first route has painted, and by AppErrorBoundary's
// fallback so a crash on first load isn't hidden behind the splash.
export function signalAppReady(): void {
  document.documentElement.dataset.appReady = '1';
  document.dispatchEvent(new Event('app:ready'));
}
