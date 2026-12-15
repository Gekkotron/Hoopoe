import { describe, expect, it } from 'vitest';
import {
  createAutoSyncGate,
  isAutoSyncDue,
  lastScheduledOccurrence,
  lastScheduledOccurrenceOf,
  nextScheduledOccurrence,
  nextScheduledOccurrenceOf,
  scheduleChangedAt,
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

describe('scheduleChangedAt', () => {
  const prev = at(2026, 8, 3, 14, 50).getTime();
  const now = at(2026, 8, 3, 15, 5).getTime();

  it("is the settings row's updated_at when it falls between the two ticks", () => {
    expect(scheduleChangedAt(prev, now, at(2026, 8, 3, 15))).toBe(at(2026, 8, 3, 15).getTime());
  });

  it('is clamped to the previous tick when updated_at is older (a writer that does not bump it)', () => {
    expect(scheduleChangedAt(prev, now, at(2026, 8, 1, 9))).toBe(prev);
  });

  it('is clamped to now when updated_at is ahead of the clock', () => {
    expect(scheduleChangedAt(prev, now, at(2026, 8, 3, 16))).toBe(now);
  });

  it('falls back to the previous tick without updated_at', () => {
    expect(scheduleChangedAt(prev, now, null)).toBe(prev);
  });
});

describe('createAutoSyncGate', () => {
  const USER = 1;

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
    expect(gate.claim(USER, hours, at(2026, 8, 3, 15, 5), saved)).toBe(false);
    // The first run is the one the UI shows as "Prochaine récupération".
    expect(nextScheduledOccurrenceOf(hours, saved)).toEqual(at(2026, 8, 3, 18));
    expect(gate.claim(USER, hours, at(2026, 8, 3, 17, 50), saved)).toBe(false);
    expect(gate.claim(USER, hours, at(2026, 8, 3, 18, 5), saved)).toBe(true);
    // Then one run per configured hour: 4 in the next 24 h, not 5.
    const runs = [];
    for (let t = at(2026, 8, 3, 18, 20).getTime(); t < at(2026, 8, 4, 18).getTime(); t += 15 * 60_000) {
      if (gate.claim(USER, hours, new Date(t), saved)) runs.push(new Date(t).getHours());
    }
    expect(runs).toEqual([0, 6, 12]);
  });

  it('still runs at an added hour that is ahead of the save', () => {
    const gate = createAutoSyncGate();
    gate.seed(USER, at(2026, 8, 3, 2, 5).getTime());
    expect(gate.claim(USER, [2], at(2026, 8, 3, 14, 50))).toBe(false);
    // Saved at 14:58 with 15:00 added: the 15:05 tick runs it.
    expect(gate.claim(USER, [2, 15], at(2026, 8, 3, 15, 5), at(2026, 8, 3, 14, 58))).toBe(true);
  });

  it('does not cancel a run the old schedule already owed', () => {
    // Last sync yesterday 02:05. The user adds 14:00 at 02:01, before the
    // 02:05 tick: today's 02:00 run is still owed under both schedules.
    const gate = createAutoSyncGate();
    gate.seed(USER, at(2026, 8, 2, 2, 5).getTime());
    expect(gate.claim(USER, [2], at(2026, 8, 3, 1, 50))).toBe(false);
    expect(gate.claim(USER, [2, 14], at(2026, 8, 3, 2, 5), at(2026, 8, 3, 2, 1))).toBe(true);
  });

  it('treats a reordered list as the same schedule', () => {
    const gate = createAutoSyncGate();
    gate.seed(USER, at(2026, 8, 2, 14, 5).getTime());
    expect(gate.claim(USER, [14, 2], at(2026, 8, 3, 1, 50))).toBe(false);
    // Same hours, newer updated_at (another setting changed): the 02:00 run is not lost.
    expect(gate.claim(USER, [2, 14], at(2026, 8, 3, 2, 5), at(2026, 8, 3, 2, 3))).toBe(true);
  });

  it('keeps users apart', () => {
    const gate = createAutoSyncGate();
    gate.seed(1, at(2026, 8, 3, 2, 5).getTime());
    expect(gate.claim(1, [2], at(2026, 8, 3, 10))).toBe(false);
    expect(gate.claim(2, [2], at(2026, 8, 3, 10))).toBe(true);
  });
});
