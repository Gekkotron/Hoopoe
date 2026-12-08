import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { Transaction } from '../../../api/types';
import { useTransactionModalMutations } from '../useTransactionModalMutations';
import { useTransactionsMutations } from '../useTransactionsMutations';

vi.mock('../../../api/client', async () => {
  const actual = await vi.importActual<typeof import('../../../api/client')>('../../../api/client');
  return { ...actual, api: vi.fn() };
});
import { api, ApiError } from '../../../api/client';
const apiMock = vi.mocked(api);

// The keys this card is about: before the fix, transaction mutations left
// budgets, envelopes and (for some paths) reports showing stale totals.
const DERIVED = [['budget-report'], ['envelopes'], ['reports'], ['transactions'], ['accounts']];

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const spy = vi.spyOn(qc, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return { spy, wrapper };
}

function expectDerivedInvalidated(spy: ReturnType<typeof setup>['spy']) {
  for (const queryKey of DERIVED) expect(spy).toHaveBeenCalledWith({ queryKey });
}

const tx: Transaction = {
  id: 1, accountId: 1, date: '2026-06-15', amount: '-42.30',
  rawLabel: 'CB CARREFOUR', normalizedLabel: 'carrefour', memo: null, notes: null,
  fitid: null, dedupKey: 'dk-1', categoryId: null, categorySource: 'auto',
  transferGroupId: null, sourceFileId: null, importedAt: '2026-06-15T00:00:00Z',
  splits: [],
};

beforeEach(() => apiMock.mockReset());

describe('useTransactionModalMutations', () => {
  const split = { key: 'n1', categoryId: 10, amountMagnitude: '42.30', memo: '' };

  it('refreshes budgets, envelopes and reports after an edit', async () => {
    apiMock.mockResolvedValue({ transaction: tx });
    const { spy, wrapper } = setup();
    const { result } = renderHook(() => useTransactionModalMutations({
      transaction: tx, splitsDraft: [], parentCents: -4230, onClose: () => {},
    }), { wrapper });
    await act(async () => { await result.current.update.mutateAsync({ id: 1, patch: { categoryId: 10 } }); });
    expectDerivedInvalidated(spy);
  });

  it('still refreshes when the PATCH commits but the splits PUT fails', async () => {
    apiMock
      .mockResolvedValueOnce({ transaction: tx }) // PATCH committed server-side
      .mockRejectedValueOnce(new ApiError('splits went boom', 500, {})); // PUT /splits
    const { spy, wrapper } = setup();
    const { result } = renderHook(() => useTransactionModalMutations({
      transaction: tx, splitsDraft: [split], parentCents: -4230, onClose: () => {},
    }), { wrapper });
    act(() => { result.current.update.mutate({ id: 1, patch: { rawLabel: 'CARREFOUR' } }); });
    await waitFor(() => expect(result.current.error).toBe('splits went boom'));
    expectDerivedInvalidated(spy);
  });

  it('refreshes budgets and envelopes after a create', async () => {
    apiMock.mockResolvedValue({ transaction: { ...tx, id: 999 } });
    const { spy, wrapper } = setup();
    const { result } = renderHook(() => useTransactionModalMutations({
      transaction: null, splitsDraft: [], parentCents: -4230, onClose: () => {},
    }), { wrapper });
    await act(async () => {
      await result.current.create.mutateAsync({
        accountId: 1, date: '2026-06-15', amount: '-42.30', rawLabel: 'X',
        categoryId: null, notes: null, lockYears: null,
      });
    });
    expectDerivedInvalidated(spy);
  });
});

describe('useTransactionsMutations', () => {
  const cb = {
    setDeletingTx: vi.fn(), setDeleteError: vi.fn(), setConfirmBulkDelete: vi.fn(),
    setBulkDeleteError: vi.fn(), setSelectedIds: vi.fn(), setBulkSelectValue: vi.fn(),
    setBulkCategorizeError: vi.fn(), setBulkCategorizeNotice: vi.fn(),
    setCheckpointError: vi.fn(), setPendingCheckpointDate: vi.fn(),
  };

  it('an inline category edit refreshes reports, budgets and envelopes', async () => {
    apiMock.mockResolvedValue({ transaction: tx });
    const { spy, wrapper } = setup();
    const { result } = renderHook(() => useTransactionsMutations(cb), { wrapper });
    await act(async () => { await result.current.updateCategory.mutateAsync({ id: 1, categoryId: 10 }); });
    expectDerivedInvalidated(spy);
  });

  it('a failed inline category edit still refreshes, so the row shows the server value', async () => {
    apiMock.mockRejectedValueOnce(new ApiError('nope', 500, {}));
    const { spy, wrapper } = setup();
    const { result } = renderHook(() => useTransactionsMutations(cb), { wrapper });
    act(() => { result.current.updateCategory.mutate({ id: 1, categoryId: 10 }); });
    await waitFor(() => expect(result.current.updateCategory.isError).toBe(true));
    expectDerivedInvalidated(spy);
  });

  it('bulk categorize refreshes budgets and envelopes', async () => {
    apiMock.mockResolvedValue({ updated: 2, skipped: 0 });
    const { spy, wrapper } = setup();
    const { result } = renderHook(() => useTransactionsMutations(cb), { wrapper });
    await act(async () => { await result.current.bulkCategorize.mutateAsync({ ids: [1, 2], categoryId: 10 }); });
    expectDerivedInvalidated(spy);
  });

  it('a failed bulk delete still refreshes', async () => {
    apiMock.mockRejectedValueOnce(new ApiError('nope', 500, {}));
    const { spy, wrapper } = setup();
    const { result } = renderHook(() => useTransactionsMutations(cb), { wrapper });
    act(() => { result.current.bulkDelete.mutate([1, 2]); });
    await waitFor(() => expect(result.current.bulkDelete.isError).toBe(true));
    expectDerivedInvalidated(spy);
    expect(cb.setBulkDeleteError).toHaveBeenCalledWith('nope');
  });
});
