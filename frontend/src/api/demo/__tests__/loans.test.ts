import { describe, it, expect, beforeEach } from 'vitest';
import { api, registerSeedProvider } from '../index';
import { __resetForTest } from '../store';
import { buildSeedState } from '../seed';
import { buildSchedule } from '../../../../../backend/src/domain/loans/engine/index';
import type { Loan, LoanDetail, LoanInput, LoanListItem, LoanSimulation } from '../../loans';
import { ApiError } from '../../apiError';

beforeEach(() => {
  __resetForTest();
  registerSeedProvider(buildSeedState);
});

const list = async () => (await api<{ loans: LoanListItem[] }>('/api/loans')).loans;

const input = (over: Partial<LoanInput> = {}): LoanInput => ({
  name: 'Vélo', kind: 'consumer', isSimulation: false, sourceLoanId: null, currency: 'EUR',
  principal: '1200', startDate: '2026-08-05', annualRate: '0', insuranceRate: '0',
  insuranceBasis: 'initial', fees: '0', periods: [],
  finalPeriod: { solve: 'payment', endDate: '2027-07' }, earlyRepayments: [],
  ...over,
});

describe('demo /api/loans', () => {
  it('seeds two loans and one simulation, with engine summaries', async () => {
    const loans = await list();
    expect(loans.filter((l) => !l.isSimulation)).toHaveLength(2);
    const sim = loans.find((l) => l.isSimulation)!;
    expect(sim.sourceLoanId).toBe(loans.find((l) => l.kind === 'mortgage')!.id);
    for (const l of loans) {
      const direct = buildSchedule(l, '2026-07-18');
      expect(direct.ok).toBe(true);
      expect(l.summary).toEqual(direct.ok ? direct.summary : null);
    }
  });

  it('creates, reads, updates and deletes', async () => {
    const created = await api<{ loan: Loan }>('/api/loans', { method: 'POST', json: input() });
    expect(created.loan.id).toBeGreaterThan(0);
    const detail = await api<LoanDetail>(`/api/loans/${created.loan.id}`);
    expect(detail.schedule).toHaveLength(12);
    expect(detail.summary!.solvedPayment).toBe('100.00');
    const updated = await api<{ loan: Loan }>(`/api/loans/${created.loan.id}`, {
      method: 'PUT', json: input({ finalPeriod: { solve: 'end_date', amount: '300' } }),
    });
    expect(updated.loan.finalPeriod).toEqual({ solve: 'end_date', amount: '300' });
    await api(`/api/loans/${created.loan.id}`, { method: 'DELETE' });
    expect((await list()).some((l) => l.id === created.loan.id)).toBe(false);
  });

  it('rejects a duplicate name (409) and engine errors (422 with issues)', async () => {
    await api('/api/loans', { method: 'POST', json: input() });
    await expect(api('/api/loans', { method: 'POST', json: input() })).rejects.toMatchObject({ status: 409 });
    const err = await api('/api/loans', {
      method: 'POST', json: input({ name: 'Bad', finalPeriod: { solve: 'end_date', amount: '0.01' }, annualRate: '20' }),
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(422);
    expect((err as ApiError).data).toMatchObject({ errors: [{ code: 'payment_too_low' }] });
  });

  it('simulates without saving', async () => {
    const before = (await list()).length;
    const sim = await api<LoanSimulation>('/api/loans/simulate', { method: 'POST', json: input() });
    expect(sim.summary.solvedPayment).toBe('100.00');
    expect((await list()).length).toBe(before);
  });

  it('deleting a source loan keeps its simulations, unlinked', async () => {
    const loans = await list();
    const mortgage = loans.find((l) => l.kind === 'mortgage')!;
    await api(`/api/loans/${mortgage.id}`, { method: 'DELETE' });
    const sim = (await list()).find((l) => l.isSimulation)!;
    expect(sim.sourceLoanId).toBeNull();
  });

  it('converts a simulation into a real loan, clearing its source link', async () => {
    const sim = (await list()).find((l) => l.isSimulation)!;
    const res = await api<{ loan: Loan }>(`/api/loans/${sim.id}/convert`, { method: 'POST' });
    expect(res.loan).toMatchObject({ id: sim.id, isSimulation: false, sourceLoanId: null });
    const after = await list();
    expect(after.filter((l) => l.isSimulation)).toHaveLength(0);
    expect(after.find((l) => l.id === sim.id)!.isSimulation).toBe(false);
  });

  it('400 when converting a loan that is already real', async () => {
    const loans = await list();
    const real = loans.find((l) => !l.isSimulation)!;
    const err = await api(`/api/loans/${real.id}/convert`, { method: 'POST' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(400);
    expect((err as ApiError).data).toEqual({ error: 'loan is not a simulation' });
  });

  it('404 when converting an unknown id', async () => {
    const err = await api(`/api/loans/999999/convert`, { method: 'POST' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(404);
  });
});

describe('demo /api/loans/:id/transactions', () => {
  const debit = (id: number, date: string, amount: string, rawLabel: string) => ({
    id, accountId: 1, date, amount, rawLabel, normalizedLabel: rawLabel.toLowerCase(), memo: null, notes: null,
    fitid: null, dedupKey: `d${id}`, categoryId: null, categorySource: 'auto', transferGroupId: null,
    sourceFileId: null, importedAt: '2026-01-01T00:00:00.000Z', splits: [],
  });

  async function setup() {
    const { setState } = await import('../store');
    setState((s) => {
      s.transactions.push(
        debit(9001, '2026-08-06', '-100.00', 'PRLV VELO 1'),
        debit(9002, '2026-09-04', '-100.00', 'PRLV VELO 2'),
        debit(9003, '2026-09-10', '-99.00', 'AUTRE'),
      );
    });
    return (await api<{ loan: Loan }>('/api/loans', { method: 'POST', json: input() })).loan.id;
  }

  it('suggests, associates, links by hand and unlinks like the server', async () => {
    const id = await setup();
    expect(await api(`/api/loans/${id}/transactions`)).toEqual({ match: null, links: [] });
    const { suggestions } = await api<{ suggestions: Array<{ instalmentDate: string; transaction: { id: number } }> }>(
      `/api/loans/${id}/transactions/suggest`, { method: 'POST', json: { accountId: 1, keyword: 'velo' } },
    );
    expect(suggestions.map((s) => [s.instalmentDate, s.transaction.id])).toEqual([['2026-08-05', 9001], ['2026-09-05', 9002]]);

    const after = await api<{ match: unknown; links: unknown[] }>(`/api/loans/${id}/transactions/associate`, {
      method: 'POST',
      json: { accountId: 1, keyword: 'velo', links: [{ instalmentDate: '2026-08-05', transactionId: 9001 }] },
    });
    expect(after.match).toEqual({ accountId: 1, keyword: 'velo' });
    expect(after.links).toEqual([{
      instalmentDate: '2026-08-05', source: 'auto',
      transaction: { id: 9001, accountId: 1, date: '2026-08-06', amount: '-100.00', label: 'PRLV VELO 1' },
    }]);

    const { candidates } = await api<{ candidates: Array<{ id: number }> }>(
      `/api/loans/${id}/transactions/candidates`, { query: { instalmentDate: '2026-09-05' } },
    );
    expect(candidates.map((c) => c.id)).toEqual([9002, 9003]);
    const { link } = await api<{ link: { source: string } }>(`/api/loans/${id}/transactions`, {
      method: 'POST', json: { instalmentDate: '2026-09-05', transactionId: 9003 },
    });
    expect(link.source).toBe('manual');
    await expect(api(`/api/loans/${id}/transactions`, {
      method: 'POST', json: { instalmentDate: '2026-09-05', transactionId: 9002 },
    })).rejects.toMatchObject({ status: 409 });

    await api(`/api/loans/${id}/transactions/9003`, { method: 'DELETE' });
    expect((await api<{ links: unknown[] }>(`/api/loans/${id}/transactions`)).links).toHaveLength(1);
  });

  it('deleting the loan drops its links', async () => {
    const id = await setup();
    await api(`/api/loans/${id}/transactions`, { method: 'POST', json: { instalmentDate: '2026-08-05', transactionId: 9001 } });
    await api(`/api/loans/${id}`, { method: 'DELETE' });
    const { getState } = await import('../store');
    expect(getState().loanLinks ?? []).toEqual([]);
  });

  it('editing the terms drops the links whose instalment left the schedule', async () => {
    const id = await setup();
    const links = async () =>
      (await api<{ links: Array<{ instalmentDate: string }> }>(`/api/loans/${id}/transactions`)).links.map((l) => l.instalmentDate);
    await api(`/api/loans/${id}/transactions`, { method: 'POST', json: { instalmentDate: '2026-08-05', transactionId: 9001 } });
    await api(`/api/loans/${id}/transactions`, { method: 'POST', json: { instalmentDate: '2026-09-05', transactionId: 9002 } });

    // Same dates, other amounts: the links stay.
    await api(`/api/loans/${id}`, { method: 'PUT', json: input({ principal: '1800' }) });
    expect(await links()).toEqual(['2026-08-05', '2026-09-05']);

    // New start day: every instalment moves, the debits are free again.
    await api(`/api/loans/${id}`, { method: 'PUT', json: input({ startDate: '2026-08-10' }) });
    expect(await links()).toEqual([]);
    const { candidates } = await api<{ candidates: Array<{ id: number }> }>(
      `/api/loans/${id}/transactions/candidates`, { query: { instalmentDate: '2026-08-10' } },
    );
    expect(candidates.map((c) => c.id)).toContain(9001);
  });

  it('turning a loan into a simulation drops all its links', async () => {
    const id = await setup();
    await api(`/api/loans/${id}/transactions`, { method: 'POST', json: { instalmentDate: '2026-08-05', transactionId: 9001 } });
    await api(`/api/loans/${id}`, { method: 'PUT', json: input({ isSimulation: true }) });
    const { getState } = await import('../store');
    expect((getState().loanLinks ?? []).filter((k) => k.loanId === id)).toEqual([]);
  });
});

describe('demo /api/loans/:id/transactions — errors', () => {
  const post = (url: string, json: unknown) => api(url, { method: 'POST', json });

  it('answers 400/404 like the server', async () => {
    const id = (await api<{ loan: Loan }>('/api/loans', { method: 'POST', json: input() })).loan.id;
    const sim = (await api<{ loan: Loan }>('/api/loans', { method: 'POST', json: input({ name: 'Sim', isSimulation: true }) })).loan.id;
    const base = `/api/loans/${id}/transactions`;
    await expect(post(`/api/loans/${sim}/transactions/suggest`, { accountId: 1, keyword: 'x' })).rejects.toMatchObject({ status: 400 });
    await expect(post(`${base}/suggest`, { accountId: 1, keyword: ' ' })).rejects.toMatchObject({ status: 400 });
    await expect(post(`${base}/suggest`, { accountId: 999, keyword: 'x' })).rejects.toMatchObject({ status: 404 });
    await expect(post(`${base}/associate`, { accountId: 1, keyword: 'x' })).rejects.toMatchObject({ status: 400 });
    await expect(api(`${base}/candidates`, { query: { instalmentDate: '2026-08-06' } })).rejects.toMatchObject({ status: 400 });
    await expect(post(base, { instalmentDate: '2026-08-05' })).rejects.toMatchObject({ status: 400 });
    await expect(post(base, { instalmentDate: '2026-08-06', transactionId: 1 })).rejects.toMatchObject({ status: 400 });
    await expect(post(base, { instalmentDate: '2026-08-05', transactionId: 123456 })).rejects.toMatchObject({ status: 404 });
    await expect(api(`${base}/123456`, { method: 'DELETE' })).rejects.toMatchObject({ status: 404 });
    await expect(api('/api/loans/9999/transactions')).rejects.toMatchObject({ status: 404 });
  });

  it('associate skips pairs off the schedule or on unknown transactions, and replaces the rule', async () => {
    const id = (await api<{ loan: Loan }>('/api/loans', { method: 'POST', json: input() })).loan.id;
    await post(`/api/loans/${id}/transactions/associate`, { accountId: 1, keyword: 'a', links: [] });
    const res = await post(`/api/loans/${id}/transactions/associate`, {
      accountId: 1, keyword: 'b',
      links: [{ instalmentDate: '2026-08-06', transactionId: 1 }, { instalmentDate: '2026-08-05', transactionId: 123456 }],
    });
    expect(res).toEqual({ match: { accountId: 1, keyword: 'b' }, links: [] });
  });
});
