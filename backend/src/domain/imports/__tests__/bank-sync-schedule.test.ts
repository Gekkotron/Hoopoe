import { describe, expect, it } from 'vitest';
import {
  isAutoSyncDue,
  lastScheduledOccurrence,
  lastScheduledOccurrenceOf,
  nextScheduledOccurrence,
  nextScheduledOccurrenceOf,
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
