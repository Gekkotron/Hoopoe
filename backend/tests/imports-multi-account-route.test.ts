// requires Postgres + onboarding setup — run with RUN_DB_TESTS=1
import { describe, it, expect, beforeAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { bai2File, camtFile, mt940File, ofxFile, qifFile } from './helpers/multi-account-fixtures.js';

const RUN = !!process.env.RUN_DB_TESTS;

let app: FastifyInstance;
let cookie: string;
let accountId: number;

describe.skipIf(!RUN)('multi-account files are rejected by preview and import', () => {
  beforeAll(async () => {
    const { buildApp } = await import('./helpers/build-app.js');
    app = await buildApp();
    const credentials = { username: 'multi-account-user', password: 'multi-account-1234' };
    await app.inject({ method: 'POST', url: '/api/onboarding/create', payload: credentials });
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: credentials });
    cookie = login.cookies[0]!.name + '=' + login.cookies[0]!.value;
    const { db } = await import('../src/db/client.js');
    const { accounts, users } = await import('../src/db/schema.js');
    const { eq } = await import('drizzle-orm');
    const [u] = await db.select().from(users).where(eq(users.username, credentials.username));
    const [a] = await db.insert(accounts).values({
      userId: u!.id, name: 'Multi Account', type: 'checking', openingDate: '2025-01-01',
    }).returning();
    accountId = a!.id;
  });

  async function post(url: string, filename: string, contents: Buffer) {
    const FormData = (await import('form-data')).default;
    const form = new FormData();
    form.append('file', contents, { filename });
    return app.inject({
      method: 'POST', url: `${url}?accountId=${accountId}`,
      headers: { cookie, ...form.getHeaders() }, payload: form.getBuffer(),
    });
  }

  async function storedRows(): Promise<number> {
    const { db } = await import('../src/db/client.js');
    const { transactions } = await import('../src/db/schema.js');
    const { eq } = await import('drizzle-orm');
    return (await db.select().from(transactions).where(eq(transactions.accountId, accountId))).length;
  }

  describe.each([
    ['x.ofx', ofxFile],
    ['x.sta', mt940File],
    ['x.bai2', bai2File],
    ['x.xml', camtFile],
    ['x.qif', qifFile],
  ] as const)('%s', (filename, file) => {
    it.each(['/api/imports/preview', '/api/imports'])('%s answers multi_account_file', async (url) => {
      const res = await post(url, filename, file(['11111111', '22222222']));
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ code: 'multi_account_file' });
      expect(res.json().accounts).toHaveLength(2);
      expect(res.json().error).toMatch(/contains 2 accounts/);
      expect(await storedRows()).toBe(0);
    });
  });
});
