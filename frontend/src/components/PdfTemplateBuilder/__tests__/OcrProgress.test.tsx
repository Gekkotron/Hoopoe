import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { OcrProgress } from '../OcrProgress';
import * as api from '../../../api/pdf-templates';
import { pinLocale } from '../../../test/i18n';

function withProviders(children: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, refetchInterval: 100 } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

// OcrProgress renders French strings by default (the app's current UI
// language). Preload the 'pdf-template' namespace for both locales so
// `useTranslation` never suspends mid-render, then pin the active language
// to French so the existing French-literal assertions below keep matching
// real rendered text.
pinLocale('pdf-template');

beforeEach(() => vi.restoreAllMocks());

describe('OcrProgress', () => {
  it('renders a progress bar and calls onReady when status turns ready', async () => {
    let call = 0;
    vi.spyOn(api, 'getOcrStatus').mockImplementation(async () => {
      call++;
      if (call < 3) return { status: 'pending', progress: call, total: 3 };
      return { status: 'ready', progress: 3, total: 3, meanConfidence: 0.9 };
    });
    const onReady = vi.fn();
    const onError = vi.fn();
    render(withProviders(<OcrProgress draftId={42} onReady={onReady} onError={onError} />));
    expect(screen.getByText(/reconnaissance/i)).toBeInTheDocument();
    // Two real 1s poll intervals must elapse before the mock flips to
    // 'ready' (call 3) — that lands at ~2000ms on the nose, so a 2000ms
    // bound is flush against render/promise overhead and flakes. Give it
    // real headroom instead of shrinking the component's poll interval.
    await waitFor(() => expect(onReady).toHaveBeenCalled(), { timeout: 3000 });
    expect(onError).not.toHaveBeenCalled();
  });

  it('calls onError when status turns error', async () => {
    vi.spyOn(api, 'getOcrStatus').mockResolvedValue({
      status: 'error', progress: 0, total: 1, error: 'tesseract crashed',
    });
    const onReady = vi.fn();
    const onError = vi.fn();
    render(withProviders(<OcrProgress draftId={42} onReady={onReady} onError={onError} />));
    await waitFor(() => expect(onError).toHaveBeenCalledWith('tesseract crashed'));
    expect(onReady).not.toHaveBeenCalled();
  });
});

describe('OcrProgress — failed poll', () => {
  it('stops spinning on a failed status poll, shows an error with retry, and resumes on retry', async () => {
    let fail = true;
    const spy = vi.spyOn(api, 'getOcrStatus').mockImplementation(async () => {
      if (fail) throw new Error('status endpoint down');
      return { status: 'ready', progress: 2, total: 2, meanConfidence: 0.9 };
    });
    const onReady = vi.fn();
    const onError = vi.fn();
    const user = userEvent.setup();
    render(withProviders(<OcrProgress draftId={42} onReady={onReady} onError={onError} />));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Impossible de suivre la reconnaissance');
    expect(alert).toHaveTextContent('status endpoint down');
    // The progress bar is gone: nothing keeps spinning on a dead poll.
    expect(screen.queryByText(/pages$/)).not.toBeInTheDocument();
    const callsAtError = spy.mock.calls.length;
    await new Promise((r) => setTimeout(r, 300));
    expect(spy.mock.calls.length).toBe(callsAtError);

    fail = false;
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    await waitFor(() => expect(onReady).toHaveBeenCalled());
    expect(onError).not.toHaveBeenCalled();
  });
});
