import { MultiAccountFileError } from '../../domain/imports/single-account-guard.js';

// Narrows a caught `unknown` to its optional string `code` field — import
// errors from importPdf / applyTemplateAndImport / previewTemplate carry a
// discriminator like 'pdf_encrypted' / 'draft_expired' /
// 'template_yielded_no_rows' that the HTTP layer branches on for status.
export function errCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const c = (err as { code: unknown }).code;
    if (typeof c === 'string') return c;
  }
  return undefined;
}

export function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// A PDF past the page-count or canvas-size bounds
// (domain/imports/pdf/limits.ts): the route answers 413 with this body.
export function pdfLimitBody(err: unknown): { code: string; error: string } | null {
  const code = errCode(err);
  if (code === 'pdf_too_many_pages' || code === 'pdf_page_too_large') {
    return { code, error: errMessage(err) };
  }
  return null;
}

export function multiAccountBody(err: unknown): { code: string; error: string; accounts: string[] } | null {
  if (!(err instanceof MultiAccountFileError)) return null;
  return { code: err.code, error: err.message, accounts: err.accounts };
}
