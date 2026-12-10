import { createRequire } from 'node:module';

// Builds a one-page bank-statement PDF with a real text layer, the shape the
// backend's PDF import reads (backend/src/domain/imports/pdf/). pdfkit is a
// backend devDependency: the full-stack suite needs backend deps installed
// anyway (its webServer boots the backend), so borrow it from there rather
// than adding a PDF writer to the frontend.
const require = createRequire(new URL('../../backend/package.json', import.meta.url));

type PdfDoc = {
  font(name: string): PdfDoc;
  fontSize(size: number): PdfDoc;
  text(s: string, x: number, y: number): PdfDoc;
  on(event: 'data', cb: (chunk: Buffer) => void): void;
  on(event: 'end', cb: () => void): void;
  end(): void;
};
const PDFDocument = require('pdfkit') as new (opts: object) => PdfDoc;

export type StatementRow = { date: string; label: string; amount: string };

// A4, no margins, Helvetica 10pt. Columns at x=40 (date), 120 (label) and
// 480 (amount); rows every 20pt from y=220, under a header row at y=200.
export const LAYOUT = {
  widthPt: 595.28,
  heightPt: 841.89,
  headerRowY: 200,
  firstRowY: 220,
  rowStep: 20,
  dateX: 40,
  labelX: 120,
  amountX: 480,
};

export function statementPdf(title: string, rows: StatementRow[]): Promise<Buffer> {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.font('Helvetica').fontSize(10);
    doc.text(title, 40, 30);
    doc.text('Relevé de compte', 40, 60);
    doc.text('Date', LAYOUT.dateX, LAYOUT.headerRowY);
    doc.text('Libellé', LAYOUT.labelX, LAYOUT.headerRowY);
    doc.text('Montant', LAYOUT.amountX, LAYOUT.headerRowY);
    rows.forEach((r, i) => {
      const y = LAYOUT.firstRowY + i * LAYOUT.rowStep;
      doc.text(r.date, LAYOUT.dateX, y);
      doc.text(r.label, LAYOUT.labelX, y);
      doc.text(r.amount, LAYOUT.amountX, y);
    });
    doc.end();
  });
}
