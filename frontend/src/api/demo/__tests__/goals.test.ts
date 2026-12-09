import { describe, it, expect, beforeEach } from 'vitest';
import { api, registerSeedProvider } from '../index';
import { __resetForTest } from '../store';
import { buildSeedState } from '../seed';
import type { SavingsGoal, SavingsGoalEvent } from '../../types';

beforeEach(() => {
  __resetForTest();
  registerSeedProvider(buildSeedState);
});

async function newGoal(): Promise<number> {
  const { accounts } = await api<{ accounts: { id: number }[] }>('/api/accounts');
  const res = await api<{ goal: SavingsGoal }>('/api/goals', {
    method: 'POST',
    json: { accountId: accounts[0]!.id, name: 'Ordering', targetAmount: '1000.00' },
  });
  return res.goal.id;
}

describe('demo /api/goals/:id/events', () => {
  it('lists by eventDate DESC with id as tie-break, and pages on that order', async () => {
    const goalId = await newGoal();
    const ids: number[] = [];
    for (const eventDate of ['2026-06-10', '2026-06-20', '2026-06-05', '2026-06-20']) {
      const r = await api<{ event: SavingsGoalEvent }>(`/api/goals/${goalId}/events`, {
        method: 'POST', json: { amount: '10.00', eventDate },
      });
      ids.push(r.event.id);
    }
    const list = async (query: Record<string, string> = {}) =>
      (await api<{ events: SavingsGoalEvent[] }>(`/api/goals/${goalId}/events`, { query }))
        .events.map((e) => e.id);

    expect(await list()).toEqual([ids[3], ids[1], ids[0], ids[2]]);
    expect(await list({ limit: '2' })).toEqual([ids[3], ids[1]]);
    expect(await list({ limit: '2', before: String(ids[1]) })).toEqual([ids[0], ids[2]]);
  });
});
