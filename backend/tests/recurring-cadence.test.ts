// Calendar-aware cadence stepping for recurring series. Pure, no DB.
import { describe, it, expect } from 'vitest';
import { addCadence, nextDueOnOrAfter } from '../src/services/recurring-cadence.js';

describe('addCadence', () => {
  it('steps a weekly series by 7 days', () => {
    expect(addCadence('2026-01-28', 7)).toBe('2026-02-04');
    expect(addCadence('2026-01-28', 7, 3)).toBe('2026-02-18');
  });

  it('steps a monthly series by a calendar month, not 30 days', () => {
    expect(addCadence('2026-01-15', 30)).toBe('2026-02-15');
    expect(addCadence('2026-03-15', 30)).toBe('2026-04-15');
  });

  it('clamps to the end of a shorter month', () => {
    expect(addCadence('2026-01-31', 30)).toBe('2026-02-28');
    expect(addCadence('2028-01-31', 30)).toBe('2028-02-29');
    expect(addCadence('2026-03-31', 30)).toBe('2026-04-30');
  });

  it('keeps the anchor day across several steps (no clamp drift)', () => {
    expect(addCadence('2026-01-31', 30, 2)).toBe('2026-03-31');
    expect(addCadence('2026-01-31', 30, 3)).toBe('2026-04-30');
  });

  it('steps quarterly and yearly series by 3 and 12 months', () => {
    expect(addCadence('2026-01-31', 90)).toBe('2026-04-30');
    expect(addCadence('2026-11-30', 90)).toBe('2027-02-28');
    expect(addCadence('2028-02-29', 365)).toBe('2029-02-28');
    expect(addCadence('2026-06-10', 365, 2)).toBe('2028-06-10');
  });

  it('falls back to plain days for a cadence outside the buckets', () => {
    expect(addCadence('2026-01-01', 14)).toBe('2026-01-15');
  });
});

describe('nextDueOnOrAfter', () => {
  it('returns lastSeen itself when it is already on or after today', () => {
    expect(nextDueOnOrAfter('2026-03-10', 30, '2026-03-10')).toBe('2026-03-10');
  });

  it('walks a month-end monthly series without drifting', () => {
    // A fixed 30-day step used to give 2026-03-02 here.
    expect(nextDueOnOrAfter('2026-01-31', 30, '2026-02-15')).toBe('2026-02-28');
    expect(nextDueOnOrAfter('2026-01-31', 30, '2026-03-01')).toBe('2026-03-31');
    expect(nextDueOnOrAfter('2026-01-31', 30, '2026-12-01')).toBe('2026-12-31');
  });

  it('walks a weekly series in 7-day steps', () => {
    expect(nextDueOnOrAfter('2026-01-01', 7, '2026-01-20')).toBe('2026-01-22');
  });

  it('returns lastSeen for a corrupt non-positive cadence', () => {
    expect(nextDueOnOrAfter('2026-01-01', 0, '2026-06-01')).toBe('2026-01-01');
  });
});
