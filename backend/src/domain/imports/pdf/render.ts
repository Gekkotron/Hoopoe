import { createCanvas, Path2D, DOMMatrix, ImageData } from '@napi-rs/canvas';
import { assertCanvasSize, assertPageCount } from './limits.js';

// pdfjs-dist v4 auto-polyfills these globals via CJS require(), but that can
// fail silently in some ESM environments (e.g. vitest). Ensure they are set
// before the lazy pdfjs import runs.
if (!globalThis.Path2D) Object.assign(globalThis, { Path2D });
if (!globalThis.DOMMatrix) Object.assign(globalThis, { DOMMatrix });
if (!globalThis.ImageData) Object.assign(globalThis, { ImageData });

export interface RenderedPage {
  pageIndex: number;
  pngBase64: string;
  widthPt: number;
  heightPt: number;
}

export const TARGET_DPI = 150;
export const RENDER_SCALE = TARGET_DPI / 72;       // PDF user space is 72dpi
const SCALE = RENDER_SCALE;

let pdfjsModule: typeof import('pdfjs-dist/legacy/build/pdf.mjs') | null = null;
async function loadPdfjs() {
  if (!pdfjsModule) pdfjsModule = await import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjsModule;
}

export async function renderPagesToPng(buf: Buffer): Promise<RenderedPage[]> {
  const pdfjs = await loadPdfjs();
  // pdfjs-dist v6 removed `isEvalSupported`: fonts are no longer compiled via
  // eval/new Function, so there is no code-evaluation path left to disable.
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buf),
    useSystemFonts: true,
  });
  const doc = await loadingTask.promise;

  try {
    // Check every page's size before rendering any of them, so an oversized
    // page late in the file fails fast instead of after the earlier renders.
    assertPageCount(doc.numPages);
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const viewport = page.getViewport({ scale: SCALE });
      assertCanvasSize(i - 1, viewport.width, viewport.height);
      pages.push(page);
    }
    const out: RenderedPage[] = [];
    for (const [pageIndex, page] of pages.entries()) {
      const viewportBase = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: SCALE });
      const canvas = createCanvas(viewport.width, viewport.height);
      const ctx = canvas.getContext('2d');
      // @napi-rs/canvas is API-compatible with the DOM canvas pdfjs expects.
      const renderParams = { canvas, canvasContext: ctx, viewport } as unknown as Parameters<typeof page.render>[0];
      await page.render(renderParams).promise;
      const pngBuf = await canvas.encode('png');
      out.push({
        pageIndex,
        pngBase64: pngBuf.toString('base64'),
        widthPt: viewportBase.width,
        heightPt: viewportBase.height,
      });
    }
    return out;
  } finally {
    await loadingTask.destroy();
  }
}
