import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../i18n';
import { useSyncSettingsLanguage } from '../useSyncSettingsLanguage';
import { DEFAULTS } from '../settings';

vi.mock('../../api/client', async () => {
  const actual = await vi.importActual<typeof import('../../api/client')>('../../api/client');
  return { ...actual, api: vi.fn() };
});
import { api } from '../../api/client';
const apiMock = vi.mocked(api);

function wrap() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

const patches = () =>
  apiMock.mock.calls.filter(([, init]) => (init as { method?: string } | undefined)?.method === 'PATCH');

beforeEach(async () => {
  apiMock.mockReset();
  await i18n.changeLanguage('fr');
});
afterEach(async () => {
  await i18n.changeLanguage('fr');
});

describe('useSyncSettingsLanguage', () => {
  it('pushes the UI language to the server when the stored one differs', async () => {
    apiMock.mockImplementation(async (_p: string, init?: unknown) =>
      (init as { method?: string } | undefined)?.method === 'PATCH'
        ? { settings: { ...DEFAULTS, language: 'fr' } }
        : { settings: { ...DEFAULTS, language: null } });
    renderHook(() => useSyncSettingsLanguage(), { wrapper: wrap() });
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0]![1]).toMatchObject({ json: { language: 'fr' } });
  });

  it('does nothing when the server already has the UI language', async () => {
    apiMock.mockResolvedValue({ settings: { ...DEFAULTS, language: 'fr' } });
    renderHook(() => useSyncSettingsLanguage(), { wrapper: wrap() });
    await waitFor(() => expect(apiMock).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(patches()).toHaveLength(0);
  });

  it('follows a language switch', async () => {
    let stored: 'en' | 'fr' | null = 'fr';
    apiMock.mockImplementation(async (_p: string, init?: unknown) => {
      const i = init as { method?: string; json?: { language?: 'en' | 'fr' } } | undefined;
      if (i?.method === 'PATCH') stored = i.json?.language ?? stored;
      return { settings: { ...DEFAULTS, language: stored } };
    });
    renderHook(() => useSyncSettingsLanguage(), { wrapper: wrap() });
    await waitFor(() => expect(apiMock).toHaveBeenCalled());
    await act(async () => { await i18n.changeLanguage('en'); });
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0]![1]).toMatchObject({ json: { language: 'en' } });
  });

  it('tries once per language when the PATCH fails, so it cannot loop', async () => {
    apiMock.mockImplementation(async (_p: string, init?: unknown) => {
      if ((init as { method?: string } | undefined)?.method === 'PATCH') throw new Error('boom');
      return { settings: { ...DEFAULTS, language: null } };
    });
    renderHook(() => useSyncSettingsLanguage(), { wrapper: wrap() });
    await waitFor(() => expect(patches()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(patches()).toHaveLength(1);
  });
});
