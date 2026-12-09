import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { Transactions } from '../index';
import type { Account, Transaction } from '../../../api/types';
import { withTips } from '../../../test/renderWithProviders';
import { pinLocale } from '../../../test/i18n';
import i18n from '../../../i18n';

pinLocale('transactions', 'tips');

vi.mock('../../../api/client', async () => {
  const actual = await vi.importActual<typeof import('../../../api/client')>('../../../api/client');
  return { ...actual, api: vi.fn() };
});
import { api } from '../../../api/client';
const apiMock = vi.mocked(api);

// While the next page/filter loads, the previous rows stay on screen
// (keepPreviousData). These tests pin down what those stale rows may and may
// not do: they belong to the previous filters, not the ones just chosen.

const account = (id: number, name: string): Account => ({
  id, name, type: 'checking', currency: 'EUR',
  openingBalance: '0.00', openingDate: '2025-01-01',
});
const accounts = [account(1, 'Compte A'), account(2, 'Compte B')];

const tx = (id: number, label: string, accountId = 1): Transaction => ({
  id, accountId, date: `2026-06-1${id}`, amount: '-10.00',
  rawLabel: label, normalizedLabel: label.toLowerCase(), memo: null, notes: null, fitid: null,
  dedupKey: `k${id}`, categoryId: null, categorySource: 'auto',
  transferGroupId: null, sourceFileId: null, importedAt: '2026-06-15T00:00:00Z',
  splits: [], runningBalance: `${id}00.00`,
});
const page = (rows: Transaction[]) => ({
  transactions: rows, pagination: { total: rows.length, limit: 50, offset: 0 },
});

type Query = Record<string, unknown>;
type Init = { query?: Query; method?: string; json?: unknown };

// Transaction queries matching `slow` stay pending until release() is called.
function mockApi(slow: (q: Query) => boolean, slowRows: Transaction[]) {
  const calls: { path: string; init?: Init }[] = [];
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  apiMock.mockImplementation((async (path: string, init?: Init) => {
    calls.push({ path, init });
    if (path === '/api/accounts') return { accounts };
    if (path === '/api/categories') return { categories: [] };
    if (path.endsWith('/balance-checkpoints')) {
      return init?.method === 'POST' ? { checkpoint: {} } : { checkpoints: [] };
    }
    if (path === '/api/transactions') {
      const q = init?.query ?? {};
      if (slow(q)) {
        await gate;
        return page(slowRows);
      }
      return page([tx(1, 'Alpha'), tx(2, 'Bravo')]);
    }
    return {};
  }) as never);
  return { calls, release: () => release() };
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/?accountId=1']}>
        {withTips(<Transactions />)}
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function filterControl(labelKey: string): HTMLElement {
  const label = screen.getByText(i18n.t(labelKey), { selector: 'label' });
  const control = label.parentElement?.querySelector('input, select');
  if (!control) throw new Error(`no control for ${labelKey}`);
  return control as HTMLElement;
}

const rowOf = (label: string) => screen.getByText(label).closest('tr')!;

beforeEach(() => { apiMock.mockReset(); });

describe('Transactions page — rows kept on screen while the next result loads', () => {
  it('refuses to select them, so no hidden row ends up in the bulk selection', async () => {
    const { calls, release } = mockApi((q) => q.search !== undefined, [tx(3, 'Charlie')]);
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Alpha');

    await user.type(filterControl('transactions:filters.labels.search'), 'zzz');
    await waitFor(() =>
      expect(calls.some((c) => c.init?.query?.search === 'zzz')).toBe(true));

    // Alpha is still displayed, but it belongs to the previous result.
    const [selectAll] = screen.getAllByRole('checkbox');
    expect(selectAll).toBeDisabled();
    const alphaBox = within(rowOf('Alpha')).getByRole('checkbox');
    await user.click(alphaBox);
    expect(alphaBox).not.toBeChecked();

    release();
    await screen.findByText('Charlie');
    expect(screen.queryByText('Alpha')).not.toBeInTheDocument();
    // Nothing is selected, visible or not: no bulk bar, no ticked box.
    for (const box of screen.getAllByRole('checkbox')) expect(box).not.toBeChecked();

    // Once the rows are current, selecting works again.
    const charlieBox = within(rowOf('Charlie')).getByRole('checkbox');
    await user.click(charlieBox);
    expect(charlieBox).toBeChecked();
  });

  it('pins a balance checkpoint to the account the rows came from, not the one just picked', async () => {
    const { calls, release } = mockApi((q) => q.accountId === 2, [tx(4, 'Delta', 2)]);
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Alpha');

    await user.selectOptions(filterControl('transactions:filters.labels.account'), '2');
    await waitFor(() =>
      expect(calls.some((c) => c.init?.query?.accountId === 2)).toBe(true));

    // Account A's rows and running balances are still displayed.
    const pin = within(rowOf('Alpha')).getByRole('button', { pressed: false });
    await user.click(pin);

    await waitFor(() => expect(calls.some((c) => c.init?.method === 'POST')).toBe(true));
    const posts = calls.filter((c) => c.init?.method === 'POST');
    expect(posts.map((c) => c.path)).toEqual(['/api/accounts/1/balance-checkpoints']);
    expect(posts[0].init?.json).toMatchObject({ checkpointDate: '2026-06-11', expectedAmount: '100.00' });

    // When account B's rows land, checkpoints are read for account B.
    release();
    await screen.findByText('Delta');
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/api/accounts/2/balance-checkpoints')).toBe(true));
  });
});
