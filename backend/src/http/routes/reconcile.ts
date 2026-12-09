import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, between, eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { accounts, transactions, pdfStatementTemplates } from '../../db/schema.js';
import { userId } from '../plugins/auth.js';
import { pdfLimitBody } from './imports-errors.js';
import { extractText } from '../../domain/imports/pdf/text-extract.js';
import { fingerprintHeader } from '../../domain/imports/pdf/fingerprint.js';
import { parseStatementRows } from '../../domain/imports/pdf/parse-rows.js';
import type { TemplateZones } from '../../domain/imports/pdf/zones.js';
import { normalizeLabel } from '../../domain/imports/normalize.js';
import { computeDedupKeys } from '../../domain/imports/dedup.js';
import { reconcile, renderReconcileSummary, type StatementLine, type ExistingTx } from '../../domain/reconcile/reconcile.js';

const PDF_MAX_BYTES = 10 * 1024 * 1024;

// The PDF arrives base64 in JSON, so the body is ~4/3 of the file. Without a
// route limit Fastify's 1 MiB default answers 413 for any PDF past ~750 KB,
// long before the 10 MB check below. The slack covers the other fields.
export const base64Length = (bytes: number): number => 4 * Math.ceil(bytes / 3);
export const RECONCILE_BODY_LIMIT = base64Length(PDF_MAX_BYTES) + 64 * 1024;
const DATE_TOLERANCE_DAYS = 3;

// Shift a YYYY-MM-DD date by n days (UTC), used to widen the existing-transactions
// fetch window so fuzzy matching can see counterparts just outside the statement period.
function shiftDays(d: string, n: number): string {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

const Body = z.object({
  pdfBase64: z.string().min(1),
  accountId: z.number().int().positive(),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export async function reconcileRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', app.requireAuth);

  app.post('/api/reconcile', { bodyLimit: RECONCILE_BODY_LIMIT }, async (req, reply) => {
    const uid = userId(req);
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid input', issues: parsed.error.issues });
    const { pdfBase64, accountId, fromDate, toDate } = parsed.data;

    const [acc] = await db.select({ id: accounts.id, name: accounts.name })
      .from(accounts).where(and(eq(accounts.id, accountId), eq(accounts.userId, uid)));
    if (!acc) return reply.code(400).send({ error: 'account not found' });

    const buffer = Buffer.from(pdfBase64, 'base64');
    if (buffer.byteLength > PDF_MAX_BYTES) return reply.code(413).send({ error: 'PDF exceeds 10MB limit' });

    let pages;
    try {
      pages = await extractText(buffer);
    } catch (err) {
      if ((err as { code?: unknown } | null)?.code === 'pdf_encrypted') return reply.code(400).send({ code: 'pdf_encrypted', error: 'PDF is password-protected' });
      const limit = pdfLimitBody(err);
      if (limit) return reply.code(413).send(limit);
      return reply.code(400).send({ error: 'could not read PDF', message: err instanceof Error ? err.message : String(err) });
    }
    if (pages.every((p) => p.items.length === 0)) {
      return reply.code(422).send({ code: 'needs_template', reason: 'no_text_layer', error: 'PDF has no text layer; set up a template via Hoopoe import first' });
    }
    const fingerprint = fingerprintHeader(pages[0]!);
    const [tpl] = await db.select().from(pdfStatementTemplates)
      .where(and(eq(pdfStatementTemplates.fingerprint, fingerprint), eq(pdfStatementTemplates.accountId, accountId)));
    if (!tpl) {
      return reply.code(422).send({ code: 'needs_template', reason: 'no_template', error: 'no saved template for this statement + account; import it once in Hoopoe first' });
    }
    const rowsRes = parseStatementRows(pages, tpl.zones as TemplateZones);
    if (rowsRes.kind === 'stale') {
      return reply.code(422).send({ code: 'needs_template', reason: 'template_stale', error: 'saved template no longer matches this PDF; re-train it via Hoopoe import' });
    }

    // Numbered like an import of the same statement, so the n-th
    // identical line matches the n-th stored row exactly.
    const labels = rowsRes.rows.map((r) => normalizeLabel(r.rawLabel));
    const keys = computeDedupKeys(rowsRes.rows.map((r, i) => ({
      accountId, date: r.date, amount: r.amount, normalizedLabel: labels[i]!, fitid: r.fitid,
    })));
    const statement: StatementLine[] = rowsRes.rows.map((r, i) => ({
      date: r.date, amount: r.amount, rawLabel: r.rawLabel, normalizedLabel: labels[i]!,
      dedupKey: keys[i]!,
    }));

    const dates = statement.map((s) => s.date).sort();
    const from = fromDate ?? dates[0] ?? '0000-01-01';
    const to = toDate ?? dates[dates.length - 1] ?? '9999-12-31';

    // Widen the fetch window by ±dateToleranceDays so fuzzy matching can see a counterpart
    // transaction dated just outside the statement's [from,to] period. The TRUE (unwidened)
    // from/to are still passed into reconcile() below so the `extra` bucket stays period-bounded.
    const rows = await db.select({
      id: transactions.id, date: transactions.date, amount: transactions.amount,
      rawLabel: transactions.rawLabel, normalizedLabel: transactions.normalizedLabel,
      dedupKey: transactions.dedupKey, transferGroupId: transactions.transferGroupId,
    }).from(transactions)
      .where(and(
        eq(transactions.userId, uid),
        eq(transactions.accountId, accountId),
        between(transactions.date, shiftDays(from, -DATE_TOLERANCE_DAYS), shiftDays(to, DATE_TOLERANCE_DAYS)),
      ))
      .orderBy(transactions.date, transactions.id);
    const existing: ExistingTx[] = rows.map((r) => ({ ...r }));

    const report = reconcile(statement, existing, { dateToleranceDays: DATE_TOLERANCE_DAYS, from, to });
    return { account: { id: acc.id, name: acc.name }, ...report, summaryText: renderReconcileSummary(report, acc.name) };
  });
}
