import { describe, it, expect } from 'vitest';
import { pdfLimitBody } from '../imports-errors.js';
import { PdfLimitError } from '../../../domain/imports/pdf/limits.js';

describe('pdfLimitBody', () => {
  it('maps both PDF limit errors to a coded body', () => {
    expect(pdfLimitBody(new PdfLimitError('pdf_too_many_pages', 'PDF has 101 pages (max 100)')))
      .toEqual({ code: 'pdf_too_many_pages', error: 'PDF has 101 pages (max 100)' });
    expect(pdfLimitBody(new PdfLimitError('pdf_page_too_large', 'too big')))
      .toEqual({ code: 'pdf_page_too_large', error: 'too big' });
  });

  it('ignores any other error', () => {
    expect(pdfLimitBody(new Error('boom'))).toBeNull();
    expect(pdfLimitBody(Object.assign(new Error('x'), { code: 'pdf_encrypted' }))).toBeNull();
    expect(pdfLimitBody('nope')).toBeNull();
  });
});
