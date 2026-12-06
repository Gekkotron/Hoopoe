import { describe, it, expect } from 'vitest';
import conf from '../../nginx.conf?raw';

// nginx never runs in PR CI (the image is only built at release), so these
// text checks guard the cache policy that makes upgrades safe: a stale
// index.html would request hashed chunks that no longer exist.

function mapEntries(): Map<string, string> {
  const block = /map \$uri \$hoopoe_cache_control \{([\s\S]*?)\n\}/.exec(conf);
  if (!block) throw new Error('cache-control map not found in nginx.conf');
  const entries = new Map<string, string>();
  for (const line of block[1].split('\n')) {
    const m = /^\s*(\S+)\s+"([^"]*)";/.exec(line);
    if (m) entries.set(m[1], m[2]);
  }
  return entries;
}

function locationBody(path: string): string {
  const escaped = path.replace(/[/.]/g, '\\$&');
  const m = new RegExp(`location ${escaped} \\{([\\s\\S]*?)\\n    \\}`).exec(conf);
  if (!m) throw new Error(`location ${path} not found in nginx.conf`);
  return m[1];
}

describe('frontend/nginx.conf cache policy', () => {
  it('serves hashed assets as immutable for a year', () => {
    expect(mapEntries().get('~^/assets/')).toBe('public, max-age=31536000, immutable');
  });

  it('makes index.html and other static files revalidate on every load', () => {
    expect(mapEntries().get('default')).toBe('no-cache');
  });

  it('leaves API caching to the backend', () => {
    expect(mapEntries().get('~^/api/')).toBe('');
  });

  it('sends the header without `always`, so error responses are never cached as immutable', () => {
    expect(conf).toMatch(/^\s*add_header Cache-Control \$hoopoe_cache_control;$/m);
  });

  it('404s a missing asset instead of falling back to index.html', () => {
    expect(locationBody('/assets/')).toMatch(/try_files \$uri =404;/);
  });

  it('declares no add_header inside locations, which would drop the inherited headers', () => {
    for (const path of ['/assets/', '/']) {
      expect(locationBody(path)).not.toMatch(/add_header/);
    }
  });
});
