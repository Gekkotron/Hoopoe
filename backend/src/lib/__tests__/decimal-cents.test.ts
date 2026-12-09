import { describe, it, expect } from 'vitest';
import { parseFixed, toCents, formatCents, divRoundHalfAway } from '../decimal-cents.js';

describe('parseFixed', () => {
  it('parses decimal strings exactly, with no float step', () => {
    // Number('1.15') * 100 === 114.99999999999999 — the parser must not care.
    expect(parseFixed('1.15', 2)).toBe(115n);
    expect(parseFixed('0.29', 2)).toBe(29n);
    expect(parseFixed('1.0856000000', 10)).toBe(10856000000n);
  });

  it('pads missing decimals and accepts bare integers and leading dots', () => {
    expect(parseFixed('12', 2)).toBe(1200n);
    expect(parseFixed('12.5', 2)).toBe(1250n);
    expect(parseFixed('.5', 2)).toBe(50n);
    expect(parseFixed('7.', 2)).toBe(700n);
    expect(parseFixed('+3.10', 2)).toBe(310n);
  });

  it('handles negatives', () => {
    expect(parseFixed('-0.01', 2)).toBe(-1n);
    expect(parseFixed('-1234.56', 2)).toBe(-123456n);
  });

  it('rounds extra decimals half away from zero', () => {
    expect(parseFixed('100.005', 2)).toBe(10001n);
    expect(parseFixed('99.994', 2)).toBe(9999n);
    expect(parseFixed('-100.005', 2)).toBe(-10001n);
    expect(parseFixed('-0.004', 2)).toBe(0n);
  });

  it('rejects strings that are not plain decimals', () => {
    expect(() => parseFixed('', 2)).toThrow();
    expect(() => parseFixed('.', 2)).toThrow();
    expect(() => parseFixed('abc', 2)).toThrow();
    expect(() => parseFixed('1e3', 2)).toThrow();
    expect(() => parseFixed('NaN', 2)).toThrow();
  });
});

describe('toCents / formatCents', () => {
  it('round-trips money strings', () => {
    expect(toCents('20.45')).toBe(2045n);
    expect(formatCents(2045n)).toBe('20.45');
    expect(formatCents(-5n)).toBe('-0.05');
    expect(formatCents(0n)).toBe('0.00');
    expect(formatCents(-123456n)).toBe('-1234.56');
  });

  it('sums 0.1 + 0.2 to exactly 0.30', () => {
    expect(formatCents(toCents('0.1') + toCents('0.2'))).toBe('0.30');
  });
});

describe('divRoundHalfAway', () => {
  it('rounds half away from zero, like Postgres round()', () => {
    expect(divRoundHalfAway(5n, 2n)).toBe(3n);
    expect(divRoundHalfAway(-5n, 2n)).toBe(-3n);
    expect(divRoundHalfAway(4n, 3n)).toBe(1n);
    expect(divRoundHalfAway(-4n, 3n)).toBe(-1n);
    expect(divRoundHalfAway(0n, 7n)).toBe(0n);
  });
});
