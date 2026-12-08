// requires Postgres or PGlite + onboarding setup — run with RUN_DB_TESTS=1
// (optionally DB_DRIVER=pglite for the embedded driver).
//
// T-190: every path that deletes transactions (and so cascades their
// transaction_attachments rows) must also remove the receipt files from
// DATA_DIR/attachments once the DB transaction has committed.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';

const RUN = !!process.env.RUN_DB_TESTS;

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP8//8/AwAI/AL+' +
    'XJTsuwAAAABJRU5ErkJggg==',
  'base64',
);

let app: FastifyInstance;
let cookie: string;
let uid: number;
let tmp: string;
let seq = 0;

async function buildForm(filename: string) {
  const FormData = (await import('form-data')).default;
  const form = new FormData();
  form.append('file', PNG_BYTES, { filename, contentType: 'image/png' });
  return { headers: form.getHeaders(), payload: form.getBuffer() };
}

describe.skipIf(!RUN)('attachment files are unlinked when their transaction goes', () => {
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(tmpdir(), 'hoopoe-att-orphans-'));
    process.env.DATA_DIR = tmp;
    const { buildApp } = await import('./helpers/build-app.js');
    app = await buildApp();
    await app.inject({
      method: 'POST',
      url: '/api/onboarding/create',
      payload: { username: 'att-orphans', password: 'att-orphans-1234' },
    });
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'att-orphans', password: 'att-orphans-1234' },
    });
    cookie = login.cookies[0]!.name + '=' + login.cookies[0]!.value;
    const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    uid = me.json().user.id;
  });

  afterAll(async () => {
    const { db } = await import('../src/db/client.js');
    const { accounts, fileImports, transactions, transactionAttachments, users } = await import(
      '../src/db/schema.js'
    );
    if (uid) {
      await db.delete(transactionAttachments).where(eq(transactionAttachments.userId, uid));
      await db.delete(transactions).where(eq(transactions.userId, uid));
      await db.delete(fileImports).where(eq(fileImports.userId, uid));
      await db.delete(accounts).where(eq(accounts.userId, uid));
      await db.delete(users).where(eq(users.id, uid));
    }
    await app?.close();
    await rm(tmp, { recursive: true, force: true });
  });

  async function makeAccount(name: string): Promise<number> {
    const { db } = await import('../src/db/client.js');
    const { accounts } = await import('../src/db/schema.js');
    const [acc] = await db
      .insert(accounts)
      .values({ userId: uid, name, type: 'checking', openingDate: '2025-01-01' })
      .returning();
    return acc!.id;
  }

  async function makeTx(
    accountId: number,
    extra: { sourceFileId?: number; label?: string } = {},
  ): Promise<number> {
    const { db } = await import('../src/db/client.js');
    const { transactions } = await import('../src/db/schema.js');
    seq += 1;
    const label = extra.label ?? `orphan tx ${seq}`;
    const [tx] = await db
      .insert(transactions)
      .values({
        userId: uid,
        accountId,
        date: '2026-01-15',
        amount: '-12.00',
        rawLabel: label,
        normalizedLabel: label.toLowerCase(),
        dedupKey: `orphans-${seq}`,
        sourceFileId: extra.sourceFileId ?? null,
      })
      .returning();
    return Number(tx!.id);
  }

  async function attach(txId: number): Promise<string> {
    const { headers, payload } = await buildForm(`r-${txId}.png`);
    const res = await app.inject({
      method: 'POST',
      url: `/api/transactions/${txId}/attachments`,
      headers: { cookie, ...headers },
      payload,
    });
    expect(res.statusCode).toBe(201);
    const { db } = await import('../src/db/client.js');
    const { transactionAttachments } = await import('../src/db/schema.js');
    const [row] = await db
      .select()
      .from(transactionAttachments)
      .where(eq(transactionAttachments.id, res.json().attachment.id));
    const abs = path.join(tmp, 'attachments', row!.storedPath);
    expect(existsSync(abs)).toBe(true);
    return abs;
  }

  it('DELETE /api/transactions/:id unlinks the file', async () => {
    const acc = await makeAccount('Orphans single');
    const txId = await makeTx(acc);
    const file = await attach(txId);
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/transactions/${txId}`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(existsSync(file)).toBe(false);
  });

  it('POST /api/transactions/delete-bulk unlinks only the deleted rows’ files', async () => {
    const acc = await makeAccount('Orphans bulk');
    const a = await makeTx(acc);
    const b = await makeTx(acc);
    const keep = await makeTx(acc);
    const fa = await attach(a);
    const fb = await attach(b);
    const fk = await attach(keep);
    const res = await app.inject({
      method: 'POST',
      url: '/api/transactions/delete-bulk',
      headers: { cookie },
      payload: { ids: [a, b] },
    });
    expect(res.statusCode).toBe(200);
    expect(existsSync(fa)).toBe(false);
    expect(existsSync(fb)).toBe(false);
    expect(existsSync(fk)).toBe(true);
  });

  it('DELETE /api/imports/:id unlinks the files of the transactions it removes', async () => {
    const { db } = await import('../src/db/client.js');
    const { fileImports } = await import('../src/db/schema.js');
    const acc = await makeAccount('Orphans import');
    const [fi] = await db
      .insert(fileImports)
      .values({
        userId: uid,
        filename: 'orphans.ofx',
        accountId: acc,
        format: 'ofx',
        totalLines: 1,
        insertedCount: 1,
        dedupSkipped: 0,
      })
      .returning();
    const txId = await makeTx(acc, { sourceFileId: fi!.id });
    const file = await attach(txId);
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/imports/${fi!.id}`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(existsSync(file)).toBe(false);
  });

  it('an account merge moves a dropped duplicate’s receipt onto the surviving copy', async () => {
    const { db } = await import('../src/db/client.js');
    const { transactionAttachments } = await import('../src/db/schema.js');
    const src = await makeAccount('Orphans merge src');
    const tgt = await makeAccount('Orphans merge tgt');
    const dropped = await makeTx(src, { label: 'Same purchase' });
    const survivor = await makeTx(tgt, { label: 'Same purchase' });
    const file = await attach(dropped);
    const res = await app.inject({
      method: 'POST',
      url: `/api/accounts/${src}/merge`,
      headers: { cookie },
      payload: { targetId: tgt },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().merged.dedupCollisionsDropped).toBe(1);
    const rows = await db
      .select()
      .from(transactionAttachments)
      .where(eq(transactionAttachments.transactionId, survivor));
    expect(rows).toHaveLength(1);
    expect(existsSync(file)).toBe(true);
  });

  it('a backup restore (which wipes every transaction) unlinks the old files', async () => {
    const { decryptEnvelope } = await import('../src/http/routes/backup/crypto.js');
    const acc = await makeAccount('Orphans restore');
    const txId = await makeTx(acc);
    const file = await attach(txId);
    const exp = await app.inject({
      method: 'POST',
      url: '/api/backup/export',
      headers: { cookie },
      payload: { passphrase: 'orphans-restore-pass' },
    });
    expect(exp.statusCode).toBe(200);
    const dump = JSON.parse(decryptEnvelope(exp.json(), 'orphans-restore-pass'));
    const imp = await app.inject({
      method: 'POST',
      url: '/api/backup/import',
      headers: { cookie },
      payload: dump,
    });
    expect(imp.statusCode).toBe(200);
    expect(existsSync(file)).toBe(false);
  });
});
