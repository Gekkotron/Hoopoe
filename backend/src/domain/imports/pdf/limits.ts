// Upper bounds on the work one uploaded PDF can cause. The byte cap
// (PDF_MAX_BYTES) does not bound this: a few-KB file can declare thousands
// of pages, or a page whose MediaBox rasterises to a multi-GB canvas.
//
// Real statements sit far below these: a yearly statement is tens of pages,
// and an A4 page at 150 DPI is ~1240 × 1754 px (2.2 MP).
export const PDF_MAX_PAGES = 100;
// 4096² px ≈ 64 MB of RGBA per canvas.
export const PDF_MAX_PAGE_PIXELS = 4096 * 4096;
// Caps a long, narrow page that the pixel budget alone would let through,
// well under the canvas backend's own dimension limit.
export const PDF_MAX_PAGE_SIDE_PX = 16384;

export type PdfLimitCode = 'pdf_too_many_pages' | 'pdf_page_too_large';

export class PdfLimitError extends Error {
  constructor(readonly code: PdfLimitCode, message: string) {
    super(message);
    this.name = 'PdfLimitError';
  }
}

export function assertPageCount(numPages: number): void {
  if (numPages > PDF_MAX_PAGES) {
    throw new PdfLimitError(
      'pdf_too_many_pages',
      `PDF has ${numPages} pages (max ${PDF_MAX_PAGES})`,
    );
  }
}

export function assertCanvasSize(pageIndex: number, widthPx: number, heightPx: number): void {
  const w = Math.ceil(widthPx);
  const h = Math.ceil(heightPx);
  if (w > PDF_MAX_PAGE_SIDE_PX || h > PDF_MAX_PAGE_SIDE_PX || w * h > PDF_MAX_PAGE_PIXELS) {
    throw new PdfLimitError(
      'pdf_page_too_large',
      `PDF page ${pageIndex + 1} would render at ${w} × ${h} px (max ${PDF_MAX_PAGE_PIXELS} px, ${PDF_MAX_PAGE_SIDE_PX} px a side)`,
    );
  }
}
