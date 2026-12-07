import { describe, expect, it } from 'vitest';
import { assertParsedRows, isCalendarDate, MAX_IMPORT_ROWS } from '../parsed-rows-guard.js';
import type { ParsedTransaction } from '../ofx-parser.js';

function row(date: string): ParsedTransaction {
  return { date, amount: '-1.00', rawLabel: 'X', memo: null, fitid: null };
}

describe('isCalendarDate', () => {
  it.each(['2026-01-31', '2024-02-29', '1999-12-31'])('accepts %s', (d) => {
    expect(isCalendarDate(d)).toBe(true);
  });

  it.each(['2026-02-31', '2025-02-29', '2026-04-31', '2026-13-01', '2026-00-10', '2026-1-1', 'nope', ''])(
    'rejects %j',
    (d) => {
      expect(isCalendarDate(d)).toBe(false);
    },
  );
});

describe('assertParsedRows', () => {
  it('passes a file of real dates', () => {
    expect(() => assertParsedRows([row('2026-02-28'), row('2026-03-01')])).not.toThrow();
  });

  // Postgres rejects 2026-02-31 at INSERT, which used to abort the whole
  // file with a driver error. Every parser now fails at parse time instead,
  // naming the row, so preview and import show the same readable message.
  it('rejects an impossible date and names the row', () => {
    expect(() => assertParsedRows([row('2026-02-28'), row('2026-02-31')]))
      .toThrow(/row 2: invalid date "2026-02-31"/);
  });

  // Above this, the preview dedup lookup and the post-insert IN lists would
  // pass Postgres's 65,535 bind-parameter ceiling.
  it('caps the number of rows in one file', () => {
    expect(MAX_IMPORT_ROWS).toBeLessThan(65_535);
    const rows = Array.from({ length: MAX_IMPORT_ROWS + 1 }, () => row('2026-01-01'));
    expect(() => assertParsedRows(rows)).toThrow(/too many rows/);
    expect(() => assertParsedRows(rows.slice(1))).not.toThrow();
  });
});
