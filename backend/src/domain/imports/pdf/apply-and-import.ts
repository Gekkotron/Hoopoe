import { eq, sql } from 'drizzle-orm';
import { db } from '../../../db/client.js';
import { pdfImportDrafts, pdfStatementTemplates } from '../../../db/schema.js';
import { applyTemplate } from './template-apply.js';
import { stampPageAnchors } from './stamp-anchors.js';
import { loadDraftPages } from './draft-pages.js';
import { validateZones, type TemplateZones } from './zones.js';
import { runImport, type ImportResult } from '../import-service.js';
import { draftExpiredError } from './hydrate.js';

export interface ApplyTemplateImportedResult {
  result: ImportResult;
  skippedRows: Array<{ rowText: string; reason: string }>;
}

export async function applyTemplateAndImport(opts: {
  draftId: number;
  label: string;
  zones: TemplateZones;
  overrideRows?: Array<{ date: string; label: string; amount: string }>;
  userId: number;
}): Promise<ApplyTemplateImportedResult> {
  validateZones(opts.zones);
  const [draft] = await db.select().from(pdfImportDrafts).where(eq(pdfImportDrafts.id, opts.draftId));
  if (!draft || draft.userId !== opts.userId) throw draftExpiredError();
  if (draft.expiresAt < new Date()) {
    await db.delete(pdfImportDrafts).where(eq(pdfImportDrafts.id, opts.draftId));
    throw draftExpiredError();
  }

  // The user hand-fixed OCR misreads in the preview panel — skip zone
  // parsing entirely and hand the reviewed rows straight to runImport.
  // The template row from the earlier zone-painting step is left as-is;
  // this call only imports transactions, it doesn't retrain the template.
  if (opts.overrideRows && opts.overrideRows.length > 0) {
    const prepared = opts.overrideRows.map((r) => ({
      date: r.date,
      amount: r.amount.replace(',', '.'),
      rawLabel: r.label,
      memo: null,
      fitid: null,
    }));
    const result = await runImport({
      filename: opts.label,
      accountId: draft.accountId,
      userId: draft.userId!,
      format: 'pdf',
      prepared,
    });
    await db.delete(pdfImportDrafts).where(eq(pdfImportDrafts.id, opts.draftId));
    return { result, skippedRows: [] };
  }

  const pages = await loadDraftPages(draft);
  stampPageAnchors(pages, opts.zones);

  const { rows, skippedRows } = applyTemplate(pages, opts.zones);
  if (rows.length === 0) {
    const err = new Error('template_yielded_no_rows');
    (err as { code?: string }).code = 'template_yielded_no_rows';
    throw err;
  }
  // Import FIRST. If runImport throws, the template upsert and draft delete
  // never happen — the draft stays alive (so the user can retry), and the
  // template isn't created/overwritten on a failed run.
  const result = await runImport({
    filename: opts.label,
    accountId: draft.accountId,
    userId: draft.userId!,
    format: 'pdf',
    prepared: rows,
  });
  await db.insert(pdfStatementTemplates).values({
    userId: draft.userId,
    fingerprint: draft.fingerprint,
    accountId: draft.accountId,
    label: opts.label,
    zones: opts.zones,
    source: 'interactive',
  }).onConflictDoUpdate({
    target: [pdfStatementTemplates.fingerprint, pdfStatementTemplates.accountId],
    set: { label: opts.label, zones: opts.zones, source: 'interactive', updatedAt: sql`now()` },
  });
  await db.delete(pdfImportDrafts).where(eq(pdfImportDrafts.id, opts.draftId));
  return { result, skippedRows };
}
