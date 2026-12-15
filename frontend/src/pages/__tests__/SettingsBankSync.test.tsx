import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { SettingsBankSync } from '../SettingsBankSync';
import { consentRedirectUrl, extractAuthCode, soonestExpiring } from '../SettingsBankSync-lib';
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

const CONNECTION = {
  id: 11,
  aspspName: 'CIC',
  aspspCountry: 'FR',
  validUntil: '2099-01-01',
  status: 'active',
  createdAt: '2026-07-30T00:00:00Z',
  accounts: [
    {
      bankAccountUid: 'uid-1',
      iban: 'FR7612345',
      name: 'Compte Courant CIC',
      currency: 'EUR',
      accountId: null,
      lastSyncedAt: null,
    },
  ],
};

type Responses = Record<string, unknown>;

// Route the api mock by "METHOD path"; unrouted calls reject loudly.
function routeApi(responses: Responses): void {
  apiMock.mockImplementation(async (path: string, init?: { method?: string }) => {
    const key = `${init?.method ?? 'GET'} ${path}`;
    if (key in responses) return responses[key];
    throw new Error(`no mock for ${key}`);
  });
}

function renderSection() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <SettingsBankSync accounts={ACCOUNTS} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  apiMock.mockReset();
});

describe('consentRedirectUrl', () => {
  it('upgrades a plain-http LAN origin to its https twin', () => {
    expect(consentRedirectUrl('http://192.168.1.91:8000')).toBe(
      'https://192.168.1.91:8000/bank-sync/callback',
    );
  });

  it('keeps http for localhost and https as-is', () => {
    expect(consentRedirectUrl('http://localhost:8000')).toBe('http://localhost:8000/bank-sync/callback');
    expect(consentRedirectUrl('http://127.0.0.1:5173')).toBe('http://127.0.0.1:5173/bank-sync/callback');
    expect(consentRedirectUrl('https://athena.example')).toBe('https://athena.example/bank-sync/callback');
  });
});

describe('extractAuthCode', () => {
  it('extracts the code from a pasted redirect URL', () => {
    expect(extractAuthCode('http://192.168.1.5:3000/bank-sync/callback?code=abc-123&state=x')).toBe('abc-123');
    expect(extractAuthCode('https://example.com/redirect?state=x&code=zzz')).toBe('zzz');
  });

  it('accepts a bare code', () => {
    expect(extractAuthCode('  abc-123  ')).toBe('abc-123');
  });

  it('rejects empty input, code-less URLs, and free text', () => {
    expect(extractAuthCode('')).toBeNull();
    expect(extractAuthCode('https://example.com/redirect?state=x')).toBeNull();
    expect(extractAuthCode('not a code at all')).toBeNull();
  });
});

describe('SettingsBankSync', () => {
  it('finalizes a consent manually from a pasted redirect URL', async () => {
    routeApi({
      'GET /api/bank-sync/status': { configured: true, applicationId: 'app-123' },
      'GET /api/bank-sync/connections': { connections: [] },
      'GET /api/bank-sync/aspsps': { aspsps: [] },
      'POST /api/bank-sync/sessions': { connection: { id: 12 }, accounts: [] },
    });

    renderSection();
    const user = userEvent.setup();

    await user.click(await screen.findByText(/Finaliser manuellement/));
    await user.type(
      screen.getByLabelText("URL de retour ou code d'autorisation"),
      'http://unreachable.example/cb?code=code-42',
    );
    await user.click(screen.getByRole('button', { name: 'Valider' }));

    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith('/api/bank-sync/sessions', {
        method: 'POST',
        json: { code: 'code-42' },
      });
    });
    expect(await screen.findByText(/Connexion créée/)).toBeInTheDocument();
  });

  it('saves credentials and flips to the configured view', async () => {
    let configured = false;
    apiMock.mockImplementation(async (path: string, init?: { method?: string; json?: unknown }) => {
      const key = `${init?.method ?? 'GET'} ${path}`;
      if (key === 'GET /api/bank-sync/status') {
        return configured
          ? { configured: true, applicationId: 'app-123' }
          : { configured: false, applicationId: null };
      }
      if (key === 'PUT /api/bank-sync/credentials') {
        configured = true;
        return { configured: true, applicationId: 'app-123' };
      }
      if (key === 'GET /api/bank-sync/connections') return { connections: [] };
      if (key === 'GET /api/bank-sync/aspsps') return { aspsps: [] };
      throw new Error(`no mock for ${key}`);
    });

    renderSection();
    const user = userEvent.setup();

    await user.type(
      await screen.findByLabelText("Identifiant d'application"),
      'app-123',
    );
    await user.type(
      screen.getByLabelText('Clé privée (PEM)'),
      'PEMKEY',
    );
    await user.click(screen.getByRole('button', { name: 'Enregistrer les identifiants' }));

    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith('/api/bank-sync/credentials', {
        method: 'PUT',
        json: { applicationId: 'app-123', privateKey: 'PEMKEY' },
      });
    });
    expect(await screen.findByText(/Application configurée : app-123/)).toBeInTheDocument();
  });

  it('saves an account mapping from the connection card', async () => {
    routeApi({
      'GET /api/bank-sync/status': { configured: true, applicationId: 'app-123' },
      'GET /api/bank-sync/connections': { connections: [CONNECTION] },
      'GET /api/bank-sync/aspsps': { aspsps: [{ name: 'CIC', country: 'FR' }] },
      'PUT /api/bank-sync/connections/11/mappings': { connection: CONNECTION },
    });

    renderSection();
    const user = userEvent.setup();

    const select = await screen.findByLabelText(/Compte Hoopoe pour Compte Courant CIC/);
    await user.selectOptions(select, '2');

    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith('/api/bank-sync/connections/11/mappings', {
        method: 'PUT',
        json: { mappings: [{ bankAccountUid: 'uid-1', accountId: 2 }] },
      });
    });
  });

  it('lists the deduplicated rows after a sync', async () => {
    routeApi({
      'GET /api/bank-sync/status': { configured: true, applicationId: 'app-123' },
      'GET /api/bank-sync/connections': { connections: [CONNECTION] },
      'GET /api/bank-sync/aspsps': { aspsps: [] },
      'POST /api/bank-sync/sync': {
        results: [
          {
            connectionId: 11,
            aspspName: 'CIC',
            status: 'ok',
            accounts: [
              {
                bankAccountUid: 'uid-1',
                accountId: 1,
                imported: 1,
                dedupSkipped: 2,
                dedupSkippedRows: [
                  { date: '2026-07-10', amount: '-25.30', rawLabel: 'CARTE 09/07 CARREFOUR' },
                  { date: '2026-07-01', amount: '1800.00', rawLabel: 'EMPLOYEUR SA' },
                ],
                skipped: null,
              },
            ],
          },
        ],
      },
    });

    renderSection();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Synchroniser' }));
    await user.click(await screen.findByText('Voir les doublons ignorés (2)'));
    expect(screen.getByText(/CARTE 09\/07 CARREFOUR/)).toBeInTheDocument();
    expect(screen.getByText(/EMPLOYEUR SA/)).toBeInTheDocument();
  });

  it('shows the reconnect chip and button on a needs_reconnect connection', async () => {
    routeApi({
      'GET /api/bank-sync/status': { configured: true, applicationId: 'app-123' },
      'GET /api/bank-sync/connections': {
        connections: [{ ...CONNECTION, status: 'needs_reconnect' }],
      },
      'GET /api/bank-sync/aspsps': { aspsps: [] },
    });

    renderSection();

    expect(await screen.findByTestId('bank-sync-reconnect-chip-11')).toHaveTextContent(
      'Reconnexion requise',
    );
    expect(screen.getByRole('button', { name: 'Reconnecter' })).toBeInTheDocument();
    // A flagged connection is never synced against the bank from the UI.
    expect(screen.queryByRole('button', { name: 'Synchroniser' })).not.toBeInTheDocument();
  });

  it('shows the pre-expiry warning chip when the consent ends within 14 days', async () => {
    const soon = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    routeApi({
      'GET /api/bank-sync/status': { configured: true, applicationId: 'app-123' },
      'GET /api/bank-sync/connections': {
        connections: [{ ...CONNECTION, validUntil: soon }],
      },
      'GET /api/bank-sync/aspsps': { aspsps: [] },
    });

    renderSection();

    expect(await screen.findByText(/Reconnexion requise avant le/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reconnecter' })).toBeInTheDocument();
    // Tab-level banner mirrors the chip so the warning is visible without
    // scanning individual cards.
    expect(screen.getByTestId('bank-sync-expiry-banner')).toHaveTextContent(/CIC/);
    expect(screen.getByTestId('bank-sync-expiry-banner')).toHaveTextContent(/expire le/);
  });

  const scheduleRoutes = (hours: number[], patched: number[]) => ({
    'GET /api/bank-sync/status': {
      configured: true,
      applicationId: 'app-123',
      autoSync: {
        enabled: true,
        hour: hours[0],
        hours,
        lastSyncedAt: '2026-08-02T02:00:05.000Z',
        nextAt: '2026-08-04T02:00:00.000Z',
      },
    },
    'GET /api/bank-sync/connections': { connections: [] },
    'GET /api/bank-sync/aspsps': { aspsps: [] },
    'GET /api/settings': { settings: { bankSyncHours: hours } },
    'PATCH /api/settings': { settings: { bankSyncHours: patched } },
  });

  it('renders the auto-sync schedule and adds a second retrieval time', async () => {
    const user = userEvent.setup();
    routeApi(scheduleRoutes([2], [2, 14]));

    renderSection();

    const schedule = await screen.findByTestId('bank-sync-schedule');
    expect(schedule).toHaveTextContent('Dernière récupération');
    expect(schedule).toHaveTextContent('Prochaine récupération');
    expect(await within(schedule).findByText('02:00')).toBeInTheDocument();
    // The only time cannot be removed: the scheduler needs at least one.
    expect(screen.getByRole('button', { name: 'Retirer 02:00' })).toBeDisabled();

    const add = screen.getByRole('combobox', { name: 'Ajouter une heure' });
    await waitFor(() => expect(add).toBeEnabled());
    // Hours already in the list are not offered again.
    expect(within(add).queryByRole('option', { name: '02:00' })).toBeNull();
    await user.selectOptions(add, '14');
    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith('/api/settings', {
        method: 'PATCH',
        json: { bankSyncHours: [2, 14] },
      });
    });
  });

  it('removes a retrieval time', async () => {
    const user = userEvent.setup();
    routeApi(scheduleRoutes([2, 14], [14]));

    renderSection();

    const remove = await screen.findByRole('button', { name: 'Retirer 02:00' });
    await waitFor(() => expect(remove).toBeEnabled());
    await user.click(remove);
    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith('/api/settings', {
        method: 'PATCH',
        json: { bankSyncHours: [14] },
      });
    });
  });

  it('hides the add control once 4 times are set', async () => {
    routeApi(scheduleRoutes([2, 8, 14, 20], [2, 8, 14, 20]));

    renderSection();

    const schedule = await screen.findByTestId('bank-sync-schedule');
    // Wait for the saved hours (before that the defaults show, with 20:00
    // still offered in the add list).
    expect(await screen.findByRole('button', { name: 'Retirer 20:00' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Ajouter une heure' })).toBeNull();
    expect(schedule).toHaveTextContent('4 récupérations par jour au plus');
  });

  // Without this guard the section renders the credentials form on a failed
  // status fetch, telling an already-configured user that their credentials
  // are gone.
  it('shows a retry-able error when the status query fails', async () => {
    const { ApiError } = await vi.importActual<typeof import('../../api/client')>(
      '../../api/client',
    );
    apiMock.mockImplementation(async (path: string) => {
      if (path === '/api/bank-sync/status') {
        throw new ApiError('status boom', 500, { error: 'status boom' });
      }
      throw new Error(`no mock for ${path}`);
    });

    renderSection();

    expect(
      await screen.findByText(
        /Impossible de charger l'état de la synchronisation bancaire/i,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Réessayer/i })).toBeInTheDocument();
    // Credentials form must NOT render on error — that's the silent-error bug.
    expect(
      screen.queryByLabelText("Identifiant d'application"),
    ).not.toBeInTheDocument();
  });

  it('shows the disabled notice when the operator turned auto-sync off', async () => {
    routeApi({
      'GET /api/bank-sync/status': {
        configured: true,
        applicationId: 'app-123',
        autoSync: { enabled: false, hour: 2, lastSyncedAt: null, nextAt: null },
      },
      'GET /api/bank-sync/connections': { connections: [] },
      'GET /api/bank-sync/aspsps': { aspsps: [] },
      'GET /api/settings': { settings: {} },
    });

    renderSection();

    const schedule = await screen.findByTestId('bank-sync-schedule');
    expect(schedule).toHaveTextContent('BANK_SYNC_AUTO=0');
    expect(schedule).not.toHaveTextContent('Prochaine récupération');
  });
});

describe('soonestExpiring', () => {
  const today = '2026-08-03';
  const conn = (id: number, validUntil: string, status: 'active' | 'needs_reconnect' = 'active') =>
    ({ ...CONNECTION, id, validUntil, status });

  it('null when nothing is inside the warning window', () => {
    expect(soonestExpiring([conn(1, '2099-01-01')], today)).toBeNull();
  });

  it('picks the soonest of several expiring connections', () => {
    const picked = soonestExpiring([conn(1, '2026-08-14'), conn(2, '2026-08-08')], today);
    expect(picked?.id).toBe(2);
  });

  it('ignores connections already flagged needs_reconnect', () => {
    expect(soonestExpiring([conn(1, '2026-08-08', 'needs_reconnect')], today)).toBeNull();
  });
});
