// /api/onboarding/create as a feature (not just the seeding helper other
// route tests use): it signs the new user in, seeds their default
// category, stores an argon2id hash, validates input, refuses duplicate
// usernames and is rate limited. ALLOW_REGISTRATION is covered by
// tests/registration-switch.test.ts.
// Requires Postgres: run with RUN_DB_TESTS=1 (or DB_DRIVER=pglite RUN_DB_TESTS=1).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';

const RUN = !!process.env.RUN_DB_TESTS;

const PASSWORD = 'onboarding-route-pw';
const uniqueName = (tag: string) => `onb-${tag}-${Date.now()}-${Math.random().toString(36).slice(2)}`;

async function freshApp(): Promise<FastifyInstance> {
  const { buildApp } = await import('./helpers/build-app.js');
  return buildApp();
}

function createUser(app: FastifyInstance, payload: unknown) {
  return app.inject({ method: 'POST', url: '/api/onboarding/create', payload: payload as object });
}

// The create route allows 5 calls per minute per client, and validation
// failures count too: every describe below builds its own app (its own
// in-memory limiter) and keeps to that budget.
describe.skipIf(!RUN)('POST /api/onboarding/create', () => {
  let app: FastifyInstance;
  const username = uniqueName('main');
  let created: Awaited<ReturnType<typeof createUser>>;

  beforeAll(async () => {
    app = await freshApp();
    // Surrounding whitespace is trimmed from the username.
    created = await createUser(app, { username: `  ${username}  `, password: PASSWORD });
  });

  afterAll(async () => { await app.close(); });

  it('returns 201 with the new user, username trimmed', () => {
    expect(created.statusCode).toBe(201);
    const { user } = created.json() as { user: { id: number; username: string } };
    expect(user.username).toBe(username);
    expect(typeof user.id).toBe('number');
  });

  it('signs the new user straight in', async () => {
    const session = created.cookies[0]!;
    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: `${session.name}=${session.value}` },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().user).toEqual(created.json().user);
  });

  it('seeds the default "Divers" expense category for the new user', async () => {
    const session = created.cookies[0]!;
    const r = await app.inject({
      method: 'GET',
      url: '/api/categories',
      headers: { cookie: `${session.name}=${session.value}` },
    });
    expect(r.statusCode).toBe(200);
    const defaults = (r.json().categories as Array<{ name: string; kind: string; isDefault: boolean }>)
      .filter((c) => c.isDefault);
    expect(defaults).toEqual([expect.objectContaining({ name: 'Divers', kind: 'expense', isDefault: true })]);
  });

  it('stores an argon2id hash, never the password, and the password logs in', async () => {
    const { db } = await import('../src/db/client.js');
    const { users } = await import('../src/db/schema.js');
    const { eq } = await import('drizzle-orm');
    const [row] = await db.select({ passwordHash: users.passwordHash })
      .from(users).where(eq(users.username, username));
    expect(row!.passwordHash).toMatch(/^\$argon2id\$/);
    expect(row!.passwordHash).not.toContain(PASSWORD);

    const login = await app.inject({
      method: 'POST', url: '/api/auth/login', payload: { username, password: PASSWORD },
    });
    expect(login.statusCode).toBe(200);
  });

  it('refuses a taken username with 409', async () => {
    const r = await createUser(app, { username, password: 'another-password' });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toEqual({ error: 'username already taken' });
  });

  it('rejects a short password and a blank username with 400', async () => {
    const short = await createUser(app, { username: uniqueName('short'), password: '1234567' });
    expect(short.statusCode).toBe(400);
    expect(short.json().error).toBe('invalid input');

    const blank = await createUser(app, { username: '   ', password: PASSWORD });
    expect(blank.statusCode).toBe(400);
    // Neither attempt signs anyone in.
    expect(short.cookies).toHaveLength(0);
    expect(blank.cookies).toHaveLength(0);
  });

  it('reports that onboarding is done once a user exists', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/onboarding/status' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ needsOnboarding: false });
    expect(typeof r.json().registrationOpen).toBe('boolean');
  });
});

describe.skipIf(!RUN)('POST /api/onboarding/create rate limit', () => {
  let app: FastifyInstance;

  beforeAll(async () => { app = await freshApp(); });
  afterAll(async () => { await app.close(); });

  it('answers 429 after 5 attempts in a minute from one client', async () => {
    // Invalid bodies are enough: the limiter counts requests, not accounts.
    for (let i = 0; i < 5; i++) {
      expect((await createUser(app, { username: '', password: '' })).statusCode).toBe(400);
    }
    const limited = await createUser(app, { username: uniqueName('limited'), password: PASSWORD });
    expect(limited.statusCode).toBe(429);
  });
});
