import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  associateLoanLinks,
  getLoanLinks,
  linkLoanTransaction,
  loanLinkCandidates,
  suggestLoanLinks,
  unlinkLoanTransaction,
} from '../loans';

const originalFetch = globalThis.fetch;

interface Call { url: string; method: string; body: unknown }

function mockFetch(response: unknown) {
  const calls: Call[] = [];
  globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: typeof input === 'string' ? input : input.toString(),
      method: (init?.method ?? 'GET').toUpperCase(),
      body: init?.body ? JSON.parse(init.body as string) : null,
    });
    return Promise.resolve(new Response(JSON.stringify(response), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    }));
  }) as unknown as typeof globalThis.fetch;
  return calls;
}

afterEach(() => { globalThis.fetch = originalFetch; });

describe('loan links API', () => {
  it('hits each /api/loans/:id/transactions endpoint with the right verb and body', async () => {
    const calls = mockFetch({});
    await getLoanLinks(4);
    await suggestLoanLinks(4, { accountId: 1, keyword: 'pret' });
    await associateLoanLinks(4, { accountId: 1, keyword: 'pret', links: [{ instalmentDate: '2026-01-05', transactionId: 9 }] });
    await loanLinkCandidates(4, '2026-01-05');
    await linkLoanTransaction(4, '2026-01-05', 9);
    await unlinkLoanTransaction(4, 9);
    expect(calls.map((c) => [c.method, c.url, c.body])).toEqual([
      ['GET', '/api/loans/4/transactions', null],
      ['POST', '/api/loans/4/transactions/suggest', { accountId: 1, keyword: 'pret' }],
      ['POST', '/api/loans/4/transactions/associate', {
        accountId: 1, keyword: 'pret', links: [{ instalmentDate: '2026-01-05', transactionId: 9 }],
      }],
      ['GET', '/api/loans/4/transactions/candidates?instalmentDate=2026-01-05', null],
      ['POST', '/api/loans/4/transactions', { instalmentDate: '2026-01-05', transactionId: 9 }],
      ['DELETE', '/api/loans/4/transactions/9', null],
    ]);
  });
});
