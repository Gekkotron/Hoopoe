import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { Transactions } from '../index';
import type { Account, Transaction } from '../../../api/types';
import { ApiError } from '../../../api/client';
import { withTips } from '../../../test/renderWithProviders';
import { pinLocale } from '../../../test/i18n';

pinLocale('transactions', 'tips');

vi.mock('../../../api/client', async () => {
  const actual = await vi.importActual<typeof import('../../../api/client')>('../../../api/client');
  return { ...actual, api: vi.fn() };
});
import { api } from '../../../api/client';
const apiMock = vi.mocked(api);

const acc: Account = {
  id: 1, name: 'Compte', type: 'checking', currency: 'EUR',
  openingBalance: '0.00', openingDate: '2025-01-01',
};
const tx: Transaction = {
  id: 1, accountId: 1, date: '2026-06-15', amount: '-10.00',
  rawLabel: 'Boulangerie', normalizedLabel: 'boulangerie', memo: null, notes: null, fitid: null,
  dedupKey: 'x', categoryId: null, categorySource: 'auto',
  transferGroupId: null, sourceFileId: null, importedAt: '2026-06-15T00:00:00Z',
  splits: [],
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{withTips(<Transactions />)}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => { apiMock.mockReset(); });

describe('Transactions page — load errors', () => {
  it('shows an error with retry when /api/accounts fails, then loads the list on retry', async () => {
    let accountsFail = true;
    apiMock.mockImplementation((async (path: string) => {
      if (path === '/api/accounts') {
        if (accountsFail) throw new ApiError('accounts down', 500, null);
        return { accounts: [acc] };
      }
      if (path === '/api/categories') return { categories: [] };
      if (path === '/api/transactions') {
        return { transactions: [tx], pagination: { total: 1, limit: 50, offset: 0 } };
      }
      return {};
    }) as never);

    const user = userEvent.setup();
    renderPage();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Impossible de charger vos comptes');
    expect(alert).toHaveTextContent('accounts down');

    accountsFail = false;
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));

    expect(await screen.findByText('Boulangerie')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
