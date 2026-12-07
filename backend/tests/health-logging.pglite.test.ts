// The Docker HEALTHCHECK (and compose's) probes /health every 10 s. At the
// default info level Fastify would log two lines per probe, burying real
// requests in `docker compose logs backend`. /health must stay quiet while
// other routes keep their request logs. Boot pattern mirrors
// none-mode-host-guard.pglite.test.ts.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Writable } from 'node:stream';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { refreshEnvForTests } from '../src/env.js';

const KEYS = ['DB_DRIVER', 'SESSION_SECRET', 'DATA_DIR', 'PGLITE_PATH'] as const;
const saved: Partial<Record<(typeof KEYS)[number], string>> = {};
for (const k of KEYS) if (process.env[k] !== undefined) saved[k] = process.env[k];

let tmp: string;

beforeAll(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'hoopoe-healthlog-'));
  process.env.DB_DRIVER = 'pglite';
  process.env.SESSION_SECRET = 'x'.repeat(32);
  process.env.DATA_DIR = tmp;
  process.env.PGLITE_PATH = path.join(tmp, 'athena.db');
  refreshEnvForTests();
  const { runMigrations } = await import('../src/db/migrate.js');
  await runMigrations();
}, 30_000);

afterAll(async () => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  }
  refreshEnvForTests();
  await rm(tmp, { recursive: true, force: true });
});

describe('/health request logging', () => {
  it('does not log health probes at info, but still logs other requests', async () => {
    const lines: Array<{ msg?: string; req?: { url?: string }; reqId?: string }> = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        for (const l of String(chunk).split('\n')) if (l.trim()) lines.push(JSON.parse(l));
        cb();
      },
    });
    const { build } = await import('../src/buildServer.js');
    const app = await build({ logger: { level: 'info', stream } });
    try {
      const health = await app.inject({ method: 'GET', url: '/health' });
      expect(health.statusCode).toBe(200);
      const healthLines = lines.filter((l) => l.req?.url === '/health');
      expect(healthLines).toEqual([]);

      const other = await app.inject({ method: 'GET', url: '/no-such-route' });
      expect(other.statusCode).toBe(404);
      expect(lines.some((l) => l.req?.url === '/no-such-route')).toBe(true);
    } finally {
      await app.close();
    }
  });
});
