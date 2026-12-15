import type { GenerateSWOptions } from 'workbox-build';

// The emoji picker's name lists (emojibase-data en/fr, ~600 kB each, ~90 kB
// gzipped) are lazy chunks loaded the first time a picker opens. They get
// fixed chunk names so the service worker can leave them out of its precache:
// otherwise every installed client would download them on install, picker or
// not.
const EMOJI_DATA = /[\\/]node_modules[\\/]emojibase-data[\\/](en|fr)[\\/]/;

export function emojiDataChunk(id: string): string | undefined {
  const m = EMOJI_DATA.exec(id);
  return m ? `emoji-data-${m[1]}` : undefined;
}

// Precache the app shell. Route-level chunks are still fetched on-demand; the
// SW just serves cached copies when the network is slow or absent. Every
// /api/* and /events/* request always hits the network so cookie auth + SSE
// stay correct.
export const pwaWorkbox = {
  navigateFallback: '/index.html',
  navigateFallbackDenylist: [/^\/api\//, /^\/events\//],
  globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
  globIgnores: ['**/emoji-data-*.js'],
  // The emoji chunks are cached when a picker first loads them instead, so a
  // picker opened once still works offline. Their names are hashed, so a
  // cached copy never goes stale; the limit drops those of older releases.
  runtimeCaching: [
    {
      urlPattern: /\/assets\/emoji-data-[^/]+\.js$/,
      handler: 'CacheFirst',
      options: {
        cacheName: 'emoji-data',
        expiration: { maxEntries: 4 },
      },
    },
  ],
} satisfies Partial<GenerateSWOptions>;
