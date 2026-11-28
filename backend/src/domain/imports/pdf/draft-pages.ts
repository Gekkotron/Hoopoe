import type { PdfPageText } from './text-extract.js';
import { hydrateDraftPages } from './hydrate.js';

interface DraftRow {
  pdfBytes: unknown;
  textItems: unknown;
  sourceKind: string;
  ocrStatus: string;
}

// Decodes a stored draft's PDF bytes and rebuilds its page text.
export async function loadDraftPages(draft: DraftRow): Promise<PdfPageText[]> {
  // The column SHOULD be TEXT holding a base64 string (migration 0004 aligns
  // the runtime shape with the schema). Defensive Buffer handling stays as a
  // safety net so a regression surfaces with a clear message rather than a
  // mystery "Invalid PDF structure" from pdfjs.
  const stored = draft.pdfBytes;
  const b64 = typeof stored === 'string' ? stored : (stored as Buffer).toString('utf8');
  const buf = Buffer.from(b64, 'base64');
  // The %PDF magic-byte guard is meaningful only when we're about to run
  // pdfjs on the buffer — skip it for photo drafts (PNG bytes are legit).
  if (draft.sourceKind !== 'photo') {
    if (buf.length < 4 || buf.subarray(0, 4).toString('latin1') !== '%PDF') {
      const head = buf.subarray(0, 8).toString('hex');
      throw new Error(
        `stored draft is not a valid PDF (got first bytes ${head}); ` +
        `re-upload the file or check migration 0004_pdf_bytes_to_text has been applied`,
      );
    }
  }
  return hydrateDraftPages({
    pdfBytes: b64,
    textItems: draft.textItems,
    sourceKind: draft.sourceKind,
    ocrStatus: draft.ocrStatus,
  });
}
