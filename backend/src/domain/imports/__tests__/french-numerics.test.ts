import { describe, expect, it } from 'vitest';
import {
  parseAmountAuto,
  parseFrenchAmount,
  parseFrenchDate,
  tryParseFrenchAmount,
  tryParseFrenchDate,
} from '../french-numerics.js';

describe('parseFrenchDate', () => {
  it.each([
    ['27/06/2026', '2026-06-27'],
    ['1/2/2026', '2026-02-01'],
    ['01-02-2026', '2026-02-01'],
    ['01.02.2026', '2026-02-01'],
    ['  15/03/2024  ', '2024-03-15'],
    ['05/05/69', '2069-05-05'],
    ['05/05/70', '1970-05-05'],
    ['05/05/99', '1999-05-05'],
  ])('parses %s', (input, expected) => {
    expect(parseFrenchDate(input)).toBe(expected);
  });

  it.each(['', '2026-06-27', '32/01/2026', '00/01/2026', '10/13/2026', '10/00/2026', 'abc', '1/1/202'])(
    'rejects %j',
    (input) => {
      expect(() => parseFrenchDate(input)).toThrow(/invalid French date/);
    },
  );

  it.each(['31/02/2026', '29/02/2025', '31/04/2026', '30/02/24'])(
    'rejects the impossible calendar date %j',
    (input) => {
      expect(() => parseFrenchDate(input)).toThrow(/invalid French date/);
    },
  );

  it('accepts 29 February in a leap year', () => {
    expect(parseFrenchDate('29/02/2024')).toBe('2024-02-29');
  });

  it('tryParseFrenchDate returns null on failure', () => {
    expect(tryParseFrenchDate('nope')).toBeNull();
    expect(tryParseFrenchDate('01/02/2026')).toBe('2026-02-01');
  });
});

describe('parseFrenchAmount', () => {
  it.each([
    ['1 234,56', '1234.56'],
    ['1 234,56', '1234.56'],
    ['1 234,56', '1234.56'],
    ['1 234,56', '1234.56'],
    ['-1.234,56', '-1234.56'],
    ['-25,3', '-25.30'],
    ['0', '0.00'],
    ['0,00', '0.00'],
    ['-0,00', '0.00'],
    ['12 €', '12.00'],
    ['$ 5,5', '5.50'],
    ['1.234.567,89', '1234567.89'],
    // Bank statements often print the ISO currency code next to the amount.
    ['-12,34 EUR', '-12.34'],
    ['1 200,00 EUR', '1200.00'],
    ['EUR 5,50', '5.50'],
    ['-7,10 eur', '-7.10'],
  ])('parses %j', (input, expected) => {
    expect(parseFrenchAmount(input)).toBe(expected);
  });

  it('returns empty string for blank input', () => {
    expect(parseFrenchAmount('')).toBe('');
    expect(parseFrenchAmount('   ')).toBe('');
  });

  // A single dot followed by one or two digits is a decimal point, so a
  // dot-decimal amount in a semicolon CSV or a PDF keeps its value.
  it.each([
    ['950.00', '950.00'],
    ['-950.00', '-950.00'],
    ['950.5', '950.50'],
    ['0.05', '0.05'],
    ['-950.00 EUR', '-950.00'],
    ['1 234.56', '1234.56'],
    ['1,234.56', '1234.56'],
    ['-12,345,678.90', '-12345678.90'],
  ])('reads a dot-decimal amount %j', (input, expected) => {
    expect(parseFrenchAmount(input)).toBe(expected);
  });

  // Ambiguous rule: a dot followed by exactly three digits is a thousands
  // separator (French convention), never a three-decimal amount.
  it.each([
    ['1.234', '1234.00'],
    ['-1.234', '-1234.00'],
    ['12.345.678', '12345678.00'],
  ])('reads the ambiguous %j as thousands', (input, expected) => {
    expect(parseFrenchAmount(input)).toBe(expected);
  });

  it.each([
    'abc', '1,2,3', '--5', '12,5x', 'EUR', '12,5 EURO',
    // Malformed thousands grouping is refused, not silently re-scaled.
    '1.2345', '1.23.4', '12.34,5', '1.2345,67', '01.02.2026', '1,23.45', '1.234,5.6',
  ])('rejects %j', (input) => {
    expect(() => parseFrenchAmount(input)).toThrow(/invalid amount/);
  });

  it('tryParseFrenchAmount maps blank and invalid to null', () => {
    expect(tryParseFrenchAmount('')).toBeNull();
    expect(tryParseFrenchAmount('abc')).toBeNull();
    expect(tryParseFrenchAmount('3,5')).toBe('3.50');
    expect(tryParseFrenchAmount('950.00')).toBe('950.00');
    expect(tryParseFrenchAmount('01.02.2026')).toBeNull();
  });
});

describe('parseAmountAuto', () => {
  it.each([
    ['-950.00', '-950.00'],
    ['950,00', '950.00'],
    ['1,234.56', '1234.56'],
    ['1.234,56', '1234.56'],
    ['12.345.678', '12345678.00'],
    ['1,234,567', '1234567.00'],
    ['1 234,56 €', '1234.56'],
    ['1 234.5', '1234.50'],
    ['42', '42.00'],
    ['-0.5', '-0.50'],
    ['0', '0.00'],
  ])('parses %j', (input, expected) => {
    expect(parseAmountAuto(input)).toBe(expected);
  });

  it('returns empty string for blank input', () => {
    expect(parseAmountAuto('')).toBe('');
    expect(parseAmountAuto('  ')).toBe('');
  });

  it.each(['1.2345', '1,2345', 'abc', '1.23.4', '1,23,4'])('rejects %j', (input) => {
    expect(() => parseAmountAuto(input)).toThrow(/invalid amount/);
  });
});
