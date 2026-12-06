// Cache policy for the SPA when the backend serves it itself (desktop
// sidecar, SERVE_STATIC=1). Same rules as frontend/nginx.conf: index.html
// must revalidate on every load, or a tab opened after an upgrade keeps the
// old index.html and asks for hashed chunks that no longer exist; the hashed
// bundles under /assets/ never change, so they are immutable. No DB needed.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { registerStaticSpa } from '../src/staticSpa.js';

let app: FastifyInstance;
let root: string;

describe('registerStaticSpa', () => {
  beforeAll(async () => {
    root = mkdtempSync(path.join(tmpdir(), 'hoopoe-static-'));
    writeFileSync(path.join(root, 'index.html'), '<!doctype html><div id="root"></div>');
    writeFileSync(path.join(root, 'hoopoe-192.png'), 'png');
    mkdirSync(path.join(root, 'assets'));
    writeFileSync(path.join(root, 'assets', 'Dashboard-abc123.js'), 'export {};');
    app = Fastify();
    app.get('/api/ping', async () => ({ ok: true }));
    await registerStaticSpa(app, root);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('serves hashed assets as immutable for a year', async () => {
    const res = await app.inject({ method: 'GET', url: '/assets/Dashboard-abc123.js' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it('makes index.html revalidate, whether asked for directly or as the SPA fallback', async () => {
    for (const url of ['/', '/index.html', '/transactions?account=3']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(200);
      expect(res.body, url).toContain('id="root"');
      expect(res.headers['cache-control'], url).toBe('no-cache');
    }
  });

  it('makes other static files revalidate too', async () => {
    const res = await app.inject({ method: 'GET', url: '/hoopoe-192.png' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-cache');
  });

  it('404s a missing asset instead of serving index.html as JavaScript', async () => {
    const res = await app.inject({ method: 'GET', url: '/assets/Dashboard-old999.js' });
    expect(res.statusCode).toBe(404);
    expect(res.headers['cache-control'] ?? '').not.toContain('immutable');
    expect(res.body).not.toContain('id="root"');
  });

  it('keeps API 404s as JSON and leaves API routes alone', async () => {
    const missing = await app.inject({ method: 'GET', url: '/api/nope' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ error: 'not_found' });
    const ping = await app.inject({ method: 'GET', url: '/api/ping' });
    expect(ping.headers['cache-control']).toBeUndefined();
  });
});
