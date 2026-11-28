// requires Postgres + onboarding setup — run with RUN_DB_TESTS=1
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import type { FastifyInstance } from 'fastify';

const RUN = !!process.env.RUN_DB_TESTS;

let app: FastifyInstance;
let cookie: string;
let accountId: number;

async function buildForm(filename: string, contents: string | Buffer, contentType: string) {
  const FormData = (await import('form-data')).default;
  const form = new FormData();
  const buf = typeof contents === 'string' ? Buffer.from(contents) : contents;
  form.append('file', buf, { filename, contentType });
  return { form, headers: form.getHeaders(), payload: form.getBuffer() };
}

describe.skipIf(!RUN)('/api/imports', () => {
  beforeAll(async () => {
    const { buildApp } = await import('./helpers/build-app.js');
    app = await buildApp();

    await app.inject({
      method: 'POST', url: '/api/onboarding/create',
      payload: { username: 'imp-user', password: 'imp-user-1234' },
    });
    const login = await app.inject({
      method: 'POST', url: '/api/auth/login',
      payload: { username: 'imp-user', password: 'imp-user-1234' },
    });
    cookie = login.cookies[0]!.name + '=' + login.cookies[0]!.value;

    const { db } = await import('../src/db/client.js');
    const { accounts, users } = await import('../src/db/schema.js');
    const { eq } = await import('drizzle-orm');
    const [user] = await db.select().from(users).where(eq(users.username, 'imp-user'));
    const [acc] = await db.insert(accounts).values({
      userId: user!.id,
      name: 'Imports Test',
      type: 'checking',
      openingDate: '2025-01-01',
    }).returning();
    accountId = acc!.id;
  });

  afterEach(async () => {
    const { db } = await import('../src/db/client.js');
    const { fileImports, transactions } = await import('../src/db/schema.js');
    await db.delete(transactions);
    await db.delete(fileImports);
  });

  it('POST /api/imports rejects a request with no file part (400)', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/imports',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(400);
  });

  it('POST /api/imports rejects an unsupported file extension (400)', async () => {
    const { headers, payload } = await buildForm('note.txt', 'nothing to import', 'text/plain');
    const res = await app.inject({
      method: 'POST', url: '/api/imports',
      headers: { cookie, ...headers },
      payload,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/unsupported file extension/i);
  });

  it('POST /api/imports rejects a non-integer accountId (400)', async () => {
    const { headers, payload } = await buildForm('x.csv', 'Date;Libellé;Montant\n', 'text/csv');
    const res = await app.inject({
      method: 'POST', url: '/api/imports?accountId=not-a-number',
      headers: { cookie, ...headers },
      payload,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/invalid accountId/i);
  });

  it('POST /api/imports errors when the account cannot be resolved (400)', async () => {
    // No accountId query param and no filename pattern configured → returns
    // a helpful 400 rather than picking an arbitrary account.
    const { headers, payload } = await buildForm(
      'no-pattern-match.csv',
      'Date;Libellé;Montant\n',
      'text/csv',
    );
    const res = await app.inject({
      method: 'POST', url: '/api/imports',
      headers: { cookie, ...headers },
      payload,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/cannot determine target account/i);
  });

  it('GET /api/imports returns an empty list by default', async () => {
    const res = await app.inject({
      method: 'GET', url: '/api/imports',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().imports).toEqual([]);
  });

  it('GET /api/imports paginates through 250 rows via ?before + nextCursor', async () => {
    // Seed a fresh account + 250 file_imports rows; walk pages of 100 →
    // 100 → 50 via the returned nextCursor and assert every id shows
    // up exactly once. Also asserts id-DESC ordering (post-refactor).
    const { db } = await import('../src/db/client.js');
    const { accounts, fileImports } = await import('../src/db/schema.js');
    const uid = await getUid();
    const [freshAcc] = await db.insert(accounts).values({
      userId: uid, name: 'Pagination fixture', type: 'checking',
      openingBalance: '0.00', openingDate: '2025-12-31',
    }).returning();
    await db.insert(fileImports).values(
      Array.from({ length: 250 }, (_, i) => ({
        userId: uid,
        accountId: freshAcc!.id,
        filename: `page-${i.toString().padStart(3, '0')}.ofx`,
        format: 'ofx' as const,
        importedAt: new Date(2026, 0, 1, 12, 0, i),
        totalLines: 1, insertedCount: 1, dedupSkipped: 0,
      })),
    );

    // Filter to just this account so unrelated seed rows from sibling tests
    // don't leak in. Uses a raw SQL fragment because the /api/imports route
    // filters only by user; assert-in-JS is enough for our purpose.
    const collected: number[] = [];
    let cursor: number | null = null;
    let pages = 0;
    while (true) {
      pages++;
      const url = cursor === null
        ? `/api/imports?limit=100`
        : `/api/imports?limit=100&before=${cursor}`;
      const res: Awaited<ReturnType<typeof app.inject>> = await app.inject({ method: 'GET', url, headers: { cookie } });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { imports: Array<{ id: number; accountId: number }>; nextCursor: number | null };
      const scoped = body.imports.filter((r) => r.accountId === freshAcc!.id);
      for (let i = 1; i < scoped.length; i++) {
        expect(scoped[i - 1]!.id).toBeGreaterThan(scoped[i]!.id);
      }
      for (const r of scoped) collected.push(r.id);
      cursor = body.nextCursor;
      if (cursor === null) break;
      if (pages > 10) throw new Error('too many pages — infinite loop guard');
    }
    // 250 rows, 3 pages of 100/100/50 → nextCursor === null on page 3
    // (last page came back with only 50 rows, not the full 100 limit).
    expect(collected.length).toBe(250);
    // Every id unique.
    expect(new Set(collected).size).toBe(250);
    // id-DESC across the concatenated pages.
    for (let i = 1; i < collected.length; i++) {
      expect(collected[i - 1]!).toBeGreaterThan(collected[i]!);
    }
  });

  it('GET /api/imports rejects invalid ?before / ?limit with 400', async () => {
    const bad1 = await app.inject({ method: 'GET', url: '/api/imports?before=nope', headers: { cookie } });
    expect(bad1.statusCode).toBe(400);
    const bad2 = await app.inject({ method: 'GET', url: '/api/imports?limit=0', headers: { cookie } });
    expect(bad2.statusCode).toBe(400);
    const bad3 = await app.inject({ method: 'GET', url: '/api/imports?limit=501', headers: { cookie } });
    expect(bad3.statusCode).toBe(400);
  });

  it('GET /api/imports hydrates computedBalance + delta per row for a multi-import fixture', async () => {
    // Reconciliation math regression guard for the CTE-fold refactor.
    // Uses a fresh account with openingBalance=100 so the shared test
    // account keeps its default of 0 for the sibling PATCH-enriches test.
    // Three imports on the fresh account:
    //   - fi1: statedBalance 30.00 as of 2026-01-15 (opening + tx1 = 100 - 40 = 60 → delta -30)
    //   - fi2: statedBalance 25.00 as of 2026-02-15 (opening + tx1 + tx2 = 100 - 40 + 20 = 80 → delta -55)
    //   - fi3: no reconciliation set → computedBalance and delta both null
    const { db } = await import('../src/db/client.js');
    const { accounts, fileImports, transactions } = await import('../src/db/schema.js');
    const uid = await getUid();
    const [freshAcc] = await db.insert(accounts).values({
      userId: uid, name: 'Multi-import fixture', type: 'checking',
      openingBalance: '100.00', openingDate: '2025-12-31',
    }).returning();
    const freshAccId = freshAcc!.id;
    await db.insert(transactions).values([
      { userId: uid, accountId: freshAccId, date: '2026-01-10', amount: '-40.00',
        rawLabel: 'tx1', normalizedLabel: 'tx1', dedupKey: 'multi-1', categorySource: 'auto' },
      { userId: uid, accountId: freshAccId, date: '2026-02-05', amount: '20.00',
        rawLabel: 'tx2', normalizedLabel: 'tx2', dedupKey: 'multi-2', categorySource: 'auto' },
    ]);
    await db.insert(fileImports).values([
      { userId: uid, accountId: freshAccId, filename: 'fi1.ofx', format: 'ofx',
        importedAt: new Date('2026-01-15T10:00:00Z'),
        totalLines: 1, insertedCount: 1, dedupSkipped: 0,
        statedBalance: '30.00', statedBalanceDate: '2026-01-15' },
      { userId: uid, accountId: freshAccId, filename: 'fi2.ofx', format: 'ofx',
        importedAt: new Date('2026-02-15T10:00:00Z'),
        totalLines: 1, insertedCount: 1, dedupSkipped: 0,
        statedBalance: '25.00', statedBalanceDate: '2026-02-15' },
      { userId: uid, accountId: freshAccId, filename: 'fi3.ofx', format: 'ofx',
        importedAt: new Date('2026-03-01T10:00:00Z'),
        totalLines: 0, insertedCount: 0, dedupSkipped: 0 },
    ]);

    const res = await app.inject({ method: 'GET', url: '/api/imports', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const rows = res.json().imports as Array<{
      filename: string; statedBalance: string | null; statedBalanceDate: string | null;
      computedBalance: string | null; delta: string | null;
    }>;
    const byName = new Map(rows.map((r) => [r.filename, r]));
    expect(byName.get('fi1.ofx')).toMatchObject({
      statedBalance: '30.00', statedBalanceDate: '2026-01-15',
      computedBalance: '60.00', delta: '-30.00',
    });
    expect(byName.get('fi2.ofx')).toMatchObject({
      statedBalance: '25.00', statedBalanceDate: '2026-02-15',
      computedBalance: '80.00', delta: '-55.00',
    });
    expect(byName.get('fi3.ofx')).toMatchObject({
      statedBalance: null, statedBalanceDate: null,
      computedBalance: null, delta: null,
    });
    // Ordering — most recent importedAt first (matches the existing route contract).
    expect(rows.map((r) => r.filename)).toEqual(['fi3.ofx', 'fi2.ofx', 'fi1.ofx']);
  });

  it('GET /api/imports/:id rejects a non-integer id (400)', async () => {
    const res = await app.inject({
      method: 'GET', url: '/api/imports/not-a-number',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(400);
  });

  it('GET /api/imports/:id 404s for an unknown id', async () => {
    const res = await app.inject({
      method: 'GET', url: '/api/imports/999999',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(404);
  });

  it('DELETE /api/imports/:id 404s for an unknown id', async () => {
    const res = await app.inject({
      method: 'DELETE', url: '/api/imports/999999',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(404);
  });

  it('DELETE /api/imports/:id cascades to source transactions', async () => {
    // Seed a fileImports + linked transaction row directly.
    const { db } = await import('../src/db/client.js');
    const { fileImports, transactions } = await import('../src/db/schema.js');
    const [fi] = await db.insert(fileImports).values({
      userId: (await getUid()),
      accountId,
      filename: 'seed.ofx',
      format: 'ofx',
      importedAt: new Date(),
      totalLines: 1, insertedCount: 1, dedupSkipped: 0,
    }).returning();
    await db.insert(transactions).values({
      userId: (await getUid()),
      accountId,
      date: '2026-06-15', amount: '-10.00',
      rawLabel: 'seed', normalizedLabel: 'seed',
      dedupKey: 'seed-1', categorySource: 'auto',
      sourceFileId: fi!.id,
    });

    const res = await app.inject({
      method: 'DELETE', url: `/api/imports/${fi!.id}`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().deleted.fileImport).toBe(1);
    expect(res.json().deleted.transactions).toBe(1);
  });

  it('PATCH /api/imports/:id rejects an empty body (400)', async () => {
    const res = await app.inject({
      method: 'PATCH', url: '/api/imports/1',
      headers: { cookie },
      payload: {},
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/statedBalance.*statedBalanceDate/i);
  });

  it('PATCH /api/imports/:id rejects a non-numeric statedBalance (400)', async () => {
    const res = await app.inject({
      method: 'PATCH', url: '/api/imports/1',
      headers: { cookie },
      payload: { statedBalance: 'not-a-number' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/statedBalance must be a number/i);
  });

  it('PATCH /api/imports/:id rejects a malformed statedBalanceDate (400)', async () => {
    const res = await app.inject({
      method: 'PATCH', url: '/api/imports/1',
      headers: { cookie },
      payload: { statedBalanceDate: '2026/06/15' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/YYYY-MM-DD/);
  });

  it('PATCH /api/imports/:id 404s for an unknown id', async () => {
    const res = await app.inject({
      method: 'PATCH', url: '/api/imports/999999',
      headers: { cookie },
      payload: { statedBalance: '100.00' },
    });
    expect(res.statusCode).toBe(404);
  });

  it('PATCH /api/imports/:id updates statedBalance + statedBalanceDate and enriches the row', async () => {
    const { db } = await import('../src/db/client.js');
    const { fileImports } = await import('../src/db/schema.js');
    const [fi] = await db.insert(fileImports).values({
      userId: (await getUid()),
      accountId,
      filename: 'x.ofx', format: 'ofx',
      importedAt: new Date(),
      totalLines: 0, insertedCount: 0, dedupSkipped: 0,
    }).returning();
    const res = await app.inject({
      method: 'PATCH', url: `/api/imports/${fi!.id}`,
      headers: { cookie },
      payload: { statedBalance: '250.00', statedBalanceDate: '2026-06-30' },
    });
    expect(res.statusCode).toBe(200);
    const row = res.json().fileImport;
    expect(row.statedBalance).toBe('250.00');
    expect(row.statedBalanceDate).toBe('2026-06-30');
    // The account has no transactions, so computedBalance == openingBalance
    // and delta = statedBalance − opening.
    expect(row.computedBalance).toBe('0.00');
    expect(row.delta).toBe('250.00');
  });

  it('PATCH /api/imports/:id clears the reconciliation fields when sent as null/empty', async () => {
    const { db } = await import('../src/db/client.js');
    const { fileImports } = await import('../src/db/schema.js');
    const [fi] = await db.insert(fileImports).values({
      userId: (await getUid()),
      accountId,
      filename: 'y.ofx', format: 'ofx',
      importedAt: new Date(),
      totalLines: 0, insertedCount: 0, dedupSkipped: 0,
      statedBalance: '999.00', statedBalanceDate: '2026-01-01',
    }).returning();
    const res = await app.inject({
      method: 'PATCH', url: `/api/imports/${fi!.id}`,
      headers: { cookie },
      payload: { statedBalance: null, statedBalanceDate: '' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().fileImport.statedBalance).toBeNull();
    expect(res.json().fileImport.statedBalanceDate).toBeNull();
  });

  it('POST /api/imports/photo accepts a JPEG and creates a photo draft', async () => {
    const sharp = (await import('sharp')).default;
    const jpeg = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#fff' } })
      .jpeg().toBuffer();
    const { headers, payload } = await buildForm('statement.jpg', jpeg, 'image/jpeg');
    const res = await app.inject({
      method: 'POST', url: `/api/imports/photo?accountId=${accountId}`,
      headers: { cookie, ...headers },
      payload,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.kind).toBe('needs_template');
    expect(body.sourceKind).toBe('photo');
    expect(body.ocrStatus).toBe('pending');
    expect(body.ocrTotal).toBe(1);
  });

  // A scanned PDF (image only, no text layer) is OCRed by the PDF path
  // itself: the frontend must open the wizard on this draft rather than
  // re-sending the PDF to /api/imports/photo, which rejects it (see below).
  it('POST /api/imports with an image-only PDF returns an OCR draft (no_text_layer)', async () => {
    const sharp = (await import('sharp')).default;
    const PDFDocument = (await import('pdfkit')).default;
    const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#1a3d7c' } })
      .png().toBuffer();
    const pdf: Buffer = await new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4' });
      const chunks: Buffer[] = [];
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      doc.image(png, 50, 50, { width: 400 });
      doc.end();
    });
    const { headers, payload } = await buildForm('scan.pdf', pdf, 'application/pdf');
    const res = await app.inject({
      method: 'POST', url: `/api/imports?accountId=${accountId}`,
      headers: { cookie, ...headers },
      payload,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.kind).toBe('needs_template');
    expect(body.reason).toBe('no_text_layer');
    expect(body.sourceKind).toBe('pdf');
    expect(body.ocrStatus).toBe('pending');
    expect(body.ocrTotal).toBe(1);
    expect(body.pages[0].pngBase64.length).toBeGreaterThan(0);
  });

  it('POST /api/imports/photo rejects a PDF payload with 400', async () => {
    const pdf = Buffer.from('%PDF-1.4\n', 'utf8');
    const { headers, payload } = await buildForm('statement.pdf', pdf, 'application/pdf');
    const res = await app.inject({
      method: 'POST', url: `/api/imports/photo?accountId=${accountId}`,
      headers: { cookie, ...headers },
      payload,
    });
    expect(res.statusCode).toBe(400);
  });

  it('POST /api/imports/photo rejects a >25MB payload with 400 and domain error', async () => {
    const oversized = Buffer.alloc(25.5 * 1024 * 1024, 0xff);
    const { headers, payload } = await buildForm('oversized.jpg', oversized, 'image/jpeg');
    const res = await app.inject({
      method: 'POST', url: `/api/imports/photo?accountId=${accountId}`,
      headers: { cookie, ...headers },
      payload,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/photo too large/i);
  });

  it('GET /api/imports/pdf/drafts/:id/ocr-status returns 404 for unknown draft', async () => {
    const res = await app.inject({
      method: 'GET', url: '/api/imports/pdf/drafts/999999/ocr-status', headers: { cookie },
    });
    expect(res.statusCode).toBe(404);
  });

  it('GET /api/imports/pdf/drafts/:id/ocr-status reflects ocr_status', async () => {
    // Insert a draft directly to bypass the OCR async job for this test.
    const { db } = await import('../src/db/client.js');
    const { pdfImportDrafts } = await import('../src/db/schema.js');
    const uid = await getUid();
    const [draft] = await db.insert(pdfImportDrafts).values({
      userId: uid, accountId, pdfBytes: '', textItems: [], fingerprint: '',
      sourceKind: 'pdf', ocrStatus: 'pending', ocrTotal: 3, ocrProgress: 1,
    }).returning();
    const res = await app.inject({
      method: 'GET', url: `/api/imports/pdf/drafts/${draft!.id}/ocr-status`, headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'pending', progress: 1, total: 3 });
  });

  async function countTransactions(): Promise<number> {
    const { db } = await import('../src/db/client.js');
    const { transactions } = await import('../src/db/schema.js');
    const { sql } = await import('drizzle-orm');
    const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(transactions);
    return r?.n ?? 0;
  }

  describe('POST /api/imports/pdf/templates (override_rows)', () => {
    const validZones = {
      headerZone: { page: 0, x: 0, y: 0, w: 1, h: 1 },
      tableZone: { page: 0, x: 0, y: 0, w: 1, h: 1 },
      tableRepeatsPerPage: false,
      rowsStartY: 0,
      columns: [
        { xStart: 0, xEnd: 1, role: 'date' },
        { xStart: 1, xEnd: 2, role: 'description' },
        { xStart: 2, xEnd: 3, role: 'amountSigned' },
      ],
    };

    it('with override_rows bypasses zone parsing', async () => {
      const uid = await getUid();
      const { db } = await import('../src/db/client.js');
      const { pdfImportDrafts } = await import('../src/db/schema.js');
      const [draft] = await db.insert(pdfImportDrafts).values({
        userId: uid, accountId, pdfBytes: '', textItems: [], fingerprint: 'override-test',
        sourceKind: 'pdf', ocrStatus: 'ready', ocrTotal: 1, ocrProgress: 1,
      }).returning();

      const res = await app.inject({
        method: 'POST', url: '/api/imports/pdf/templates',
        headers: { cookie, 'content-type': 'application/json' },
        payload: JSON.stringify({
          draftId: draft!.id,
          label: 'override-import',
          zones: validZones,
          override_rows: [
            { date: '2026-06-14', label: 'CARREFOUR', amount: '-34.20' },
            { date: '2026-06-15', label: 'SNCF', amount: '-87,00' },
          ],
        }),
      });
      expect(res.statusCode).toBe(201);
      expect(res.json().result.insertedCount).toBe(2);
    });

    it('returns 410 draft_expired when the draft belongs to another user', async () => {
      const { db } = await import('../src/db/client.js');
      const { pdfImportDrafts, users, accounts } = await import('../src/db/schema.js');
      const [foreignUser] = await db.insert(users).values({
        username: `foreign-apply-${Date.now()}`,
        passwordHash: 'not-a-real-hash',
      }).returning();
      const [foreignAccount] = await db.insert(accounts).values({
        userId: foreignUser!.id, name: 'Foreign', type: 'checking', openingDate: '2025-01-01',
      }).returning();
      const [draft] = await db.insert(pdfImportDrafts).values({
        userId: foreignUser!.id,
        accountId: foreignAccount!.id,
        pdfBytes: '', textItems: [], fingerprint: 'foreign-apply-test',
        sourceKind: 'pdf', ocrStatus: 'ready', ocrTotal: 1, ocrProgress: 1,
      }).returning();
      const before = await countTransactions();

      const res = await app.inject({
        method: 'POST', url: '/api/imports/pdf/templates',
        headers: { cookie, 'content-type': 'application/json' },
        payload: JSON.stringify({
          draftId: draft!.id,
          label: 'attacker-import',
          zones: validZones,
          override_rows: [
            { date: '2026-06-14', label: 'ATTACKER-CONTROLLED', amount: '-999.99' },
          ],
        }),
      });
      expect(res.statusCode).toBe(410);
      expect(res.json().code).toBe('draft_expired');
      expect(await countTransactions()).toBe(before);
    });
  });

  describe('POST /api/imports/pdf/templates/preview', () => {
    async function insertDraft(zones: unknown = null, opts: { expired?: boolean; foreignUser?: boolean } = {}): Promise<number> {
      const PDFDocument = (await import('pdfkit')).default;
      const buf: Buffer = await new Promise((resolve) => {
        const doc = new PDFDocument({ size: 'A4', margin: 0 });
        const chunks: Buffer[] = [];
        doc.on('data', (c: Buffer) => chunks.push(c));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.font('Helvetica').fontSize(10);
        doc.text('BANQUE PREVIEW',                40,  30);
        doc.text("Relevé n°99999",                40,  60);
        doc.text('Date',     40,  200);
        doc.text('Libellé',  120, 200);
        doc.text('Montant',  480, 200);
        doc.text('15/01/2026',   40,  220);
        doc.text('CB CARREFOUR', 120, 220);
        doc.text('-42,30',       480, 220);
        doc.text('17/01/2026',   40,  240);
        doc.text('SALAIRE',      120, 240);
        doc.text('1 200,00',     480, 240);
        doc.end();
      });
      const { db } = await import('../src/db/client.js');
      const { pdfImportDrafts, users, accounts } = await import('../src/db/schema.js');
      let ownerId: number;
      let ownerAccountId = accountId;
      if (opts.foreignUser) {
        const [u] = await db.insert(users).values({
          username: `foreign-${Date.now()}`,
          passwordHash: 'not-a-real-hash',
        }).returning();
        ownerId = u!.id;
        const [a] = await db.insert(accounts).values({
          userId: ownerId, name: 'Foreign', type: 'checking', openingDate: '2025-01-01',
        }).returning();
        ownerAccountId = a!.id;
      } else {
        const { eq } = await import('drizzle-orm');
        const [u] = await db.select().from(users).where(eq(users.username, 'imp-user'));
        ownerId = u!.id;
      }
      const expiresAt = opts.expired
        ? new Date(Date.now() - 60_000)
        : new Date(Date.now() + 60 * 60_000);
      const [draft] = await db.insert(pdfImportDrafts).values({
        userId: ownerId,
        accountId: ownerAccountId,
        pdfBytes: buf.toString('base64'),
        textItems: [],
        fingerprint: 'preview-test',
        expiresAt,
      }).returning();
      return draft!.id;
    }

    const goodZones = {
      headerZone: { page: 0, x: 0, y: 0, w: 595, h: 100 },
      tableZone: { page: 0, x: 30, y: 195, w: 540, h: 200 },
      tableRepeatsPerPage: true,
      selectedPages: [0],
      columns: [
        { xStart: 30,  xEnd: 110, role: 'date' },
        { xStart: 110, xEnd: 470, role: 'description' },
        { xStart: 470, xEnd: 570, role: 'amountSigned' },
      ],
      rowsStartY: 210,
    };

    it('returns extracted rows without persisting anything', async () => {
      const draftId = await insertDraft();
      const before = await countTransactions();
      const res = await app.inject({
        method: 'POST', url: '/api/imports/pdf/templates/preview',
        headers: { cookie, 'content-type': 'application/json' },
        payload: JSON.stringify({ draftId, zones: goodZones }),
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(Array.isArray(body.rows)).toBe(true);
      expect(body.rows.length).toBeGreaterThan(0);
      expect(body.rows[0]).toMatchObject({
        date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        amount: expect.stringMatching(/^-?\d+\.\d{2}$/),
        rawLabel: expect.any(String),
      });
      const after = await countTransactions();
      expect(after).toBe(before);
    });

    it('returns 410 draft_expired when the draft is past its expiry', async () => {
      const draftId = await insertDraft(null, { expired: true });
      const res = await app.inject({
        method: 'POST', url: '/api/imports/pdf/templates/preview',
        headers: { cookie, 'content-type': 'application/json' },
        payload: JSON.stringify({ draftId, zones: goodZones }),
      });
      expect(res.statusCode).toBe(410);
      expect(res.json().code).toBe('draft_expired');
    });

    it('returns 410 draft_expired when the draft belongs to another user', async () => {
      const draftId = await insertDraft(null, { foreignUser: true });
      const res = await app.inject({
        method: 'POST', url: '/api/imports/pdf/templates/preview',
        headers: { cookie, 'content-type': 'application/json' },
        payload: JSON.stringify({ draftId, zones: goodZones }),
      });
      expect(res.statusCode).toBe(410);
      expect(res.json().code).toBe('draft_expired');
    });

    it('rejects missing body fields with 400', async () => {
      const res = await app.inject({
        method: 'POST', url: '/api/imports/pdf/templates/preview',
        headers: { cookie, 'content-type': 'application/json' },
        payload: JSON.stringify({ zones: goodZones }),
      });
      expect(res.statusCode).toBe(400);
    });

    it('returns rows: [] with skippedRows populated when zones don\'t match', async () => {
      const draftId = await insertDraft();
      const badZones = {
        ...goodZones,
        columns: [
          { xStart: 0, xEnd: 5, role: 'date' },
          { xStart: 5, xEnd: 10, role: 'description' },
          { xStart: 10, xEnd: 15, role: 'amountSigned' },
        ],
      };
      const res = await app.inject({
        method: 'POST', url: '/api/imports/pdf/templates/preview',
        headers: { cookie, 'content-type': 'application/json' },
        payload: JSON.stringify({ draftId, zones: badZones }),
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.rows).toEqual([]);
      expect(body.skippedRows.length).toBeGreaterThan(0);
    });
  });

  describe('POST /api/imports (CAMT.053/052 XML)', () => {
    const CAMT053 = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02">
  <BkToCstmrStmt>
    <GrpHdr><MsgId>msg-1</MsgId><CreDtTm>2026-06-15T00:00:00</CreDtTm></GrpHdr>
    <Stmt>
      <Id>stmt-1</Id>
      <Ntry>
        <Amt Ccy="EUR">25.30</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <Sts>BOOK</Sts>
        <BookgDt><Dt>2026-06-15</Dt></BookgDt>
        <AcctSvcrRef>REF-A</AcctSvcrRef>
        <NtryDtls><TxDtls>
          <RmtInf><Ustrd>CARREFOUR MULHOUSE</Ustrd></RmtInf>
          <RltdPties><Cdtr><Nm>CARREFOUR</Nm></Cdtr></RltdPties>
        </TxDtls></NtryDtls>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">1200.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>BOOK</Sts>
        <BookgDt><Dt>2026-06-14</Dt></BookgDt>
        <AcctSvcrRef>REF-B</AcctSvcrRef>
        <NtryDtls><TxDtls>
          <RmtInf><Ustrd>SALAIRE MAI</Ustrd></RmtInf>
          <RltdPties><Dbtr><Nm>ACME SARL</Nm></Dbtr></RltdPties>
        </TxDtls></NtryDtls>
      </Ntry>
    </Stmt>
  </BkToCstmrStmt>
</Document>`;

    it('imports a CAMT.053 statement end-to-end with correct signs, dates, labels', async () => {
      const { headers, payload } = await buildForm('statement.xml', CAMT053, 'application/xml');
      const res = await app.inject({
        method: 'POST', url: `/api/imports?accountId=${accountId}`,
        headers: { cookie, ...headers },
        payload,
      });
      expect(res.statusCode).toBe(201);
      const body = res.json();
      expect(body).toMatchObject({
        format: 'camt',
        accountId,
        totalLines: 2,
        insertedCount: 2,
        dedupSkipped: 0,
      });

      const { db } = await import('../src/db/client.js');
      const { transactions, fileImports } = await import('../src/db/schema.js');
      const { asc, eq } = await import('drizzle-orm');
      const rows = await db
        .select()
        .from(transactions)
        .where(eq(transactions.accountId, accountId))
        .orderBy(asc(transactions.date));
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        date: '2026-06-14',
        amount: '1200.00',
        rawLabel: 'SALAIRE MAI',
        fitid: 'REF-B',
      });
      expect(rows[1]).toMatchObject({
        date: '2026-06-15',
        amount: '-25.30',
        rawLabel: 'CARREFOUR MULHOUSE',
        fitid: 'REF-A',
      });

      const [fi] = await db.select().from(fileImports).where(eq(fileImports.id, body.fileImportId));
      expect(fi?.format).toBe('camt');
    });

    it('imports a CAMT.052 intraday report through the same route', async () => {
      const CAMT052 = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.052.001.02">
  <BkToCstmrAcctRpt>
    <GrpHdr><MsgId>m</MsgId><CreDtTm>2026-06-15T12:00:00</CreDtTm></GrpHdr>
    <Rpt>
      <Id>rpt-1</Id>
      <Ntry>
        <Amt Ccy="EUR">42.00</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <Sts>BOOK</Sts>
        <BookgDt><Dt>2026-06-15</Dt></BookgDt>
        <AcctSvcrRef>INTRA-1</AcctSvcrRef>
        <NtryDtls><TxDtls>
          <RmtInf><Ustrd>AMAZON EU</Ustrd></RmtInf>
        </TxDtls></NtryDtls>
      </Ntry>
    </Rpt>
  </BkToCstmrAcctRpt>
</Document>`;
      const { headers, payload } = await buildForm('intraday.xml', CAMT052, 'application/xml');
      const res = await app.inject({
        method: 'POST', url: `/api/imports?accountId=${accountId}`,
        headers: { cookie, ...headers },
        payload,
      });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ format: 'camt', insertedCount: 1 });
    });

    it('rejects non-CAMT XML with 400', async () => {
      const notCamt = '<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03"/>';
      const { headers, payload } = await buildForm('payment-init.xml', notCamt, 'application/xml');
      const res = await app.inject({
        method: 'POST', url: `/api/imports?accountId=${accountId}`,
        headers: { cookie, ...headers },
        payload,
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().message).toMatch(/CAMT\.053|CAMT\.052/i);
    });
  });
});

async function getUid(): Promise<number> {
  const { db } = await import('../src/db/client.js');
  const { users } = await import('../src/db/schema.js');
  const { eq } = await import('drizzle-orm');
  const [u] = await db.select().from(users).where(eq(users.username, 'imp-user'));
  return u!.id;
}
