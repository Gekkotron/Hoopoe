import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PreOpeningHistoryNotice } from '../PreOpeningHistoryNotice';
import type { Account } from '../../api/types';
import { pinLocale } from '../../test/i18n';

vi.mock('../../api/client', async () => {
  const actual = await vi.importActual<typeof import('../../api/client')>('../../api/client');
  return { ...actual, api: vi.fn() };
});
import { api } from '../../api/client';
const apiMock = vi.mocked(api);

pinLocale('accounts');

const preview = {
  previousOpeningDate: '2023-07-03', previousOpeningBalance: '7202.77',
  openingDate: '2020-01-02', openingBalance: '5000.00', transactionCount: 498,
};

function acct(over: Partial<Account>): Account {
  return {
    id: 73, name: 'Compte courant', type: 'checking', currency: 'EUR',
    openingBalance: '7202.77', openingDate: '2023-07-03',
    transactionCount: 770, countedTransactionCount: 272, lockYears: null, closedAt: null,
    ...over,
  };
}

function renderNotice(accounts: Account[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  render(
    <QueryClientProvider client={client}>
      <PreOpeningHistoryNotice accounts={accounts} />
    </QueryClientProvider>,
  );
  return invalidate;
}

describe('PreOpeningHistoryNotice', () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockResolvedValue({ preview } as never);
  });

  it('renders nothing when every transaction is counted', () => {
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <PreOpeningHistoryNotice accounts={[acct({ transactionCount: 5, countedTransactionCount: 5 })]} />
      </QueryClientProvider>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('ignores closed accounts', () => {
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <PreOpeningHistoryNotice accounts={[acct({ closedAt: '2024-01-01' })]} />
      </QueryClientProvider>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('previews, then applies on confirm and refreshes balances', async () => {
    const invalidate = renderNotice([acct({})]);
    expect(screen.getByText(/498 opérations de « Compte courant »/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Intégrer cet historique' }));
    await screen.findByRole('dialog');
    expect(apiMock).toHaveBeenCalledWith('/api/accounts/73/extend-history', { method: 'POST', json: { dryRun: true } });
    expect(screen.getByRole('dialog')).toHaveTextContent('03/07/2023');
    expect(screen.getByRole('dialog')).toHaveTextContent('02/01/2020');

    fireEvent.click(screen.getByRole('button', { name: 'Intégrer l’historique' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(apiMock).toHaveBeenLastCalledWith('/api/accounts/73/extend-history', { method: 'POST', json: {} });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['accounts'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['reports'] });
  });

  it('offers no action on a locked account', () => {
    renderNotice([acct({ lockYears: 5 })]);
    expect(screen.queryByRole('button', { name: 'Intégrer cet historique' })).toBeNull();
    expect(screen.getByText(/Compte bloqué/)).toBeInTheDocument();
  });

  it('shows the error when the preview fails', async () => {
    apiMock.mockRejectedValueOnce(new Error('boom'));
    renderNotice([acct({})]);
    fireEvent.click(screen.getByRole('button', { name: 'Intégrer cet historique' }));
    expect(await screen.findByText(/boom/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
