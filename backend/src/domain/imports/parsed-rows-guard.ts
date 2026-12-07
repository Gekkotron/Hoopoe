import type { ParsedTransaction } from './ofx-parser.js';

// One file's worth of rows. A personal statement export is a few thousand
// rows at most; the ceiling exists so the preview dedup lookup and the
// post-insert IN (...) lists stay under Postgres's 65,535 bind parameters.
export const MAX_IMPORT_ROWS = 50_000;

// True for a real YYYY-MM-DD calendar day. Parsers only check day <= 31, so
// "31/02/2026" used to reach the INSERT, where Postgres rejected it and
// aborted the whole file with a driver error.
export function isCalendarDate(iso: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

// Shared by previewImport and runImport, for every format, so a bad file
// fails at parse time with a message naming the row.
export function assertParsedRows(parsed: readonly ParsedTransaction[]): void {
  if (parsed.length > MAX_IMPORT_ROWS) {
    throw new Error(`too many rows in one file (${parsed.length}, max ${MAX_IMPORT_ROWS}); split the export`);
  }
  for (let i = 0; i < parsed.length; i++) {
    const date = parsed[i]!.date;
    if (!isCalendarDate(date)) {
      throw new Error(`row ${i + 1}: invalid date ${JSON.stringify(date)}`);
    }
  }
}
