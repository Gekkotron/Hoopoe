import React, { Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './i18n';
import App from './App';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { reloadOnceForChunkError } from './lib/chunkReload';
import { AppRouter } from './components/AppRouter';
import { AppReadySignal } from './components/AppReadySignal';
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

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <AppRouter>
          <Suspense fallback={<div />}>
            <AppReadySignal />
            <App />
          </Suspense>
        </AppRouter>
      </QueryClientProvider>
    </AppErrorBoundary>
  </React.StrictMode>,
);
