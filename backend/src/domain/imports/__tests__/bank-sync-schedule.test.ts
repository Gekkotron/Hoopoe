import { describe, expect, it } from 'vitest';
import {
  createAutoSyncGate,
  isAutoSyncDue,
  lastScheduledOccurrence,
  lastScheduledOccurrenceOf,
  nextScheduledOccurrence,
  nextScheduledOccurrenceOf,
  parseScheduleChanges,
  recordScheduleChange,
} from '../bank-sync-core.js';

// Local-time construction on purpose — the helpers are documented as
// machine-clock based, so the tests build dates the same way.
const at = (y: number, m: number, d: number, h: number, min = 0) =>
  new Date(y, m - 1, d, h, min, 0, 0);

describe('lastScheduledOccurrence', () => {
  it('is today when the hour already passed', () => {
    expect(lastScheduledOccurrence(2, at(2026, 8, 3, 10, 30))).toEqual(at(2026, 8, 3, 2));
  });

  it('is yesterday when the hour has not come yet', () => {
    expect(lastScheduledOccurrence(2, at(2026, 8, 3, 1, 59))).toEqual(at(2026, 8, 2, 2));
  });

  it('is now at the exact scheduled moment', () => {
    expect(lastScheduledOccurrence(2, at(2026, 8, 3, 2))).toEqual(at(2026, 8, 3, 2));
  });

  it('crosses month boundaries', () => {
    expect(lastScheduledOccurrence(23, at(2026, 8, 1, 0, 15))).toEqual(at(2026, 7, 31, 23));
  });
});

describe('nextScheduledOccurrence', () => {
  it('is tomorrow when the hour already passed', () => {
    expect(nextScheduledOccurrence(2, at(2026, 8, 3, 10, 30))).toEqual(at(2026, 8, 4, 2));
  });

  it('is later today when the hour is still ahead', () => {
    expect(nextScheduledOccurrence(2, at(2026, 8, 3, 1, 59))).toEqual(at(2026, 8, 3, 2));
  });
});

describe('isAutoSyncDue', () => {
  const now = at(2026, 8, 3, 10, 0);

  it('due when never attempted', () => {
    expect(isAutoSyncDue([2], now, undefined)).toBe(true);
  });

  it('not due again after an attempt past the occurrence', () => {
    expect(isAutoSyncDue([2], now, at(2026, 8, 3, 2, 5).getTime())).toBe(false);
  });

  it('due again once a new occurrence passes', () => {
    const yesterdayRun = at(2026, 8, 2, 2, 5).getTime();
    expect(isAutoSyncDue([2], now, yesterdayRun)).toBe(true);
  });

  it('not due before the first occurrence of the day when attempted yesterday', () => {
    const beforeHour = at(2026, 8, 3, 1, 0);
    expect(isAutoSyncDue([2], beforeHour, at(2026, 8, 2, 2, 10).getTime())).toBe(false);
  });
});

describe('lastScheduledOccurrenceOf (several hours a day)', () => {
  it('is the latest hour already passed today', () => {
    expect(lastScheduledOccurrenceOf([2, 14], at(2026, 8, 3, 15))).toEqual(at(2026, 8, 3, 14));
    expect(lastScheduledOccurrenceOf([2, 14], at(2026, 8, 3, 10))).toEqual(at(2026, 8, 3, 2));
  });

  it("is yesterday's last hour before today's first one", () => {
    expect(lastScheduledOccurrenceOf([2, 14], at(2026, 8, 3, 1))).toEqual(at(2026, 8, 2, 14));
  });

  it('does not depend on the order of the hours', () => {
    expect(lastScheduledOccurrenceOf([14, 2], at(2026, 8, 3, 15))).toEqual(at(2026, 8, 3, 14));
  });
});

describe('nextScheduledOccurrenceOf (several hours a day)', () => {
  it('is the nearest hour still ahead today', () => {
    expect(nextScheduledOccurrenceOf([2, 14, 20], at(2026, 8, 3, 10))).toEqual(at(2026, 8, 3, 14));
  });

  it("is tomorrow's first hour once today's last one passed", () => {
    expect(nextScheduledOccurrenceOf([2, 14], at(2026, 8, 3, 15))).toEqual(at(2026, 8, 4, 2));
  });

  it('is strictly after now at an exact scheduled moment', () => {
    expect(nextScheduledOccurrenceOf([2, 14], at(2026, 8, 3, 14))).toEqual(at(2026, 8, 4, 2));
  });
});

describe('isAutoSyncDue with several hours', () => {
  it('fires again at the second hour of the day', () => {
    const morningRun = at(2026, 8, 3, 2, 5).getTime();
    expect(isAutoSyncDue([2, 14], at(2026, 8, 3, 13, 50), morningRun)).toBe(false);
    expect(isAutoSyncDue([2, 14], at(2026, 8, 3, 14, 5), morningRun)).toBe(true);
  });

  it('catches up once, not once per missed hour', () => {
    // App closed since yesterday 02:05; 14:00 yesterday and 02:00 today
    // were both missed. One attempt clears every missed slot.
    const now = at(2026, 8, 3, 9);
    expect(isAutoSyncDue([2, 14], now, at(2026, 8, 2, 2, 5).getTime())).toBe(true);
    expect(isAutoSyncDue([2, 14], now, now.getTime())).toBe(false);
  });
});

// Changes as the writers store them (ISO time, hours before the change).
const change = (when: Date, prevHours: number[]) => ({ at: when.toISOString(), prevHours });

describe('recordScheduleChange', () => {
  const now = at(2026, 8, 3, 15);

  it('records nothing when the hours do not change, in any order', () => {
    expect(recordScheduleChange([], [2, 14], [14, 2], now)).toBeNull();
  });

  it('appends the hours before the change and its time', () => {
    const prior = [change(at(2026, 8, 3, 9), [2])];
    expect(recordScheduleChange(prior, [2, 6], [2, 6, 15], now)).toEqual([
      ...prior,
      change(now, [2, 6]),
    ]);
  });

  it('drops entries older than 48 h without marking anything', () => {
    const old = change(at(2026, 8, 1, 14, 59), [1]);
    const recent = change(at(2026, 8, 3, 6), [0]);
    expect(recordScheduleChange([old, recent], [2], [3], now)).toEqual([recent, change(now, [2])]);
  });

  // Past the cap the oldest entries go, and the oldest kept one becomes a
  // floor: the gate then raises the attempt to it unconditionally, since it
  // can no longer tell whether a run was owed before it (T-728).
  it('keeps the 32 newest and marks the oldest kept one as a floor', () => {
    const recent = Array.from({ length: 32 }, (_, i) => change(new Date(at(2026, 8, 3, 6).getTime() + i * 60_000), [i % 24]));
    const out = recordScheduleChange(recent, [2], [3], now)!;
    expect(out).toHaveLength(32);
    expect(out[0]).toEqual({ ...recent[1], floor: true });
    expect(out.slice(1, -1)).toEqual(recent.slice(2));
    expect(out.at(-1)).toEqual(change(now, [2]));
    // The next overflow moves the floor to the new oldest entry.
    const next = recordScheduleChange(out, [3], [4], at(2026, 8, 3, 16))!;
    expect(next[0]).toEqual({ ...recent[2], floor: true });
    expect(next.filter((c) => 'floor' in c)).toHaveLength(1);
  });

  it('ignores a stored value it cannot read', () => {
    expect(recordScheduleChange({ nope: 1 }, [2], [3], now)).toEqual([change(now, [2])]);
    expect(recordScheduleChange([{ at: 'x', prevHours: [2] }, { at: now.toISOString() }], [2], [3], now))
      .toEqual([change(now, [2])]);
  });
});

describe('parseScheduleChanges', () => {
  it('reads valid entries in time order and drops the rest', () => {
    const a = change(at(2026, 8, 3, 9), [2]);
    const b = change(at(2026, 8, 3, 10), [2, 6]);
    expect(parseScheduleChanges([b, { at: 'bad', prevHours: [1] }, a, { at: a.at, prevHours: [] }])).toEqual([
      { atMs: at(2026, 8, 3, 9).getTime(), prevHours: [2] },
      { atMs: at(2026, 8, 3, 10).getTime(), prevHours: [2, 6] },
    ]);
    expect(parseScheduleChanges(null)).toEqual([]);
  });

  it('keeps the floor mark', () => {
    const a = { ...change(at(2026, 8, 3, 9), [2]), floor: true };
    const b = { ...change(at(2026, 8, 3, 10), [2, 6]), floor: 'yes' };
    expect(parseScheduleChanges([a, b])).toEqual([
      { atMs: at(2026, 8, 3, 9).getTime(), prevHours: [2], floor: true },
      { atMs: at(2026, 8, 3, 10).getTime(), prevHours: [2, 6] },
    ]);
  });
});

describe('createAutoSyncGate', () => {
  const USER = 1;
  const changes = (...c: ReturnType<typeof change>[]) => parseScheduleChanges(c);

  it('runs on first observation when the user never synced', () => {
    const gate = createAutoSyncGate();
    expect(gate.claim(USER, [2], at(2026, 8, 3, 10))).toBe(true);
    expect(gate.claim(USER, [2], at(2026, 8, 3, 10, 15))).toBe(false);
  });

  it('does not run right away when a time that already passed today is added (review of #152)', () => {
    // hours [2], last sync 02:05; at 15:00 the user saves [0, 6, 12, 18].
    const gate = createAutoSyncGate();
    gate.seed(USER, at(2026, 8, 3, 2, 5).getTime());
    expect(gate.claim(USER, [2], at(2026, 8, 3, 14, 50))).toBe(false);
    const hours = [0, 6, 12, 18];
    const saved = at(2026, 8, 3, 15);
    const recorded = changes(change(saved, [2]));
    expect(gate.claim(USER, hours, at(2026, 8, 3, 15, 5), recorded)).toBe(false);
    // The first run is the one the UI shows as "Prochaine récupération".
    expect(nextScheduledOccurrenceOf(hours, saved)).toEqual(at(2026, 8, 3, 18));
    expect(gate.claim(USER, hours, at(2026, 8, 3, 17, 50), recorded)).toBe(false);
    expect(gate.claim(USER, hours, at(2026, 8, 3, 18, 5), recorded)).toBe(true);
    // Then one run per configured hour: 4 in the next 24 h, not 5.
    const runs = [];
    for (let t = at(2026, 8, 3, 18, 20).getTime(); t < at(2026, 8, 4, 18).getTime(); t += 15 * 60_000) {
      if (gate.claim(USER, hours, new Date(t), recorded)) runs.push(new Date(t).getHours());
    }
    expect(runs).toEqual([0, 6, 12]);
  });

  it('still runs at an added hour that is ahead of the save', () => {
    const gate = createAutoSyncGate();
    gate.seed(USER, at(2026, 8, 3, 2, 5).getTime());
    expect(gate.claim(USER, [2], at(2026, 8, 3, 14, 50))).toBe(false);
    // Saved at 14:58 with 15:00 added: the 15:05 tick runs it. An unrelated
    // setting saved at 15:02 records no change, so it cannot move the
    // change time past 15:00 (review of #153).
    const recorded = changes(change(at(2026, 8, 3, 14, 58), [2]));
    expect(gate.claim(USER, [2, 15], at(2026, 8, 3, 15, 5), recorded)).toBe(true);
  });

  it('does not run right away after a restart between the change and the next tick (review of #153)', () => {
    // hours [2], last sync 02:05, [0, 6, 12, 18] saved at 15:00, restart at
    // 15:10: the new process only has the persisted lastSyncedAt and the
    // persisted change.
    const recorded = changes(change(at(2026, 8, 3, 15), [2]));
    const afterRestart = createAutoSyncGate();
    afterRestart.seed(USER, at(2026, 8, 3, 2, 5).getTime());
    expect(afterRestart.claim(USER, [0, 6, 12, 18], at(2026, 8, 3, 15, 15), recorded)).toBe(false);
    expect(afterRestart.claim(USER, [0, 6, 12, 18], at(2026, 8, 3, 18, 5), recorded)).toBe(true);
  });

  it('does not cancel a run the old schedule already owed', () => {
    // Last sync yesterday 02:05. The user adds 14:00 at 02:01, before the
    // 02:05 tick: today's 02:00 run is still owed under both schedules.
    const gate = createAutoSyncGate();
    gate.seed(USER, at(2026, 8, 2, 2, 5).getTime());
    expect(gate.claim(USER, [2], at(2026, 8, 3, 1, 50))).toBe(false);
    expect(gate.claim(USER, [2, 14], at(2026, 8, 3, 2, 5), changes(change(at(2026, 8, 3, 2, 1), [2])))).toBe(true);
  });

  it('chains several changes between two ticks', () => {
    // [2] → [0, 6, 12, 18] at 14:00, then → [0, 6, 12, 19] at 14:05. The
    // middle schedule never owed its 12:00 run: it did not exist yet.
    const gate = createAutoSyncGate();
    gate.seed(USER, at(2026, 8, 3, 2, 5).getTime());
    const recorded = changes(change(at(2026, 8, 3, 14, 5), [0, 6, 12, 18]), change(at(2026, 8, 3, 14), [2]));
    expect(gate.claim(USER, [0, 6, 12, 19], at(2026, 8, 3, 14, 15), recorded)).toBe(false);
    expect(gate.claim(USER, [0, 6, 12, 19], at(2026, 8, 3, 19, 5), recorded)).toBe(true);
  });

  it('does not run right away after more changes than the record keeps (T-728)', () => {
    // [2] synced at 02:05; from 14:00 the user edits the schedule 40 times,
    // every intermediate one keeping 12:00. Dropping the first entry (its
    // prevHours [2]) would leave only entries whose old hours owed 12:00
    // against the 02:05 attempt, so the 14:45 tick would sync right away.
    const gate = createAutoSyncGate();
    gate.seed(USER, at(2026, 8, 3, 2, 5).getTime());
    let stored: unknown = [];
    let hours = [2];
    for (let i = 0; i < 40; i++) {
      const next = i % 2 === 0 ? [0, 6, 12, 18] : [0, 6, 12, 19];
      stored = recordScheduleChange(stored, hours, next, new Date(at(2026, 8, 3, 14).getTime() + i * 60_000));
      hours = next;
    }
    const recorded = parseScheduleChanges(stored);
    expect(recorded.length).toBeLessThan(40);
    expect(gate.claim(USER, hours, at(2026, 8, 3, 14, 45), recorded)).toBe(false);
    expect(gate.claim(USER, hours, at(2026, 8, 3, 19, 5), recorded)).toBe(true);
  });

  it('raises the attempt to a floor entry even when its old hours owed a run', () => {
    // Without the floor, [2] owed 02:00 against yesterday's attempt and the
    // 02:05 tick would run; the floor says older history is gone.
    const gate = createAutoSyncGate();
    gate.seed(USER, at(2026, 8, 2, 2, 5).getTime());
    const recorded = parseScheduleChanges([{ ...change(at(2026, 8, 3, 2, 1), [2]), floor: true }]);
    expect(gate.claim(USER, [2, 14], at(2026, 8, 3, 2, 5), recorded)).toBe(false);
    expect(gate.claim(USER, [2, 14], at(2026, 8, 3, 14, 5), recorded)).toBe(true);
  });

  it('ignores a change dated after now (clock skew)', () => {
    const gate = createAutoSyncGate();
    gate.seed(USER, at(2026, 8, 2, 2, 5).getTime());
    expect(gate.claim(USER, [2], at(2026, 8, 3, 2, 5), changes(change(at(2026, 8, 3, 9), [14])))).toBe(true);
  });

  it('applies a change dated just after now at now', () => {
    // [2] synced at 02:05; [0, 6, 12, 18] saved at 15:00:40, read by a
    // claim dated 15:00. Skipping the change would check the new hours
    // against 02:05 (12:00 owed) and sync right away.
    const gate = createAutoSyncGate();
    gate.seed(USER, at(2026, 8, 3, 2, 5).getTime());
    const savedAt = new Date(at(2026, 8, 3, 15).getTime() + 40_000);
    const recorded = changes(change(savedAt, [2]));
    expect(gate.claim(USER, [0, 6, 12, 18], at(2026, 8, 3, 15), recorded)).toBe(false);
    expect(gate.claim(USER, [0, 6, 12, 18], at(2026, 8, 3, 15, 15), recorded)).toBe(false);
    expect(gate.claim(USER, [0, 6, 12, 18], at(2026, 8, 3, 18, 5), recorded)).toBe(true);
  });

  it('keeps users apart', () => {
    const gate = createAutoSyncGate();
    gate.seed(1, at(2026, 8, 3, 2, 5).getTime());
    expect(gate.claim(1, [2], at(2026, 8, 3, 10))).toBe(false);
    expect(gate.claim(2, [2], at(2026, 8, 3, 10))).toBe(true);
  });
});
