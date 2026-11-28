import { and, eq, sql } from 'drizzle-orm';
import { db } from '../../../db/client.js';
import { pdfImportDrafts, pdfStatementTemplates } from '../../../db/schema.js';
import { extractText } from './text-extract.js';
import { fingerprintHeader } from './fingerprint.js';
import { parkDraft, type ParkedDraft } from './park-draft.js';
import { applyTemplate } from './template-apply.js';
import { stampPageAnchors } from './stamp-anchors.js';
import { loadDraftPages } from './draft-pages.js';
import { validateZones, type TemplateZones } from './zones.js';
import { draftExpiredError } from './hydrate.js';

export type EditDraftResult = ParkedDraft & { templateId: number; templateLabel: string };

function codedError(code: string, message: string): Error {
  const err = new Error(message);
  (err as { code?: string }).code = code;
  return err;
}

async function findOwnedTemplate(templateId: number, userId: number) {
  const [tpl] = await db
    .select()
    .from(pdfStatementTemplates)
    .where(and(eq(pdfStatementTemplates.id, templateId), eq(pdfStatementTemplates.userId, userId)));
  return tpl;
}

// Parks a sample statement as a draft so the wizard can repaint an existing
// template's zones on it. Throws code 'template_not_found' / 'template_no_account'.
export async function createTemplateEditDraft(opts: {
  templateId: number;
  userId: number;
  buffer: Buffer;
}): Promise<EditDraftResult> {
  const tpl = await findOwnedTemplate(opts.templateId, opts.userId);
  if (!tpl) throw codedError('template_not_found', 'template not found');
  if (tpl.accountId === null) throw codedError('template_no_account', 'template has no account');
  const pages = await extractText(opts.buffer);
  const noText = pages.every((p) => p.items.length === 0);
  const fingerprint = noText ? '' : fingerprintHeader(pages[0]!);
  const parked = await parkDraft(
    { accountId: tpl.accountId, userId: opts.userId, buffer: opts.buffer },
    pages,
    fingerprint,
    tpl.zones as TemplateZones,
    'template_edit',
    undefined,
    noText,
  );
  return { ...parked, templateId: tpl.id, templateLabel: tpl.label };
}

export interface SaveTemplateZonesResult {
  templateId: number;
  rowCount: number;
  skippedRows: Array<{ rowText: string; reason: string }>;
}

// Saves painted zones onto an existing template (fingerprint and account are
// left alone) after checking they yield rows on the draft. No transactions
// are imported. Throws code 'template_not_found', 'draft_expired' or
// 'template_yielded_no_rows'.
export async function saveTemplateZones(opts: {
  templateId: number;
  userId: number;
  draftId: number;
  label: string;
  zones: TemplateZones;
}): Promise<SaveTemplateZonesResult> {
  validateZones(opts.zones);
  const tpl = await findOwnedTemplate(opts.templateId, opts.userId);
  if (!tpl) throw codedError('template_not_found', 'template not found');
  const [draft] = await db.select().from(pdfImportDrafts).where(eq(pdfImportDrafts.id, opts.draftId));
  if (!draft || draft.userId !== opts.userId) throw draftExpiredError();
  if (draft.expiresAt < new Date()) {
    await db.delete(pdfImportDrafts).where(eq(pdfImportDrafts.id, opts.draftId));
    throw draftExpiredError();
  }
  const pages = await loadDraftPages(draft);
  stampPageAnchors(pages, opts.zones);
  const { rows, skippedRows } = applyTemplate(pages, opts.zones);
  if (rows.length === 0) throw codedError('template_yielded_no_rows', 'template_yielded_no_rows');
  await db
    .update(pdfStatementTemplates)
    .set({ zones: opts.zones, label: opts.label.trim(), source: 'interactive', updatedAt: sql`now()` })
    .where(and(eq(pdfStatementTemplates.id, opts.templateId), eq(pdfStatementTemplates.userId, opts.userId)));
  await db.delete(pdfImportDrafts).where(eq(pdfImportDrafts.id, opts.draftId));
  return { templateId: opts.templateId, rowCount: rows.length, skippedRows };
}
