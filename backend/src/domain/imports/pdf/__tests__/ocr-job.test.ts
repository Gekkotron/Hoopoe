import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => {
  const where = vi.fn(async () => {});
  const set = vi.fn((_values: unknown) => ({ where }));
  return {
    ocrPngPages: vi.fn(),
    set,
    update: vi.fn(() => ({ set })),
  };
});

vi.mock('../../ocr/index.js', () => ({ ocrPngPages: h.ocrPngPages }));
vi.mock('../../../../db/client.js', () => ({ db: { update: h.update } }));

import { runOcrJob } from '../ocr-job.js';

const page = { pageIndex: 0, widthPx: 300, heightPx: 300, meanConfidence: 0.9, words: [
  { pageIndex: 0, str: '15/12/2020', xLeft: 300, yTop: 150, width: 150, height: 30, confidence: 0.9 },
] };

describe('runOcrJob', () => {
  beforeEach(() => {
    h.ocrPngPages.mockReset();
    h.set.mockClear();
  });

  it('forwards a known render DPI to OCR (PDF renders)', async () => {
    h.ocrPngPages.mockResolvedValue([page]);
    await runOcrJob(1, ['png'], 150 / 72, 150);
    expect(h.ocrPngPages.mock.calls[0]![1]).toMatchObject({ dpi: 150 });
  });

  it('lets OCR estimate the DPI when none is given (photos)', async () => {
    h.ocrPngPages.mockResolvedValue([page]);
    await runOcrJob(1, ['png'], 1);
    expect(h.ocrPngPages.mock.calls[0]![1]).not.toHaveProperty('dpi');
  });

  it('stores words rescaled into page points', async () => {
    h.ocrPngPages.mockResolvedValue([page]);
    await runOcrJob(1, ['png'], 2, 144);
    const stored = h.set.mock.calls.at(-1)![0] as { textItems: Array<{ xLeft: number; yTop: number }>; ocrStatus: string };
    expect(stored.ocrStatus).toBe('ready');
    expect(stored.textItems[0]).toMatchObject({ xLeft: 150, yTop: 75 });
  });
});
