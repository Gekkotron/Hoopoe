import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { Dashboard } from '../Dashboard';
import { withTips } from '../../test/renderWithProviders';
import { pinLocale } from '../../test/i18n';

vi.mock('../../api/client', async () => {
  const actual = await vi.importActual<typeof import('../../api/client')>('../../api/client');
  return { ...actual, api: vi.fn() };
});
vi.mock('../../api/checkpoints', () => ({
  listCheckpoints: vi.fn(async () => ({ checkpoints: [] })),
}));
// The chart uses SVG size heuristics that don't render in jsdom; stub it out
// to a plain <div> to keep the test focused on the surrounding orchestration.
vi.mock('../../components/BalanceChart', () => ({
  BalanceChart: ({ currency, consolidated, projection, alignEndTo }: {
    currency: string;
    consolidated?: { display: string } | null;
    projection?: unknown[];
    alignEndTo?: number;
  }) => (
    <div data-testid="chart">
      chart:{currency}
      {consolidated ? `:consolidated:${consolidated.display}` : ''}
      {projection !== undefined || alignEndTo !== undefined ? ':hasProjection' : ''}
    </div>
  ),
}));
vi.mock('../../components/CategoryBreakdown', () => ({
  CategoryBreakdown: () => <div data-testid="breakdown">breakdown</div>,
}));

import { api } from '../../api/client';
import type { ApiInit } from '../../test/apiInit';
const apiMock = vi.mocked(api);

const acc = (id: number, name: string, overrides: Record<string, unknown> = {}) => ({
  id, name, type: 'checking', currency: 'EUR',
  openingBalance: '0', openingDate: '2025-01-01',
  currentBalance: '100', availableBalance: '100',
  transactionCount: 5, countedTransactionCount: 5,
  ...overrides,
});

function renderDashboard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        {withTips(<Dashboard />)}
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// Dashboard renders French strings by default (the app's current UI
// language). Preload the 'dashboard' namespace for both locales so
// `useTranslation` never suspends mid-render, then pin the active language
// to French so the existing French-literal assertions below keep matching
// real rendered text (per the i18n migration recipe's locale-preserving-
// helper fallback).
pinLocale('dashboard', 'charts', 'tips');

beforeEach(async () => {
  apiMock.mockReset();
  localStorage.clear();
});

describe('Dashboard', () => {
  it('renders the "Solde net" hero when nothing is blocked', async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path === '/api/settings') return {
        settings: {
          dashboardRange: '3m', dashboardChartScope: 'all',
          chartGapThresholdDays: 6, duplicateSimilarityThreshold: 0,
        },
      };
      if (path === '/api/accounts') return { accounts: [acc(1, 'Compte')] };
      if (path === '/api/reports/balance') return {
        perCurrency: [{ currency: 'EUR', total: '100.00', available: '100.00', invested: '0.00', account_count: 1 }],
      };
      if (path === '/api/reports/timeseries') return { points: [] };
      throw new Error(`unexpected: ${path}`);
    });
    renderDashboard();
    // Hero switches its content once the balance query resolves. Wait for
    // the async "somme" label to guarantee data has arrived.
    expect(await screen.findByText('somme')).toBeInTheDocument();
    expect(screen.getByText('Solde net')).toBeInTheDocument();
  });

  it('switches the hero label to "Disponible" + adds a "bloqués" tag when a lock is active', async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path === '/api/settings') return {
        settings: {
          dashboardRange: '3m', dashboardChartScope: 'all',
          chartGapThresholdDays: 6, duplicateSimilarityThreshold: 0,
        },
      };
      if (path === '/api/accounts') return { accounts: [acc(1, 'PEA', { lockYears: 5, availableBalance: '0' })] };
      if (path === '/api/reports/balance') return {
        perCurrency: [{ currency: 'EUR', total: '10000.00', available: '4000.00', invested: '0.00', account_count: 1 }],
      };
      if (path === '/api/reports/timeseries') return { points: [] };
      throw new Error(`unexpected: ${path}`);
    });
    renderDashboard();
    // Both the headline label and the mini-grid Disponible tile render the
    // same string once a lock is active, hence findAllByText.
    expect((await screen.findAllByText('Disponible')).length).toBeGreaterThan(0);
    // The breakdown grid shows a "Bloqué" tile when a lock is active.
    expect(screen.getByText('Bloqué')).toBeInTheDocument();
  });

  it('adds a "placés" tag and switches to "Disponible" when an investment account holds value', async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path === '/api/settings') return {
        settings: {
          dashboardRange: '3m', dashboardChartScope: 'all',
          chartGapThresholdDays: 6, duplicateSimilarityThreshold: 0,
        },
      };
      if (path === '/api/accounts') return { accounts: [acc(1, 'Binance', { type: 'investment' })] };
      if (path === '/api/reports/balance') return {
        perCurrency: [{ currency: 'EUR', total: '10000.00', available: '10000.00', invested: '6000.00', account_count: 1 }],
      };
      if (path === '/api/reports/timeseries') return { points: [] };
      throw new Error(`unexpected: ${path}`);
    });
    renderDashboard();
    // Hero label swaps to "Disponible" even without any lock, because
    // invested > 0. Headline + grid tile both render the same string.
    expect((await screen.findAllByText('Disponible')).length).toBeGreaterThan(0);
    expect(screen.getByText('Placé')).toBeInTheDocument();
  });

  it('reads dashboardChartScope from /api/settings on mount', async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path === '/api/settings') return {
        settings: {
          dashboardRange: '3m', dashboardChartScope: 2,
          chartGapThresholdDays: 6, duplicateSimilarityThreshold: 0,
        },
      };
      if (path === '/api/accounts') return { accounts: [acc(1, 'A'), acc(2, 'B')] };
      if (path === '/api/reports/balance') return {
        perCurrency: [{ currency: 'EUR', total: '100.00', available: '100.00', invested: '0.00', account_count: 2 }],
      };
      if (path === '/api/reports/timeseries') return { points: [] };
      throw new Error(`unexpected: ${path}`);
    });
    renderDashboard();
    // The account selector is mirrored in every chart-card header (graph,
    // donut, Sankey). All three share `chartScope`, so any one of them
    // reflects the hydrated value — assert on the first.
    const selects = await screen.findAllByLabelText(/compte affiché/i);
    await waitFor(() => expect((selects[0] as HTMLSelectElement).value).toBe('2'));
  });

  it('local changes to the chart selector do NOT PATCH /api/settings', async () => {
    const patchCalls: unknown[] = [];
    apiMock.mockImplementation(async (path: string, init?: ApiInit) => {
      if (init?.method === 'PATCH') { patchCalls.push({ path, init }); return { settings: {} }; }
      if (path === '/api/settings') return {
        settings: {
          dashboardRange: '3m', dashboardChartScope: 'all',
          chartGapThresholdDays: 6, duplicateSimilarityThreshold: 0,
        },
      };
      if (path === '/api/accounts') return { accounts: [acc(1, 'A'), acc(2, 'B')] };
      if (path === '/api/reports/balance') return {
        perCurrency: [{ currency: 'EUR', total: '100.00', available: '100.00', invested: '0.00', account_count: 2 }],
      };
      if (path === '/api/reports/timeseries') return { points: [] };
      throw new Error(`unexpected: ${path}`);
    });
    const u = userEvent.setup();
    renderDashboard();
    // Change the scope via the graph card's selector (index 0). All three
    // header selects share the same page-wide state.
    const selects = await screen.findAllByLabelText(/compte affiché/i);
    await u.selectOptions(selects[0]!, '2');
    // Give any accidental PATCH time to fire.
    await new Promise((r) => setTimeout(r, 50));
    expect(patchCalls).toHaveLength(0);
  });

  it('collapses the per-currency card list into one consolidated total when a display currency is set', async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path === '/api/settings') return {
        settings: {
          dashboardRange: '3m', dashboardChartScope: 'all',
          chartGapThresholdDays: 6, duplicateSimilarityThreshold: 0,
        },
      };
      if (path === '/api/accounts') return { accounts: [acc(1, 'Compte'), acc(2, 'USD', { currency: 'USD' })] };
      if (path === '/api/reports/balance') return {
        perCurrency: [
          { currency: 'EUR', total: '100.00', available: '100.00', invested: '0.00', account_count: 1 },
          { currency: 'USD', total: '90.00', available: '90.00', invested: '0.00', account_count: 1 },
        ],
        consolidated: {
          display: 'EUR', total: '190.00', available: '190.00', invested: '0.00', unmapped: [],
        },
      };
      if (path === '/api/reports/timeseries') return { points: [] };
      throw new Error(`unexpected: ${path}`);
    });
    renderDashboard();
    expect(await screen.findByText(/190,00/)).toBeInTheDocument();
    // Only the consolidated card renders — the secondary per-currency card
    // for USD is collapsed away, not shown separately (no unmapped rows).
    expect(screen.queryByText('USD')).not.toBeInTheDocument();
  });

  it('renders a warning strip with a small fallback card for unmapped currencies', async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path === '/api/settings') return {
        settings: {
          dashboardRange: '3m', dashboardChartScope: 'all',
          chartGapThresholdDays: 6, duplicateSimilarityThreshold: 0,
        },
      };
      if (path === '/api/accounts') return { accounts: [acc(1, 'Compte'), acc(2, 'GBP', { currency: 'GBP' })] };
      if (path === '/api/reports/balance') return {
        perCurrency: [
          { currency: 'EUR', total: '100.00', available: '100.00', invested: '0.00', account_count: 1 },
          { currency: 'GBP', total: '50.00', available: '50.00', invested: '0.00', account_count: 1 },
        ],
        consolidated: {
          display: 'EUR', total: '100.00', available: '100.00', invested: '0.00',
          unmapped: [{ currency: 'GBP', total: '50.00', available: '50.00', invested: '0.00', account_count: 1 }],
        },
      };
      if (path === '/api/reports/timeseries') return { points: [] };
      throw new Error(`unexpected: ${path}`);
    });
    renderDashboard();
    expect(await screen.findByText('Devises non converties — ajoutez un taux pour les inclure dans le total :')).toBeInTheDocument();
    // The raw GBP amount still surfaces — once in the consolidated card's
    // warning-strip label, once in the small fallback card below it.
    expect(screen.getAllByText('GBP').length).toBeGreaterThan(0);
    expect(screen.getByText(/50,00/)).toBeInTheDocument();
  });

  it('passes the timeseries consolidated block through to BalanceChart when scoped to all accounts across multiple currencies', async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path === '/api/settings') return {
        settings: {
          dashboardRange: '3m', dashboardChartScope: 'all',
          chartGapThresholdDays: 6, duplicateSimilarityThreshold: 0, displayCurrency: 'EUR',
        },
      };
      if (path === '/api/accounts') return { accounts: [acc(1, 'Compte'), acc(2, 'USD Compte', { currency: 'USD' })] };
      if (path === '/api/reports/balance') return {
        perCurrency: [
          { currency: 'EUR', total: '100.00', available: '100.00', invested: '0.00', account_count: 1 },
          { currency: 'USD', total: '50.00',  available: '50.00',  invested: '0.00', account_count: 1 },
        ],
      };
      if (path === '/api/reports/timeseries') return {
        points: [],
        consolidated: { display: 'EUR', points: [] },
      };
      throw new Error(`unexpected: ${path}`);
    });
    renderDashboard();
    expect(await screen.findByText(/consolidated:EUR/)).toBeInTheDocument();
  });

  it('suppresses the timeseries consolidated block on the chart when only one currency is in the pot', async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path === '/api/settings') return {
        settings: {
          dashboardRange: '3m', dashboardChartScope: 'all',
          chartGapThresholdDays: 6, duplicateSimilarityThreshold: 0, displayCurrency: 'EUR',
        },
      };
      if (path === '/api/accounts') return { accounts: [acc(1, 'Compte')] };
      if (path === '/api/reports/balance') return {
        perCurrency: [{ currency: 'EUR', total: '100.00', available: '100.00', invested: '0.00', account_count: 1 }],
      };
      if (path === '/api/reports/timeseries') return {
        points: [],
        consolidated: { display: 'EUR', points: [] },
      };
      throw new Error(`unexpected: ${path}`);
    });
    renderDashboard();
    // Ensure the chart section has mounted before asserting on its content.
    await screen.findAllByLabelText(/compte affiché/i);
    expect(screen.queryByText(/consolidated:/)).not.toBeInTheDocument();
  });

  it('does not pass consolidated to BalanceChart when scoped to a single account', async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path === '/api/settings') return {
        settings: {
          dashboardRange: '3m', dashboardChartScope: 1,
          chartGapThresholdDays: 6, duplicateSimilarityThreshold: 0, displayCurrency: 'EUR',
        },
      };
      if (path === '/api/accounts') return { accounts: [acc(1, 'Compte')] };
      if (path === '/api/reports/balance') return {
        perCurrency: [{ currency: 'EUR', total: '100.00', available: '100.00', invested: '0.00', account_count: 1 }],
      };
      if (path === '/api/reports/timeseries') return {
        points: [],
        consolidated: { display: 'EUR', points: [] },
      };
      throw new Error(`unexpected: ${path}`);
    });
    renderDashboard();
    // Wait for the settings-seeded scope (1) to hydrate before asserting —
    // the first render still holds the DEFAULTS scope ('all') while
    // /api/settings is in flight.
    const selects = await screen.findAllByLabelText(/compte affiché/i);
    await waitFor(() => expect((selects[0] as HTMLSelectElement).value).toBe('1'));
    expect(screen.queryByText(/consolidated:/)).not.toBeInTheDocument();
  });

  it('suppresses the forecast overlay when the chart is showing the consolidated series', async () => {
    // Regression test (review round 1, Finding 1): the forecast overlay's
    // anchor/points are raw single-currency numbers (useForecastProjection),
    // while the consolidated series is FX-converted — mixing the two via
    // BalanceChart's alignEndTo silently shifted the whole historical curve.
    // With showForecast on AND a real month of category history (so the
    // overlay would otherwise be defined), the chart must still receive no
    // projection/alignEndTo while consolidated is active.
    apiMock.mockImplementation(async (path: string) => {
      if (path === '/api/settings') return {
        settings: {
          dashboardRange: '3m', dashboardChartScope: 'all',
          chartGapThresholdDays: 6, duplicateSimilarityThreshold: 0,
          displayCurrency: 'EUR', showForecast: true,
        },
      };
      if (path === '/api/accounts') return { accounts: [acc(1, 'Compte')] };
      if (path === '/api/reports/balance') return {
        perCurrency: [
          { currency: 'EUR', total: '100.00', available: '100.00', invested: '0.00', account_count: 1 },
          { currency: 'USD', total: '100.00', available: '100.00', invested: '0.00', account_count: 1 },
        ],
      };
      if (path === '/api/reports/timeseries') return {
        points: [],
        consolidated: { display: 'EUR', points: [{ bucket: '2026-01-01', total: '190.00', unmapped: [] }] },
      };
      if (path === '/api/reports/categories') return {
        rows: [
          { category_id: 1, category_name: 'Salaire', category_kind: 'income', category_is_internal_transfer: false, month: '2026-05', total: '2000.00', transaction_count: 1 },
          { category_id: 2, category_name: 'Courses', category_kind: 'expense', category_is_internal_transfer: false, month: '2026-05', total: '-500.00', transaction_count: 3 },
        ],
      };
      throw new Error(`unexpected: ${path}`);
    });
    renderDashboard();
    const chart = await screen.findByTestId('chart');
    expect(chart.textContent).toContain('consolidated:EUR');
    expect(chart.textContent).not.toContain('hasProjection');
  });
});
