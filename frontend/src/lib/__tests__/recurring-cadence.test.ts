import { describe, it, expect } from 'vitest';
import { addCadenceIso, nextDueOnOrAfterIso } from '../recurring-cadence';

// Mirrors backend/src/services/recurring-cadence.ts.
describe('addCadenceIso', () => {
  it('steps weekly by 7 days and monthly by a calendar month', () => {
    expect(addCadenceIso('2026-01-28', 7)).toBe('2026-02-04');
    expect(addCadenceIso('2026-01-15', 30)).toBe('2026-02-15');
  });

  it('clamps to month end and keeps the anchor day across steps', () => {
    expect(addCadenceIso('2026-01-31', 30)).toBe('2026-02-28');
    expect(addCadenceIso('2026-01-31', 30, 2)).toBe('2026-03-31');
    expect(addCadenceIso('2028-02-29', 365)).toBe('2029-02-28');
    expect(addCadenceIso('2026-11-30', 90)).toBe('2027-02-28');
  });

  it('falls back to plain days for a cadence outside the buckets', () => {
    expect(addCadenceIso('2026-01-01', 14)).toBe('2026-01-15');
  });
});

describe('nextDueOnOrAfterIso', () => {
  it('walks a month-end series without drifting', () => {
    expect(nextDueOnOrAfterIso('2026-01-31', 30, '2026-03-01')).toBe('2026-03-31');
  });

  it('returns lastSeen when already on or after today, or for a bad cadence', () => {
    expect(nextDueOnOrAfterIso('2026-03-10', 30, '2026-03-10')).toBe('2026-03-10');
    expect(nextDueOnOrAfterIso('2026-01-01', 0, '2026-06-01')).toBe('2026-01-01');
  });
});
