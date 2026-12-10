import type { ReactNode } from 'react';
import { BrowserRouter, HashRouter } from 'react-router-dom';

// The demo ships as a plain Vite bundle on GitHub Pages — there is no
// server to fall back to index.html for deep URLs, so refreshing a page
// like /demo/recurring/forecast returns a hard 404. HashRouter keeps
// the whole route in the URL fragment (/demo/#/recurring/forecast), so
// the browser always requests /demo/index.html and the SPA takes over
// from there. The real self-hosted app keeps BrowserRouter — its
// backend does the SPA fallback and clean URLs stay clean.
const isDemo = Boolean(import.meta.env.VITE_DEMO);

export function AppRouter({ children }: { children: ReactNode }) {
  if (isDemo) return <HashRouter>{children}</HashRouter>;
  return <BrowserRouter basename={import.meta.env.BASE_URL}>{children}</BrowserRouter>;
}
