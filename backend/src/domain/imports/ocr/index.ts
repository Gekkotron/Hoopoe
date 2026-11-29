import { createWorker, PSM, type Worker, type Block, type Word } from 'tesseract.js';

export interface OcrWord {
  pageIndex: number; str: string;
  xLeft: number; yTop: number; width: number; height: number;
  confidence: number;
}
export interface OcrPage {
  pageIndex: number; widthPx: number; heightPx: number;
  words: OcrWord[]; meanConfidence: number;
}

export function readPngDims(buf: Buffer): { widthPx: number; heightPx: number } {
  // PNG signature check
  if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) {
    throw new Error('OCR input is not a PNG');
  }
  // IHDR chunk starts at byte 8; type at bytes 12-15 must be 'IHDR' = 0x49484452
  if (buf.readUInt32BE(12) !== 0x49484452) {
    throw new Error('OCR input PNG missing IHDR chunk');
  }
  return { widthPx: buf.readUInt32BE(16), heightPx: buf.readUInt32BE(20) };
}

function flattenWords(blocks: Block[] | null): Word[] {
  return (blocks ?? []).flatMap((b) =>
    b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words)),
  );
}

// One-shot warning so the CDN fetch doesn't happen silently in an
// otherwise-offline deployment. `let` so a test can reset via re-import if
// ever needed.
let warnedAboutMissingLangPath = false;

export async function ocrPngPages(
  pngBase64Pages: string[],
  opts: {
    lang?: 'fra' | 'eng' | 'fra+eng';
    // Known render resolution of the pages (PDF renders); unset lets
    // Tesseract estimate it, which suits photos of unknown scale.
    dpi?: number;
    onPageDone?: (pageIndex: number, total: number) => void;
  } = {},
): Promise<OcrPage[]> {
  const lang = opts.lang ?? 'fra+eng';
  // In LAN-only/offline deploy, set OCR_LANG_PATH to a directory containing
  // fra.traineddata and eng.traineddata (both ~30 MB). Without it, tesseract.js
  // fetches from a CDN — the project ships an offline-privacy positioning, so
  // fire a one-shot warning to stderr on first OCR invocation. See SECURITY.md
  // ("Third-party network calls") for the operator-facing checklist.
  if (!process.env.OCR_LANG_PATH && !warnedAboutMissingLangPath) {
    warnedAboutMissingLangPath = true;
    // eslint-disable-next-line no-console
    console.warn(
      '[ocr] OCR_LANG_PATH is unset — tesseract.js will fetch fra.traineddata / eng.traineddata from a CDN on first use. Set OCR_LANG_PATH to keep OCR fully offline (see SECURITY.md).',
    );
  }
  const worker: Worker = await createWorker(
    lang,
    1,
    process.env.OCR_LANG_PATH ? { langPath: process.env.OCR_LANG_PATH } : undefined,
  );
  try {
    // Sparse-text segmentation: find every word wherever it sits, with no
    // layout analysis. The default (PSM 3, automatic layout) breaks on a
    // page that is nothing but a bordered table grid: a CIC statement's
    // continuation pages came back as noise ("IEEE CC cl NE"), not one date
    // read. Callers only use word boxes and rebuild rows from Y positions,
    // so Tesseract's reading order is never needed.
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SPARSE_TEXT,
      ...(opts.dpi ? { user_defined_dpi: String(opts.dpi) } : {}),
    });
    const out: OcrPage[] = [];
    for (let i = 0; i < pngBase64Pages.length; i++) {
      const b64 = pngBase64Pages[i]!;
      const buf = Buffer.from(b64, 'base64');
      const { widthPx, heightPx } = readPngDims(buf);
      // tesseract.js v6+ dropped the flat `data.words` list: words now live in
      // the blocks → paragraphs → lines → words tree, which is only populated
      // when the `blocks` output is requested explicitly.
      const { data } = await worker.recognize(buf, {}, { blocks: true });
      const words: OcrWord[] = [];
      let confSum = 0;
      let confCount = 0;
      for (const w of flattenWords(data.blocks)) {
        // Skip whitespace-only tokens tesseract sometimes emits.
        const text = (w.text ?? '').trim();
        if (!text) continue;
        const bbox = w.bbox;
        words.push({
          pageIndex: i,
          str: text,
          xLeft: bbox.x0,
          yTop: bbox.y0,
          width: bbox.x1 - bbox.x0,
          height: bbox.y1 - bbox.y0,
          confidence: (w.confidence ?? 0) / 100,
        });
        confSum += (w.confidence ?? 0) / 100;
        confCount += 1;
      }
      out.push({
        pageIndex: i, widthPx, heightPx, words,
        meanConfidence: confCount === 0 ? 0 : confSum / confCount,
      });
      opts.onPageDone?.(i, pngBase64Pages.length);
    }
    return out;
  } finally {
    await worker.terminate();
  }
}
