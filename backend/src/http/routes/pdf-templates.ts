import type { FastifyInstance } from 'fastify';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { pdfStatementTemplates } from '../../db/schema.js';
import { validateZones, type TemplateZones } from '../../domain/imports/pdf/zones.js';
import { createTemplateEditDraft, saveTemplateZones } from '../../domain/imports/pdf/edit-template.js';
import { userId } from '../plugins/auth.js';
import { errCode, errMessage, pdfLimitBody } from './imports-errors.js';

export async function pdfTemplatesRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', app.requireAuth);

  app.get('/api/pdf-templates', async (req) => {
    const uid = userId(req);
    const rows = await db
      .select({
        id: pdfStatementTemplates.id,
        fingerprint: pdfStatementTemplates.fingerprint,
        accountId: pdfStatementTemplates.accountId,
        label: pdfStatementTemplates.label,
        source: pdfStatementTemplates.source,
        zones: pdfStatementTemplates.zones,
        createdAt: pdfStatementTemplates.createdAt,
        updatedAt: pdfStatementTemplates.updatedAt,
      })
      .from(pdfStatementTemplates)
      .where(eq(pdfStatementTemplates.userId, uid))
      .orderBy(desc(pdfStatementTemplates.updatedAt));
    // Surface `hasPageAnchor` so the UI can flag legacy templates that still
    // use absolute page indices — those silently drop transactions when a
    // future statement has more pages than the sample. Keep zones out of the
    // response payload (they're bulky and only useful to the wizard).
    return {
      templates: rows.map(({ zones, ...rest }) => {
        const z = zones as TemplateZones | null;
        const anchor = z && typeof z.pageAnchor === 'string' ? z.pageAnchor.trim() : '';
        return {
          ...rest,
          hasPageAnchor: anchor.length > 0,
          // Also surface the anchor strings so the UI can show what a
          // template will match against — a quick diagnostic when a user
          // suspects the wrong pages are being processed.
          pageAnchor: anchor.length > 0 ? anchor : null,
          otherAnchors: Array.isArray(z?.otherAnchors) ? z!.otherAnchors : [],
        };
      }),
    };
  });

  app.put('/api/pdf-templates/:id', async (req, reply) => {
    const uid = userId(req);
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'invalid id' });
    const body = req.body as { label?: string; zones?: TemplateZones };
    const updates: Record<string, unknown> = { updatedAt: sql`now()` };
    if (typeof body.label === 'string' && body.label.trim()) updates.label = body.label.trim();
    if (body.zones) {
      validateZones(body.zones);
      updates.zones = body.zones;
    }
    if (Object.keys(updates).length === 1) {
      return reply.code(400).send({ error: 'nothing to update' });
    }
    const [row] = await db
      .update(pdfStatementTemplates)
      .set(updates)
      .where(and(eq(pdfStatementTemplates.id, id), eq(pdfStatementTemplates.userId, uid)))
      .returning();
    if (!row) return reply.code(404).send({ error: 'not found' });
    return { template: row };
  });

  app.delete('/api/pdf-templates/:id', async (req, reply) => {
    const uid = userId(req);
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'invalid id' });
    const r = await db
      .delete(pdfStatementTemplates)
      .where(and(eq(pdfStatementTemplates.id, id), eq(pdfStatementTemplates.userId, uid)))
      .returning({ id: pdfStatementTemplates.id });
    if (r.length === 0) return reply.code(404).send({ error: 'not found' });
    return reply.code(204).send();
  });

  app.post('/api/pdf-templates/:id/edit-draft', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'invalid id' });
    if (!req.isMultipart()) return reply.code(400).send({ error: 'no file uploaded' });
    const data = await req.file({ limits: { fileSize: 20 * 1024 * 1024 } });
    if (!data) return reply.code(400).send({ error: 'no file uploaded' });
    const buffer = await data.toBuffer();
    try {
      return await createTemplateEditDraft({ templateId: id, userId: userId(req), buffer });
    } catch (err: unknown) {
      const code = errCode(err);
      if (code === 'template_not_found') return reply.code(404).send({ error: 'not found' });
      if (code === 'template_no_account') return reply.code(400).send({ error: 'template has no account' });
      if (code === 'pdf_encrypted') return reply.code(400).send({ code: 'pdf_encrypted', error: 'PDF is password-protected' });
      const limit = pdfLimitBody(err);
      if (limit) return reply.code(413).send(limit);
      app.log.error({ err }, 'template edit draft failed');
      return reply.code(400).send({ error: 'edit draft failed', message: errMessage(err) });
    }
  });

  app.post('/api/pdf-templates/:id/zones', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: 'invalid id' });
    const body = req.body as { draftId?: number; label?: string; zones?: TemplateZones } | undefined;
    if (!body?.draftId || !body.label?.trim() || !body.zones) {
      return reply.code(400).send({ error: 'draftId, label, and zones are required' });
    }
    try {
      const r = await saveTemplateZones({
        templateId: id,
        userId: userId(req),
        draftId: body.draftId,
        label: body.label,
        zones: body.zones,
      });
      return reply.code(200).send(r);
    } catch (err: unknown) {
      const code = errCode(err);
      if (code === 'template_not_found') return reply.code(404).send({ error: 'not found' });
      if (code === 'draft_expired') return reply.code(410).send({ code: 'draft_expired', error: 'draft expired or not found' });
      if (code === 'template_yielded_no_rows') return reply.code(422).send({ code: 'template_yielded_no_rows', error: 'zones produced 0 rows' });
      return reply.code(400).send({ error: errMessage(err) });
    }
  });
}
