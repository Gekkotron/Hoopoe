import { describe, it, expect } from 'vitest';
import { addDays } from '../../src/domain/transfers/matching.js';

describe('addDays', () => {
  it('adds a positive number of days', () => {
    expect(addDays('2026-06-15', 7)).toBe('2026-06-22');
    expect(addDays('2026-06-15', 1)).toBe('2026-06-16');
  });

  it('subtracts when days is negative', () => {
    expect(addDays('2026-06-15', -7)).toBe('2026-06-08');
    expect(addDays('2026-06-15', -1)).toBe('2026-06-14');
  });

  it('crosses month boundaries correctly', () => {
    expect(addDays('2026-01-30', 3)).toBe('2026-02-02');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('handles leap years', () => {
    // 2024 is a leap year, 2025 is not
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2024-02-29', 1)).toBe('2024-03-01');
    expect(addDays('2025-02-28', 1)).toBe('2025-03-01');
  });

  it('crosses year boundaries correctly', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
  });

  it('is stable under DST-transition dates (UTC math)', () => {
    // End-of-March DST switch in France (2026-03-29). UTC arithmetic must
    // not shift the answer to 03-28.
    expect(addDays('2026-03-28', 1)).toBe('2026-03-29');
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30');
  });
});
