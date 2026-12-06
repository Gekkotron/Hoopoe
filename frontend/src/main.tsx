import React, { Suspense, useEffect } from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, HashRouter } from 'react-router-dom';
import './i18n';
import App from './App';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { reloadOnceForChunkError } from './lib/chunkReload';
import { signalAppReady } from './lib/appReady';
import './index.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
  },
});

// Vite fires this when a dynamic import's preload (JS or CSS) fails, which
// is what a tab left open across an upgrade hits on its next navigation:
// the old hashed chunk names are gone. Reloading picks up the new
// index.html. If a reload already happened moments ago, the error is left
// to propagate to AppErrorBoundary, which shows its fallback instead of
// looping.
window.addEventListener('vite:preloadError', (event) => {
  if (reloadOnceForChunkError()) event.preventDefault();
});

const root = document.getElementById('root');
if (!root) throw new Error('#root not found');

// The demo ships as a plain Vite bundle on GitHub Pages — there is no
// server to fall back to index.html for deep URLs, so refreshing a page
// like /demo/recurring/forecast returns a hard 404. HashRouter keeps
// the whole route in the URL fragment (/demo/#/recurring/forecast), so
// the browser always requests /demo/index.html and the SPA takes over
// from there. The real self-hosted app keeps BrowserRouter — its
// backend does the SPA fallback and clean URLs stay clean.
const isDemo = Boolean(import.meta.env.VITE_DEMO);
const Router = isDemo ? HashRouter : BrowserRouter;
const routerProps = isDemo ? {} : { basename: import.meta.env.BASE_URL };

// Signals the pre-React splash in index.html (see <style>#splash and the
// companion inline <script>) that it can start fading out. Mounted INSIDE
// the Suspense boundary so the event fires only after the first lazy route
// chunk has resolved and painted real content — otherwise the splash would
// lift to expose the empty Suspense fallback for a frame.
function AppReadySignal() {
  useEffect(() => {
    signalAppReady();
  }, []);
  return null;
}

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <Router {...routerProps}>
          <Suspense fallback={<div />}>
            <AppReadySignal />
            <App />
          </Suspense>
        </Router>
      </QueryClientProvider>
    </AppErrorBoundary>
  </React.StrictMode>,
);
