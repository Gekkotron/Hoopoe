import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { accountFilenamePatterns, accounts } from '../../db/schema.js';
import { assertOwnedAccount } from '../ownership.js';
import { parseQif } from './qif-parser.js';
import { parseBai2 } from './bai2-parser.js';
import { parseMt940 } from './mt940-parser.js';
import { parseXlsx } from './xlsx-parser.js';
import { parseOfx, type ParsedTransaction } from './ofx-parser.js';
import { parseFrenchCsv } from './csv-parser.js';
import { parseCamt } from './camt-parser.js';
import type { ImportFormat, ImportResult } from './import-service-types.js';
import { runImportTransaction } from './run-import-transaction.js';
import { runPostCommitFanOut } from './post-commit-fan-out.js';
import { trace } from './import-trace.js';
import { assertParsedRows } from './parsed-rows-guard.js';

export type { ImportFormat, ImportResult } from './import-service-types.js';

// Pick the destination account from the filename via the configured patterns.
// Returns the highest-priority match; null when no pattern matches.
export async function resolveAccountFromFilename(userId: number, filename: string): Promise<number | null> {
  // Join accounts so a pattern can only resolve to an account the caller
  // owns, even if a legacy row points at someone else's account.
  const patterns = await db
    .select({ pattern: accountFilenamePatterns.pattern, accountId: accountFilenamePatterns.accountId })
    .from(accountFilenamePatterns)
    .innerJoin(accounts, and(eq(accounts.id, accountFilenamePatterns.accountId), eq(accounts.userId, userId)))
    .where(eq(accountFilenamePatterns.userId, userId))
    .orderBy(desc(accountFilenamePatterns.priority));
  const lower = filename.toLowerCase();
  for (const p of patterns) {
    if (lower.includes(p.pattern.toLowerCase())) return p.accountId;
  }
  return null;
}

// 'bank-sync' is excluded: it is not a file format — only the sync engine
// passes it, always with `prepared` rows.
export function inferFormat(filename: string): Exclude<ImportFormat, 'bank-sync'> | null {
  const ext = filename.toLowerCase().split('.').pop();
  if (ext === 'ofx' || ext === 'qfx') return 'ofx';
  if (ext === 'csv') return 'csv';
  if (ext === 'pdf') return 'pdf';
  if (ext === 'xml') return 'camt';
  if (ext === 'qif') return 'qif';
  if (ext === 'mt940' || ext === 'sta' || ext === 'swift') return 'mt940';
  if (ext === 'xlsx') return 'xlsx';
  if (ext === 'bai' || ext === 'bai2') return 'bai2';
  return null;
}

function parseFile(buf: Buffer, format: ImportFormat): ParsedTransaction[] {
  if (format === 'ofx') return parseOfx(buf);
  if (format === 'csv') return parseFrenchCsv(buf);
  if (format === 'camt') return parseCamt(buf);
  if (format === 'qif') return parseQif(buf);
  if (format === 'mt940') return parseMt940(buf);
  if (format === 'bai2') return parseBai2(buf);
  throw new Error(`parseFile: format ${format} not handled here`);
}

// parseFile stays sync for the other parsers; ExcelJS is async-only, so xlsx
// goes through this wrapper to avoid making every parseFile caller async.
async function parseFileAsync(buf: Buffer, format: ImportFormat): Promise<ParsedTransaction[]> {
  if (format === 'xlsx') return parseXlsx(buf);
  return parseFile(buf, format);
}

export async function runImport(opts: {
  filename: string;
  accountId: number;
  userId: number;
  format: ImportFormat;
  buffer?: Buffer;
  prepared?: ParsedTransaction[];
  skipParsedIndices?: number[];
}): Promise<ImportResult> {
  await assertOwnedAccount(opts.userId, opts.accountId);
  const tStart = Date.now();
  const parsed = opts.prepared ?? await parseFileAsync(opts.buffer!, opts.format);
  assertParsedRows(parsed);
  const tParsed = Date.now();
  trace(`start file=${opts.filename} parsed=${parsed.length} parse=${tParsed - tStart}ms`);

  const skipSet = new Set<number>();
  if (opts.skipParsedIndices) {
    for (const n of opts.skipParsedIndices) {
      if (Number.isInteger(n) && n >= 0 && n < parsed.length) skipSet.add(n);
    }
  }
  const userSkipped = skipSet.size;

  const result = await runImportTransaction(opts, parsed, userSkipped, skipSet);
  trace('tx: committed');

  const tCommitted = Date.now();
  trace(
    `done file=${opts.filename} inserted=${result.insertedCount} ` +
    `deduped=${result.dedupSkipped} user-skipped=${result.userSkipped} ` +
    `parse=${tParsed - tStart}ms tx=${tCommitted - tParsed}ms total=${tCommitted - tStart}ms`,
  );

  await runPostCommitFanOut(opts, result.insertedIds, tCommitted);

  return result;
}
