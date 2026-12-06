// requires Postgres + onboarding setup — run with RUN_DB_TESTS=1
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import type { FastifyInstance } from 'fastify';

const RUN = !!process.env.RUN_DB_TESTS;

const minimalZones = {
  headerZone: { page: 0, x: 0, y: 0, w: 595, h: 100 },
  tableZone: { page: 0, x: 30, y: 200, w: 540, h: 600 },
  tableRepeatsPerPage: false,
  rowsStartY: 210,
  columns: [
    { xStart: 30, xEnd: 110, role: 'date' },
    { xStart: 110, xEnd: 470, role: 'description' },
    { xStart: 470, xEnd: 570, role: 'amountSigned' },
  ],
};

let app: FastifyInstance;
let cookie: string;

describe.skipIf(!RUN)('/api/pdf-templates CRUD', () => {
  beforeAll(async () => {
    const { buildApp } = await import('../helpers/build-app.js');
    app = await buildApp();

    await app.inject({
      method: 'POST', url: '/api/onboarding/create',
      payload: { username: 'tplroutes', password: 'tpl-routes-1234' },
    });
    const login = await app.inject({
      method: 'POST', url: '/api/auth/login',
      payload: { username: 'tplroutes', password: 'tpl-routes-1234' },
    });
    cookie = login.cookies[0]!.name + '=' + login.cookies[0]!.value;
  });

  afterEach(async () => {
    const { db } = await import('../../src/db/client.js');
    const { pdfStatementTemplates, pdfImportDrafts } = await import('../../src/db/schema.js');
    await db.delete(pdfImportDrafts);
    await db.delete(pdfStatementTemplates);
  });

  it('lists, renames, and deletes templates', async () => {
    const { db } = await import('../../src/db/client.js');
    const { pdfStatementTemplates, users } = await import('../../src/db/schema.js');
    const { eq } = await import('drizzle-orm');

    const [user] = await db.select().from(users).where(eq(users.username, 'tplroutes'));
    const [tpl] = await db.insert(pdfStatementTemplates).values({
      userId: user!.id,
      fingerprint: 'abc123', label: 'Initial label',
      zones: minimalZones, source: 'interactive',
    }).returning();

    const list = await app.inject({ method: 'GET', url: '/api/pdf-templates', headers: { cookie } });
    expect(list.statusCode).toBe(200);
    expect(list.json().templates).toHaveLength(1);
    // hasPageAnchor is derived from zones.pageAnchor. minimalZones has none
    // → legacy filtering, false.
    expect(list.json().templates[0].hasPageAnchor).toBe(false);
    // zones themselves are not included in the list payload (bulky, only
    // useful to the wizard).
    expect(list.json().templates[0].zones).toBeUndefined();

    const rename = await app.inject({
      method: 'PUT', url: `/api/pdf-templates/${tpl!.id}`,
      headers: { cookie }, payload: { label: 'Renamed' },
    });
    expect(rename.statusCode).toBe(200);
    const after = await db.select().from(pdfStatementTemplates).where(eq(pdfStatementTemplates.id, tpl!.id));
    expect(after[0]!.label).toBe('Renamed');

    const del = await app.inject({ method: 'DELETE', url: `/api/pdf-templates/${tpl!.id}`, headers: { cookie } });
    expect(del.statusCode).toBe(204);
    // Scoped to this user: on CI every test file shares one database, so
    // other files' templates (e.g. the backup round-trip ones) are present.
    const final = await db.select().from(pdfStatementTemplates).where(eq(pdfStatementTemplates.userId, user!.id));
    expect(final).toHaveLength(0);
  });

  it('returns 404 when deleting a non-existent template', async () => {
    const del = await app.inject({ method: 'DELETE', url: '/api/pdf-templates/99999', headers: { cookie } });
    expect(del.statusCode).toBe(404);
  });

  it('returns 400 when PUT has nothing to update', async () => {
    const res = await app.inject({
      method: 'PUT', url: '/api/pdf-templates/1',
      headers: { cookie }, payload: {},
    });
    expect(res.statusCode).toBe(400);
  });

  it('exposes hasPageAnchor=true when the stored zones carry a pageAnchor', async () => {
    const { db } = await import('../../src/db/client.js');
    const { pdfStatementTemplates, users } = await import('../../src/db/schema.js');
    const { eq } = await import('drizzle-orm');

    const [user] = await db.select().from(users).where(eq(users.username, 'tplroutes'));
    await db.insert(pdfStatementTemplates).values({
      userId: user!.id,
      fingerprint: 'anchored',
      label: 'With anchor',
      zones: { ...minimalZones, pageAnchor: 'compte courant n° 12345' },
      source: 'interactive',
    });

    const list = await app.inject({ method: 'GET', url: '/api/pdf-templates', headers: { cookie } });
    expect(list.statusCode).toBe(200);
    const anchored = list.json().templates.find((t: { label: string }) => t.label === 'With anchor');
    expect(anchored.hasPageAnchor).toBe(true);
  });

  async function samplePdf(): Promise<Buffer> {
    const PDFDocument = (await import('pdfkit')).default;
    return new Promise((resolve) => {
      const doc = new PDFDocument({ size: 'A4', margin: 0 });
      const chunks: Buffer[] = [];
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.font('Helvetica').fontSize(10);
      doc.text('BANQUE EXAMPLE', 40, 30);
      doc.text('15/01/2026', 40, 220); doc.text('CB CARREFOUR', 120, 220); doc.text('-42,30', 480, 220);
      doc.text('17/01/2026', 40, 240); doc.text('SALAIRE', 120, 240); doc.text('1 200,00', 480, 240);
      doc.end();
    });
  }

  async function seedTemplate(withAccount: boolean) {
    const { db } = await import('../../src/db/client.js');
    const { pdfStatementTemplates, accounts, users } = await import('../../src/db/schema.js');
    const { eq } = await import('drizzle-orm');
    const [user] = await db.select().from(users).where(eq(users.username, 'tplroutes'));
    let accountId: number | null = null;
    if (withAccount) {
      const [acc] = await db.insert(accounts).values({
        userId: user!.id, name: `Edit Tpl Acc ${Date.now()}-${Math.random()}`, type: 'checking', openingDate: '2025-01-01',
      }).returning();
      accountId = acc!.id;
    }
    const [tpl] = await db.insert(pdfStatementTemplates).values({
      userId: user!.id, fingerprint: 'fp-edit', accountId, label: 'Old', zones: minimalZones, source: 'heuristic',
    }).returning();
    return tpl!;
  }

  async function postEditDraft(id: number | string, buf?: Buffer) {
    const FormData = (await import('form-data')).default;
    const form = new FormData();
    if (buf) form.append('file', buf, { filename: 's.pdf', contentType: 'application/pdf' });
    else form.append('note', 'x');
    return app.inject({
      method: 'POST', url: `/api/pdf-templates/${id}/edit-draft`,
      headers: { cookie, ...form.getHeaders() }, payload: form.getBuffer(),
    });
  }

  it('edit-draft + zones updates the template without importing', async () => {
    const tpl = await seedTemplate(true);
    const res = await postEditDraft(tpl.id, await samplePdf());
    expect(res.statusCode).toBe(200);
    const draft = res.json();
    expect(draft).toMatchObject({
      kind: 'needs_template', reason: 'template_edit', templateId: tpl.id, templateLabel: 'Old',
      ocrStatus: 'not_needed',
    });
    expect(draft.suggestedZones.rowsStartY).toBe(210);

    const newZones = { ...minimalZones, rowsStartY: 205 };
    const save = await app.inject({
      method: 'POST', url: `/api/pdf-templates/${tpl.id}/zones`, headers: { cookie },
      payload: { draftId: draft.draftId, label: '  New label ', zones: newZones },
    });
    expect(save.statusCode).toBe(200);
    expect(save.json()).toMatchObject({ templateId: tpl.id, rowCount: 2 });

    const { db } = await import('../../src/db/client.js');
    const { pdfStatementTemplates, pdfImportDrafts, transactions } = await import('../../src/db/schema.js');
    const { eq } = await import('drizzle-orm');
    const [after] = await db.select().from(pdfStatementTemplates).where(eq(pdfStatementTemplates.id, tpl.id));
    expect(after).toMatchObject({ label: 'New label', source: 'interactive', fingerprint: 'fp-edit', accountId: tpl.accountId });
    expect((after!.zones as { rowsStartY: number }).rowsStartY).toBe(205);
    expect(await db.select().from(pdfImportDrafts).where(eq(pdfImportDrafts.id, draft.draftId))).toHaveLength(0);
    expect(await db.select().from(transactions).where(eq(transactions.accountId, tpl.accountId!))).toHaveLength(0);
  });

  it('edit-draft guards: bad id, no file, unknown template, no account', async () => {
    expect((await postEditDraft('abc', await samplePdf())).statusCode).toBe(400);
    const tpl = await seedTemplate(false);
    expect((await postEditDraft(tpl.id)).statusCode).toBe(400);
    expect((await postEditDraft(99999999, await samplePdf())).statusCode).toBe(404);
    const r = await postEditDraft(tpl.id, await samplePdf());
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toBe('template has no account');
  });

  it('zones guards: missing fields, invalid zones, 0 rows, unknown draft', async () => {
    const tpl = await seedTemplate(true);
    const url = `/api/pdf-templates/${tpl.id}/zones`;
    const post = (payload: unknown) => app.inject({ method: 'POST', url, headers: { cookie }, payload: payload as object });
    expect((await post({ label: 'x', zones: minimalZones })).statusCode).toBe(400);
    const draft = (await postEditDraft(tpl.id, await samplePdf())).json();
    const bad = await post({ draftId: draft.draftId, label: 'x', zones: { ...minimalZones, columns: [] } });
    expect(bad.statusCode).toBe(400);
    const empty = await post({
      draftId: draft.draftId, label: 'x',
      zones: { ...minimalZones, tableZone: { ...minimalZones.tableZone, x: 5000 } },
    });
    expect(empty.statusCode).toBe(422);
    expect(empty.json().code).toBe('template_yielded_no_rows');
    const gone = await post({ draftId: 99999999, label: 'x', zones: minimalZones });
    expect(gone.statusCode).toBe(410);
    const none = await app.inject({
      method: 'POST', url: '/api/pdf-templates/99999999/zones', headers: { cookie },
      payload: { draftId: draft.draftId, label: 'x', zones: minimalZones },
    });
    expect(none.statusCode).toBe(404);
  });
});
