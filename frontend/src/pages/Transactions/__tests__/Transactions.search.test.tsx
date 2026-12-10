import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { Transactions } from '../index';
import type { Account, Transaction } from '../../../api/types';
import { withTips } from '../../../test/renderWithProviders';
import { pinLocale } from '../../../test/i18n';

pinLocale('transactions', 'tips');

vi.mock('../../../api/client', async () => {
  const actual = await vi.importActual<typeof import('../../../api/client')>('../../../api/client');
  return { ...actual, api: vi.fn() };
});
import { api } from '../../../api/client';
const apiMock = vi.mocked(api);

// Count TransactionRow renders without replacing the real component: the
// memo wrapper stays as shipped, only its inner forwardRef render function
// is wrapped. A render the memo skips never reaches it.
const rowRenders = vi.hoisted(() => ({ count: 0 }));
vi.mock('../TransactionRow', async () => {
  const actual = await vi.importActual<typeof import('../TransactionRow')>('../TransactionRow');
  const inner = (actual.TransactionRow as unknown as {
    type: { render: (props: unknown, ref: unknown) => unknown };
  }).type;
  const original = inner.render;
  inner.render = (props, ref) => {
    rowRenders.count += 1;
    return original(props, ref);
  };
  return actual;
});

const acc: Account = {
  id: 1, name: 'Compte', type: 'checking', currency: 'EUR',
  openingBalance: '0.00', openingDate: '2025-01-01',
};
const tx = (id: number, label: string): Transaction => ({
  id, accountId: 1, date: `2026-06-1${id}`, amount: '-10.00',
  rawLabel: label, normalizedLabel: label.toLowerCase(), memo: null, notes: null, fitid: null,
  dedupKey: `k${id}`, categoryId: null, categorySource: 'auto',
  transferGroupId: null, sourceFileId: null, importedAt: '2026-06-15T00:00:00Z',
  splits: [],
});
const txs = [tx(1, 'Alpha'), tx(2, 'Bravo')];

type Query = Record<string, unknown>;

// Every /api/transactions query is recorded. Queries carrying a search or
// amount filter hang until the test resolves them, so the page sits in the
// "next page loading" state the assertions look at.
function mockApi({ hangFiltered }: { hangFiltered: boolean }) {
  const queries: Query[] = [];
  apiMock.mockImplementation((async (path: string, init?: { query?: Query }) => {
    if (path === '/api/accounts') return { accounts: [acc] };
    if (path === '/api/categories') return { categories: [] };
    if (path === '/api/transactions') {
      const q = init?.query ?? {};
      queries.push(q);
      if (hangFiltered && (q.search !== undefined || q.amount !== undefined)) {
        return new Promise(() => {});
      }
      return { transactions: txs, pagination: { total: txs.length, limit: 50, offset: 0 } };
    }
    return {};
  }) as never);
  return { queries };
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        {withTips(<Transactions />)}
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function searchBox(): HTMLElement {
  const label = screen.getByText('Recherche', { selector: 'label' });
  const control = label.parentElement?.querySelector('input');
  if (!control) throw new Error('search input not found');
  return control;
}

beforeEach(() => {
  apiMock.mockReset();
  rowRenders.count = 0;
});

describe('Transactions page — search', () => {
  it('debounces the search: one request after the pause, none per keystroke', async () => {
    const { queries } = mockApi({ hangFiltered: false });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Alpha');

    await user.type(searchBox(), 'carrefour');
    // The box shows every keystroke at once…
    expect(searchBox()).toHaveValue('carrefour');

    // …but the request only goes out once typing stops.
    await waitFor(() => expect(queries.some((q) => q.search === 'carrefour')).toBe(true));
    const searched = queries.filter((q) => q.search !== undefined).map((q) => q.search);
    expect(searched).toEqual(['carrefour']);
  });

  it('routes an amount-shaped search to the amount filter after the debounce', async () => {
    const { queries } = mockApi({ hangFiltered: false });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Alpha');

    await user.type(searchBox(), '42');

    await waitFor(() => expect(queries.some((q) => q.amount !== undefined)).toBe(true));
    expect(queries.every((q) => q.search === undefined)).toBe(true);
  });

  it('keeps the current rows on screen while the searched page loads', async () => {
    const { queries } = mockApi({ hangFiltered: true });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Alpha');

    await user.type(searchBox(), 'zzz');
    await waitFor(() => expect(queries.some((q) => q.search === 'zzz')).toBe(true));

    // The request is still pending: the previous rows stay instead of the
    // table blanking to its loading placeholder.
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText('Bravo')).toBeInTheDocument();
    expect(screen.queryByText('Chargement…')).not.toBeInTheDocument();
  });

  it('typing in the search box does not re-render the mounted rows', async () => {
    mockApi({ hangFiltered: true });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Alpha');
    await screen.findByText('Bravo');

    rowRenders.count = 0;
    await user.type(searchBox(), 'abc');

    // Each keystroke re-renders the page; the memoised rows must bail out
    // because every prop they get (handlers included) is reference-stable.
    // The rows must still be mounted, or a blanked table would pass vacuously.
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(rowRenders.count).toBe(0);
  });
});
