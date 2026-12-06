import { describe, expect, it, vi } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { runScheduledSyncForUsers } from '../bank-sync-core.js';
import { createEnableBankingClient } from '../../../services/enable-banking/client.js';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

// Real fetch semantics for a bank that never answers: the promise only
// settles when the caller's abort signal fires.
const hangingFetch = ((_url: unknown, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
  })) as typeof fetch;

describe('runScheduledSyncForUsers', () => {
  it('isolates a hanging and a throwing user so the others still sync', async () => {
    const hangingClient = createEnableBankingClient({
      applicationId: 'app',
      privateKey: privateKeyPem,
      fetchImpl: hangingFetch,
      timeoutMs: 20,
    });
    const synced: number[] = [];
    const log = { error: vi.fn() };

    const imported = await runScheduledSyncForUsers(
      [1, 2, 3, 4],
      async (userId) => {
        if (userId === 1) {
          await hangingClient.getAllTransactions('acc');
          return 0;
        }
        if (userId === 2) throw new Error('boom');
        synced.push(userId);
        return userId * 10;
      },
      log,
    );

    expect(synced).toEqual([3, 4]);
    expect(imported).toBe(70);
    expect(log.error).toHaveBeenCalledTimes(2);
    expect(log.error.mock.calls.map((c) => c[1])).toEqual([
      '[bank-sync] user=1 scheduled sync failed',
      '[bank-sync] user=2 scheduled sync failed',
    ]);
    expect(log.error.mock.calls[1]![0]).toEqual({ err: expect.any(Error) });
  });

  it('returns 0 and logs nothing when there are no users', async () => {
    const log = { error: vi.fn() };
    expect(await runScheduledSyncForUsers([], async () => 5, log)).toBe(0);
    expect(log.error).not.toHaveBeenCalled();
  });
});
