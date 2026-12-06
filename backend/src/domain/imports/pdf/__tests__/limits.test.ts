import { describe, it, expect, vi } from 'vitest';
import PDFDocument from 'pdfkit';
import * as canvasMod from '@napi-rs/canvas';
import { renderPagesToPng } from '../render.js';
import { extractText } from '../text-extract.js';
import { PDF_MAX_PAGES, PDF_MAX_PAGE_PIXELS, PDF_MAX_PAGE_SIDE_PX } from '../limits.js';

vi.mock('@napi-rs/canvas', async (orig) => {
  const real = await orig<typeof import('@napi-rs/canvas')>();
  return { ...real, createCanvas: vi.fn(real.createCanvas) };
});

// One PDF, one page per entry, each page `size` points wide/tall.
function buildPdf(sizes: Array<[number, number]>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: sizes[0], margin: 0, autoFirstPage: true });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.fontSize(10).text('Relevé', 20, 20, { lineBreak: false });
    for (const size of sizes.slice(1)) {
      doc.addPage({ size, margin: 0 });
      doc.fontSize(10).text('Suite', 20, 20, { lineBreak: false });
    }
    doc.end();
  });
}

const A4: [number, number] = [595.28, 841.89];

describe('PDF work bounds', () => {
  it('keeps the canvas budget well above a 150 DPI A4 page', () => {
    // A4 at 150 DPI is ~1240 × 1754 px; the caps must leave real statements alone.
    expect(PDF_MAX_PAGE_PIXELS).toBeGreaterThan(1240 * 1754 * 4);
    expect(PDF_MAX_PAGE_SIDE_PX).toBeGreaterThan(1754 * 4);
  });

  it('rejects a huge-MediaBox page before allocating a canvas', async () => {
    // A tiny file whose one page is 14400 pt square (the PDF spec maximum):
    // at 150 DPI that is a 30000 × 30000 px canvas, ~3.6 GB of RGBA.
    const buf = await buildPdf([[14400, 14400]]);
    expect(buf.byteLength).toBeLessThan(10_000);
    const createCanvas = vi.mocked(canvasMod.createCanvas);
    createCanvas.mockClear();
    await expect(renderPagesToPng(buf)).rejects.toMatchObject({ code: 'pdf_page_too_large' });
    expect(createCanvas).not.toHaveBeenCalled();
  });

  it('rejects an oversized page that is not the first, before rendering any page', async () => {
    const buf = await buildPdf([A4, [A4[0], 14400]]);
    const createCanvas = vi.mocked(canvasMod.createCanvas);
    createCanvas.mockClear();
    await expect(renderPagesToPng(buf)).rejects.toMatchObject({ code: 'pdf_page_too_large' });
    expect(createCanvas).not.toHaveBeenCalled();
  });

  it('rejects a very long, narrow page on its side length', async () => {
    // 100 pt × 14400 pt at 150 DPI = 208 × 30000 px: few pixels, too tall.
    const buf = await buildPdf([[100, 14400]]);
    await expect(renderPagesToPng(buf)).rejects.toMatchObject({ code: 'pdf_page_too_large' });
  });

  it('still extracts text from a huge-MediaBox page (no canvas involved)', async () => {
    const buf = await buildPdf([[14400, 14400]]);
    const pages = await extractText(buf);
    expect(pages).toHaveLength(1);
    expect(pages[0]!.items.map((i) => i.str)).toContain('Relevé');
  });

  it('rejects a PDF over the page cap in extractText', async () => {
    const buf = await buildPdf(Array.from({ length: PDF_MAX_PAGES + 1 }, () => A4));
    await expect(extractText(buf)).rejects.toMatchObject({ code: 'pdf_too_many_pages' });
  });

  it('rejects a PDF over the page cap in renderPagesToPng before rendering', async () => {
    const buf = await buildPdf(Array.from({ length: PDF_MAX_PAGES + 1 }, () => A4));
    const createCanvas = vi.mocked(canvasMod.createCanvas);
    createCanvas.mockClear();
    await expect(renderPagesToPng(buf)).rejects.toMatchObject({ code: 'pdf_too_many_pages' });
    expect(createCanvas).not.toHaveBeenCalled();
  });

  it('accepts a PDF exactly at the page cap in extractText', async () => {
    const buf = await buildPdf(Array.from({ length: PDF_MAX_PAGES }, () => A4));
    const pages = await extractText(buf);
    expect(pages).toHaveLength(PDF_MAX_PAGES);
  });
});
