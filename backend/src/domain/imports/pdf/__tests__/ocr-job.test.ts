import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => {
  const where = vi.fn(async () => {});
  const set = vi.fn((_values: unknown) => ({ where }));
  return {
    ocrPngPages: vi.fn(),
    where,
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
    h.where.mockReset();
    h.where.mockImplementation(async () => {});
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

  it('marks the draft as errored when OCR fails', async () => {
    h.ocrPngPages.mockRejectedValue(new Error('tesseract died'));
    await runOcrJob(7, ['png'], 1);
    expect(h.set.mock.calls.at(-1)![0]).toEqual({ ocrStatus: 'error', ocrError: 'tesseract died' });
  });

  it('never rejects, even when recording the failure also fails', async () => {
    h.ocrPngPages.mockRejectedValue(new Error('tesseract died'));
    h.where.mockRejectedValue(new Error('db down'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(runOcrJob(7, ['png'], 1)).resolves.toBeUndefined();
      expect(errSpy).toHaveBeenCalled();
    } finally {
      errSpy.mockRestore();
    }
  });

  it('never rejects when storing the OCR result fails', async () => {
    h.ocrPngPages.mockResolvedValue([page]);
    h.where.mockRejectedValue(new Error('db down'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(runOcrJob(7, ['png'], 1)).resolves.toBeUndefined();
    } finally {
      errSpy.mockRestore();
    }
  });

  it('runs OCR jobs one at a time by default, queueing the rest', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    h.ocrPngPages.mockImplementationOnce(async () => { await gate; return [page]; });
    h.ocrPngPages.mockResolvedValue([page]);

    const first = runOcrJob(1, ['png'], 1);
    const second = runOcrJob(2, ['png'], 1);
    await new Promise((r) => setImmediate(r));
    expect(h.ocrPngPages).toHaveBeenCalledTimes(1);

    release();
    await Promise.all([first, second]);
    expect(h.ocrPngPages).toHaveBeenCalledTimes(2);
  });

  it('keeps the queue moving after a failed job', async () => {
    h.ocrPngPages.mockRejectedValueOnce(new Error('bad page'));
    h.ocrPngPages.mockResolvedValue([page]);
    await Promise.all([runOcrJob(1, ['png'], 1), runOcrJob(2, ['png'], 1)]);
    expect(h.ocrPngPages).toHaveBeenCalledTimes(2);
    expect(h.set.mock.calls.at(-1)![0]).toMatchObject({ ocrStatus: 'ready' });
  });
});
