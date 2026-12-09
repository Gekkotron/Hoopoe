// GET /api/notifications/stream, authenticated. app.inject() can't drive a
// long-lived SSE response, so this listens on a real loopback port and
// reads the stream with node:http. The 401 case lives in
// tests/notifications-routes.test.ts.
// Requires Postgres: run with RUN_DB_TESTS=1 (or DB_DRIVER=pglite RUN_DB_TESTS=1).
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';

const RUN = !!process.env.RUN_DB_TESTS;

// Wrap the bus's subscribe() so the test can see the stream subscribe and,
// on disconnect, unsubscribe. Everything else stays the real module.
const tracked = vi.hoisted(() => ({
  subscribed: [] as number[],
  unsubscribed: [] as number[],
}));
vi.mock('../src/domain/notifications/bus.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/domain/notifications/bus.js')>();
  return {
    ...actual,
    subscribe: (uid: number, cb: Parameters<typeof actual.subscribe>[1]) => {
      tracked.subscribed.push(uid);
      const off = actual.subscribe(uid, cb);
      return () => { tracked.unsubscribed.push(uid); off(); };
    },
  };
});

type Stream = {
  res: http.IncomingMessage;
  text: () => string;
  events: () => Array<Record<string, unknown>>;
  close: () => void;
};

let app: FastifyInstance;
let baseUrl: string;
let cookie: string;
let uid: number;
let otherUid: number;
const open: Stream[] = [];

function connect(withCookie = cookie): Promise<Stream> {
  return new Promise((resolve, reject) => {
    const req = http.get(`${baseUrl}/api/notifications/stream`, { headers: { cookie: withCookie } }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => { buf += chunk; });
      res.on('error', () => { /* destroyed by close() */ });
      const stream: Stream = {
        res,
        text: () => buf,
        events: () =>
          buf.split('\n\n')
            .filter((block) => block.startsWith('data: '))
            .map((block) => JSON.parse(block.slice('data: '.length)) as Record<string, unknown>),
        close: () => req.destroy(),
      };
      open.push(stream);
      resolve(stream);
    });
    req.on('error', (err) => {
      if ((err as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(err);
    });
  });
}

// Connects and waits until the handler has replayed and subscribed to the
// bus: only then are the keep-alive interval and live delivery in place.
// Every test connects this way: a client that drops before the handler
// subscribes leaves the subscription behind (the close listener is only
// attached after subscribe()), which would stall the afterEach below.
async function connectSubscribed(): Promise<Stream> {
  const before = tracked.subscribed.length;
  const s = await connect();
  await until(() => tracked.subscribed.length > before, 'subscribe');
  return s;
}

async function until(check: () => boolean, label: string, timeoutMs = 10_000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

async function insertRow(userId: number, opts: { readAt?: Date; createdAt?: Date } = {}): Promise<number> {
  const { db } = await import('../src/db/client.js');
  const { notifications } = await import('../src/db/schema.js');
  const [row] = await db.insert(notifications).values({
    userId,
    kind: 'test',
    payload: { kind: 'test' },
    idempotency: `stream-${Date.now()}-${Math.random()}`,
    readAt: opts.readAt ?? null,
    ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
  }).returning({ id: notifications.id });
  return row!.id;
}

describe.skipIf(!RUN)('GET /api/notifications/stream (authenticated)', () => {
  beforeAll(async () => {
    const { buildApp } = await import('./helpers/build-app.js');
    const { seedUserAndCookie } = await import('./helpers/seedUserAndCookie.js');
    const { seedUser } = await import('./helpers/seedUser.js');
    app = await buildApp();
    ({ cookie, uid } = await seedUserAndCookie(app));
    otherUid = await seedUser();
    await app.listen({ host: '127.0.0.1', port: 0 });
    baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  }, 30_000);

  afterEach(async () => {
    vi.useRealTimers();
    for (const s of open.splice(0)) s.close();
    // Let the server see the disconnects before the next test.
    await until(() => tracked.unsubscribed.length >= tracked.subscribed.length, 'unsubscribe');
  });

  afterAll(async () => { await app?.close(); });

  it('answers with SSE headers and a reconnect delay', async () => {
    const s = await connectSubscribed();
    expect(s.res.statusCode).toBe(200);
    expect(s.res.headers['content-type']).toBe('text/event-stream');
    expect(s.res.headers['cache-control']).toBe('no-cache, no-transform');
    expect(s.res.headers['x-accel-buffering']).toBe('no');
    await until(() => s.text().length > 0, 'first bytes');
    expect(s.text().startsWith('retry: 15000\n\n')).toBe(true);
  });

  it('replays only the unread rows from the last minute, rendered, oldest first', async () => {
    const first = await insertRow(uid);
    const second = await insertRow(uid);
    const read = await insertRow(uid, { readAt: new Date() });
    const old = await insertRow(uid, { createdAt: new Date(Date.now() - 5 * 60_000) });
    const foreign = await insertRow(otherUid);

    const s = await connectSubscribed();
    await until(() => s.events().length >= 2, 'replay');

    const ids = s.events().map((e) => e.id);
    expect(ids.indexOf(first)).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf(first)).toBeLessThan(ids.indexOf(second));
    for (const hidden of [read, old, foreign]) expect(ids).not.toContain(hidden);

    const ev = s.events().find((e) => e.id === first)!;
    expect(ev).toMatchObject({ kind: 'test', payload: { kind: 'test' }, readAt: null });
    expect(typeof ev.title).toBe('string');
    expect((ev.title as string).length).toBeGreaterThan(0);
    expect(typeof ev.body).toBe('string');
    expect(new Date(ev.createdAt as string).toString()).not.toBe('Invalid Date');

    // Mark them read so later tests start with an empty replay.
    await app.inject({ method: 'POST', url: '/api/notifications/read-all', headers: { cookie } });
  });

  it('pushes new notifications live, and only the caller\'s', async () => {
    const { emitNotification } = await import('../src/domain/notifications/emit.js');
    const s = await connectSubscribed();

    const foreign = await emitNotification(otherUid, 'test', { kind: 'test' });
    const mine = await emitNotification(uid, 'test', { kind: 'test' });
    expect(mine).not.toBeNull();

    await until(() => s.events().some((e) => e.id === mine!.id), 'live event');
    const ev = s.events().find((e) => e.id === mine!.id)!;
    expect(ev).toMatchObject({ kind: 'test', readAt: null, title: mine!.title, body: mine!.body });
    if (foreign) expect(s.events().map((e) => e.id)).not.toContain(foreign.id);
  });

  it('sends a keep-alive comment every 25 seconds', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const s = await connectSubscribed();
    expect(s.text()).not.toContain(': ping');

    vi.advanceTimersByTime(25_000);
    await until(() => s.text().includes(': ping\n\n'), 'ping');
    expect(s.text().split(': ping').length - 1).toBe(1);
  });

  it('unsubscribes from the bus when the client disconnects', async () => {
    const before = tracked.unsubscribed.length;
    const s = await connectSubscribed();

    s.close();
    open.splice(open.indexOf(s), 1);
    await until(() => tracked.unsubscribed.length > before, 'unsubscribe');

    // Emitting afterwards must not try to write to the closed response.
    const { emitNotification } = await import('../src/domain/notifications/emit.js');
    await expect(emitNotification(uid, 'test', { kind: 'test' })).resolves.not.toBeNull();
  });
});
