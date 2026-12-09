import { afterEach, describe, expect, it, vi } from 'vitest';
import { useTimezone } from './helpers/timezone.js';
import { currentLocalMonth, localDayAsUtcDate, todayLocalIso } from '../src/lib/dates.js';
import { resolveBudgetWindow } from '../src/http/routes/reports/period-math.js';
import { todayIso as detectTodayIso } from '../src/services/recurring-detect-core.js';

// Every "today" must be the LOCAL calendar day. Europe/Paris is ahead of
// UTC, so at 00:30 local on the 1st the UTC clock still reads the last day
// of the previous month: the instant where a UTC "today" goes wrong.
useTimezone('Europe/Paris');

const justAfterLocalMidnight = (y: number, m: number, d: number) => new Date(y, m - 1, d, 0, 30);

afterEach(() => { vi.useRealTimers(); });

describe('todayLocalIso just after local midnight', () => {
  it('reports the new local day while UTC is still on the previous one', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(justAfterLocalMidnight(2026, 1, 1));
    // Sanity: the instant really straddles the UTC day boundary.
    expect(new Date().toISOString().startsWith('2025-12-31')).toBe(true);
    expect(todayLocalIso()).toBe('2026-01-01');
  });
});

describe('localDayAsUtcDate', () => {
  it('is UTC midnight of the LOCAL calendar day', () => {
    expect(localDayAsUtcDate(justAfterLocalMidnight(2026, 3, 1)).toISOString())
      .toBe('2026-03-01T00:00:00.000Z');
  });

  it('defaults to now', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(justAfterLocalMidnight(2026, 3, 1));
    expect(localDayAsUtcDate().toISOString()).toBe('2026-03-01T00:00:00.000Z');
  });
});

describe('resolveBudgetWindow', () => {
  it('defaults the monthly period to the local month, day 1 elapsed', () => {
    const w = resolveBudgetWindow('monthly', {}, justAfterLocalMidnight(2026, 3, 1));
    expect(w.monthOut).toBe('2026-03');
    expect(w.yearOut).toBeUndefined();
    expect(w.start.toISOString()).toBe('2026-03-01T00:00:00.000Z');
    expect(w.endExclusive.toISOString()).toBe('2026-04-01T00:00:00.000Z');
    expect(w.windowDays).toBe(31);
    expect(w.elapsedDays).toBe(1);
  });

  it('defaults the yearly period to the local year', () => {
    const w = resolveBudgetWindow('yearly', {}, justAfterLocalMidnight(2026, 1, 1));
    expect(w.yearOut).toBe('2026');
    expect(w.monthOut).toBeUndefined();
    expect(w.windowDays).toBe(365);
    expect(w.elapsedDays).toBe(1);
  });

  it('closes an explicitly requested month once the local day has moved past it', () => {
    const w = resolveBudgetWindow('monthly', { month: '2026-02' }, justAfterLocalMidnight(2026, 3, 1));
    expect(w.elapsedDays).toBe(28);
    expect(w.windowDays).toBe(28);
    // `today` feeds computeProjected: past periods lock to spent.
    expect(w.today >= w.endExclusive).toBe(true);
  });

  it('keeps an explicit month and year as given', () => {
    expect(resolveBudgetWindow('monthly', { month: '2025-06' }, new Date()).monthOut).toBe('2025-06');
    expect(resolveBudgetWindow('yearly', { year: '2024' }, new Date()).yearOut).toBe('2024');
  });
});

describe('recurring detection todayIso', () => {
  it('is the local calendar day', () => {
    expect(detectTodayIso(justAfterLocalMidnight(2026, 1, 1))).toBe('2026-01-01');
  });
});

describe('currentLocalMonth', () => {
  it('is the local month with its [start, end) bounds', () => {
    expect(currentLocalMonth(justAfterLocalMidnight(2026, 3, 1))).toEqual({
      month: '2026-03',
      startIso: '2026-03-01',
      endIso: '2026-04-01',
    });
  });

  it('rolls the year over in December', () => {
    expect(currentLocalMonth(justAfterLocalMidnight(2026, 12, 1))).toEqual({
      month: '2026-12',
      startIso: '2026-12-01',
      endIso: '2027-01-01',
    });
  });
});
