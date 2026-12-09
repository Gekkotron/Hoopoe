import { StrictMode } from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { BankSyncCallback } from '../BankSyncCallback';
import type { Account } from '../../api/types';
import { pinLocale } from '../../test/i18n';

pinLocale('settings');

vi.mock('../../api/client', async () => {
  const actual = await vi.importActual<typeof import('../../api/client')>('../../api/client');
  return { ...actual, api: vi.fn() };
});
import { api } from '../../api/client';
const apiMock = vi.mocked(api);

const ACCOUNTS = [
  { id: 1, name: 'Compte courant', currency: 'EUR' },
  { id: 2, name: 'Livret A', currency: 'EUR' },
] as Account[];

const SESSION = {
  connection: { id: 11, aspspName: 'CIC', validUntil: '2099-01-01' },
  accounts: [
    { uid: 'uid-1', iban: 'FR7612345', name: 'Compte Courant CIC', currency: 'EUR' },
    { uid: 'uid-2', iban: null, name: null, currency: null },
  ],
};

type Handler = (init?: { method?: string; json?: unknown }) => unknown;

// Route the api mock by "METHOD path"; unrouted calls reject loudly.
function routeApi(handlers: Record<string, Handler>): void {
  apiMock.mockImplementation(async (path: string, init?: { method?: string; json?: unknown }) => {
    const key = `${init?.method ?? 'GET'} ${path}`;
    const handler = handlers[key];
    if (!handler) throw new Error(`no mock for ${key}`);
    return handler(init);
  });
}

function renderAt(url: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/bank-sync/callback" element={<BankSyncCallback />} />
            <Route path="/data/bank-sync" element={<div>bank sync settings page</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </StrictMode>,
  );
  return { invalidate };
}

const exchangeCalls = () =>
  apiMock.mock.calls.filter(([path]) => path === '/api/bank-sync/sessions');

beforeEach(() => {
  apiMock.mockReset();
});

describe('BankSyncCallback', () => {
  it('shows an error and never calls the API when ?code is missing', async () => {
    routeApi({ 'GET /api/accounts': () => ({ accounts: ACCOUNTS }) });
    renderAt('/bank-sync/callback');

    expect(await screen.findByText(/Code d'autorisation absent de l'URL/)).toBeInTheDocument();
    expect(exchangeCalls()).toHaveLength(0);
    expect(screen.getByRole('link', { name: 'Retour à la synchronisation bancaire' }))
      .toHaveAttribute('href', '/data/bank-sync');
  });

  it('exchanges the single-use code exactly once, even under StrictMode', async () => {
    let resolve!: (v: unknown) => void;
    routeApi({
      'GET /api/accounts': () => ({ accounts: ACCOUNTS }),
      'POST /api/bank-sync/sessions': () => new Promise((r) => { resolve = r; }),
    });
    const { invalidate } = renderAt('/bank-sync/callback?code=abc123');

    // Loading state while the exchange is in flight.
    expect(screen.getByText('Finalisation de la connexion avec votre banque…')).toBeInTheDocument();
    await waitFor(() => expect(exchangeCalls()).toHaveLength(1));
    expect(exchangeCalls()[0]![1]).toEqual({ method: 'POST', json: { code: 'abc123' } });

    resolve(SESSION);
    expect(await screen.findByText('Associer les comptes CIC')).toBeInTheDocument();
    expect(exchangeCalls()).toHaveLength(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['bank-sync-connections'] });

    // One mapping row per bank account; a nameless account falls back to its uid.
    expect(screen.getByText('Compte Courant CIC (EUR)')).toBeInTheDocument();
    expect(screen.getByText('uid-2')).toBeInTheDocument();
  });

  it('shows the failure message when the exchange fails', async () => {
    routeApi({
      'GET /api/accounts': () => ({ accounts: ACCOUNTS }),
      'POST /api/bank-sync/sessions': () => { throw new Error('boom'); },
    });
    renderAt('/bank-sync/callback?code=abc123');

    expect(await screen.findByText(/La connexion a échoué/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enregistrer' })).not.toBeInTheDocument();
  });

  it('saves the chosen mappings, leaving untouched accounts unmapped, then returns to settings', async () => {
    const saved: unknown[] = [];
    routeApi({
      'GET /api/accounts': () => ({ accounts: ACCOUNTS }),
      'POST /api/bank-sync/sessions': () => SESSION,
      'PUT /api/bank-sync/connections/11/mappings': (init) => { saved.push(init?.json); return {}; },
    });
    const { invalidate } = renderAt('/bank-sync/callback?code=abc123');
    const user = userEvent.setup();

    const select = await screen.findByLabelText('Compte Hoopoe pour Compte Courant CIC');
    // Hoopoe accounts load in parallel with the exchange.
    await waitFor(() => expect(select).toHaveTextContent('Livret A (EUR)'));
    await user.selectOptions(select, '2');

    // Map then un-map the second account: it goes back to null.
    const second = screen.getByLabelText('Compte Hoopoe pour uid-2');
    await user.selectOptions(second, '1');
    await user.selectOptions(second, '');

    invalidate.mockClear();
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));

    expect(await screen.findByText('bank sync settings page')).toBeInTheDocument();
    expect(saved).toEqual([
      {
        mappings: [
          { bankAccountUid: 'uid-1', accountId: 2 },
          { bankAccountUid: 'uid-2', accountId: null },
        ],
      },
    ]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['bank-sync-connections'] });
  });

  it('shows a generic error and stays put when saving the mappings fails', async () => {
    routeApi({
      'GET /api/accounts': () => ({ accounts: ACCOUNTS }),
      'POST /api/bank-sync/sessions': () => SESSION,
      'PUT /api/bank-sync/connections/11/mappings': () => { throw new Error('boom'); },
    });
    renderAt('/bank-sync/callback?code=abc123');

    await userEvent.click(await screen.findByRole('button', { name: 'Enregistrer' }));

    expect(await screen.findByText('Une erreur est survenue. Réessayez.')).toBeInTheDocument();
    expect(screen.queryByText('bank sync settings page')).not.toBeInTheDocument();
  });

  it('lets the user skip mapping for later', async () => {
    routeApi({
      'GET /api/accounts': () => ({ accounts: ACCOUNTS }),
      'POST /api/bank-sync/sessions': () => SESSION,
    });
    renderAt('/bank-sync/callback?code=abc123');

    await userEvent.click(await screen.findByRole('link', { name: 'Plus tard' }));

    expect(await screen.findByText('bank sync settings page')).toBeInTheDocument();
    expect(apiMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
  });
});
