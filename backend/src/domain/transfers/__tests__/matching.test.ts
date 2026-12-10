import { describe, it, expect } from 'vitest';
import { addDays } from '../matching.js';

describe('addDays', () => {
  it('adds and subtracts days within a month', () => {
    expect(addDays('2026-03-10', 3)).toBe('2026-03-13');
    expect(addDays('2026-03-10', -3)).toBe('2026-03-07');
    expect(addDays('2026-03-10', 0)).toBe('2026-03-10');
  });
  it('crosses month and year boundaries', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
  });
  it('respects leap years', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
  });
  it('is stable across DST switch dates', () => {
    expect(addDays('2026-03-28', 1)).toBe('2026-03-29');
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30');
    expect(addDays('2026-10-24', 2)).toBe('2026-10-26');
  });
});
