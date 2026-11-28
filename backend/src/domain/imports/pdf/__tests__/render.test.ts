import { describe, it, expect } from 'vitest';
import PDFDocument from 'pdfkit';
import { createCanvas } from '@napi-rs/canvas';
import { renderPagesToPng } from '../render.js';

function pngLogo(): Buffer {
  const canvas = createCanvas(40, 40);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#1a3d7c';
  ctx.fillRect(0, 0, 40, 40);
  return canvas.toBuffer('image/png');
}

function pdfWithImage(): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.fontSize(14).text('Export des mouvements', 50, 50);
    doc.image(pngLogo(), 450, 40, { width: 60 });
    doc.end();
  });
}

describe('renderPagesToPng', () => {
  // Regression: pdfjs-dist rasterises embedded images on a canvas from its
  // own @napi-rs/canvas copy; a second, mismatched copy in our tree made
  // drawImage throw "Value is non of these types `CanvasElement`, ...".
  it('renders a page that contains an embedded image', async () => {
    const pages = await renderPagesToPng(await pdfWithImage());
    expect(pages).toHaveLength(1);
    expect(pages[0]!.pngBase64.length).toBeGreaterThan(0);
    expect(pages[0]!.widthPt).toBeCloseTo(595.28, 1);
  });
});
