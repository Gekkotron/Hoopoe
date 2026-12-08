import { describe, it, expect, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import {
  invalidateTransactionDerived,
  TRANSACTION_DERIVED_KEYS,
} from '../invalidateTransactionDerived';

describe('invalidateTransactionDerived', () => {
  it('covers every query family that reads transactions', () => {
    expect([...TRANSACTION_DERIVED_KEYS].sort()).toEqual([
      'accounts',
      'budget-report',
      'envelopes',
      'recurring',
      'reports',
      'transaction-duplicates',
      'transactions',
      'tri-groups',
    ]);
  });

  it('invalidates each key by prefix', async () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries');
    await invalidateTransactionDerived(qc);
    for (const key of TRANSACTION_DERIVED_KEYS) {
      expect(spy).toHaveBeenCalledWith({ queryKey: [key] });
    }
    expect(spy).toHaveBeenCalledTimes(TRANSACTION_DERIVED_KEYS.length);
  });

  it('also invalidates the extra keys a caller passes', async () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries');
    await invalidateTransactionDerived(qc, ['imports', 'rules']);
    expect(spy).toHaveBeenCalledWith({ queryKey: ['imports'] });
    expect(spy).toHaveBeenCalledWith({ queryKey: ['rules'] });
    expect(spy).toHaveBeenCalledTimes(TRANSACTION_DERIVED_KEYS.length + 2);
  });

  it('marks a nested budget-report / envelopes query stale', async () => {
    const qc = new QueryClient();
    qc.setQueryData(['budget-report', 'month', '2026-12', 2026, null, 'EUR'], { rows: [] });
    qc.setQueryData(['envelopes', 'report', '2026-12'], { rows: [] });
    await invalidateTransactionDerived(qc);
    expect(qc.getQueryState(['budget-report', 'month', '2026-12', 2026, null, 'EUR'])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(['envelopes', 'report', '2026-12'])?.isInvalidated).toBe(true);
  });
});
