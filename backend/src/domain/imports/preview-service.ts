import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { transactions } from '../../db/schema.js';
import { parseOfx, type ParsedTransaction } from './ofx-parser.js';
import { parseFrenchCsv } from './csv-parser.js';
import { parseCamt } from './camt-parser.js';
import { parseQif } from './qif-parser.js';
import { parseBai2 } from './bai2-parser.js';
import { parseMt940 } from './mt940-parser.js';
import { parseXlsx } from './xlsx-parser.js';
import { normalizeLabel } from './normalize.js';
import { computeDedupKeys } from './dedup.js';
import { findFuzzyMatches, type FuzzyCandidate } from '../dedup/fuzzy-match.js';
import { assertOwnedAccount } from '../ownership.js';
import { assertParsedRows } from './parsed-rows-guard.js';

const DEDUP_LOOKUP_CHUNK = 5_000;

export type PreviewFormat = 'ofx' | 'csv' | 'camt' | 'qif' | 'mt940' | 'xlsx' | 'bai2';

export interface PreviewRow {
  date: string;
  amount: string;
  rawLabel: string;
  memo: string | null;
}

export interface FuzzyDuplicatePreviewRow {
  row: PreviewRow;
  parsedIndex: number;
  matches: Array<{
    txId: number;
    date: string;
    amount: string;
    rawLabel: string;
  }>;
}

export interface PreviewResult {
  filename: string;
  format: PreviewFormat;
  accountId: number;
  totalRows: number;
  newRows: PreviewRow[];
  duplicateRows: PreviewRow[];
  fuzzyDuplicateRows: FuzzyDuplicatePreviewRow[];
}

function parse(buf: Buffer, format: Exclude<PreviewFormat, 'xlsx'>): ParsedTransaction[] {
  if (format === 'ofx') return parseOfx(buf);
  if (format === 'csv') return parseFrenchCsv(buf);
  if (format === 'qif') return parseQif(buf);
  if (format === 'mt940') return parseMt940(buf);
  if (format === 'bai2') return parseBai2(buf);
  return parseCamt(buf);
}

// ExcelJS is async-only, so xlsx is handled here and the sync parsers via parse().
async function parseAsync(buf: Buffer, format: PreviewFormat): Promise<ParsedTransaction[]> {
  if (format === 'xlsx') return parseXlsx(buf);
  return parse(buf, format);
}

export async function previewImport(opts: {
  filename: string;
  accountId: number;
  userId: number;
  format: PreviewFormat;
  buffer: Buffer;
}): Promise<PreviewResult> {
  // Without this, the dedup lookup below (keyed by account_id alone) tells
  // the caller which rows another user's account already holds.
  await assertOwnedAccount(opts.userId, opts.accountId);
  const parsed = await parseAsync(opts.buffer, opts.format);
  assertParsedRows(parsed);
  if (parsed.length === 0) {
    return {
      filename: opts.filename,
      format: opts.format,
      accountId: opts.accountId,
      totalRows: 0,
      newRows: [],
      duplicateRows: [],
      fuzzyDuplicateRows: [],
    };
  }

  // Numbered over the whole file, exactly like runImport, so the n-th
  // identical row previews against the same key it will be stored under.
  const keys = computeDedupKeys(parsed.map((p) => ({
    accountId: opts.accountId,
    date: p.date,
    amount: p.amount,
    normalizedLabel: normalizeLabel(p.rawLabel),
    fitid: p.fitid,
  })));
  const withKeys = parsed.map((p, i) => ({
    row: {
      date: p.date,
      amount: p.amount,
      rawLabel: p.rawLabel,
      memo: p.memo,
    } satisfies PreviewRow,
    dedupKey: keys[i]!,
  }));

  // One bind parameter per key: chunk the lookup so it stays far below
  // Postgres's 65,535-parameter ceiling whatever the file size.
  const allKeys = withKeys.map((w) => w.dedupKey);
  const existing: Array<{ id: number; dedupKey: string }> = [];
  for (let start = 0; start < allKeys.length; start += DEDUP_LOOKUP_CHUNK) {
    existing.push(...await db
      .select({ id: transactions.id, dedupKey: transactions.dedupKey })
      .from(transactions)
      .where(and(
        eq(transactions.accountId, opts.accountId),
        eq(transactions.userId, opts.userId),
        inArray(transactions.dedupKey, allKeys.slice(start, start + DEDUP_LOOKUP_CHUNK)),
      )));
  }
  const seen = new Set(existing.map((r) => r.dedupKey));
  const exactMatchedIds = new Set(existing.map((r) => r.id));

  // Partition parsed rows against the hard dedup key first.
  const duplicateRows: PreviewRow[] = [];
  const newParsedIndices: number[] = [];
  const newFuzzyInput: FuzzyCandidate[] = [];
  for (let i = 0; i < withKeys.length; i++) {
    const w = withKeys[i]!;
    if (seen.has(w.dedupKey)) {
      duplicateRows.push(w.row);
      continue;
    }
    newParsedIndices.push(i);
    newFuzzyInput.push({
      date: w.row.date,
      amount: w.row.amount,
      rawLabel: w.row.rawLabel,
      normalizedLabel: normalizeLabel(w.row.rawLabel),
    });
  }

  const fuzzyMap = await findFuzzyMatches({
    accountId: opts.accountId,
    userId: opts.userId,
    incoming: newFuzzyInput,
    excludeTxIds: exactMatchedIds,
  });

  const newRows: PreviewRow[] = [];
  const fuzzyDuplicateRows: FuzzyDuplicatePreviewRow[] = [];
  for (let idx = 0; idx < newFuzzyInput.length; idx++) {
    const parsedIndex = newParsedIndices[idx]!;
    const row = withKeys[parsedIndex]!.row;
    const matches = fuzzyMap.get(idx);
    if (!matches || matches.length === 0) {
      newRows.push(row);
      continue;
    }
    fuzzyDuplicateRows.push({
      row,
      parsedIndex,
      matches: matches.slice(0, 3).map((m) => ({
        txId: m.candidate.txId!,
        date: m.candidate.date,
        amount: m.candidate.amount,
        rawLabel: m.candidate.rawLabel,
      })),
    });
  }

  return {
    filename: opts.filename,
    format: opts.format,
    accountId: opts.accountId,
    totalRows: parsed.length,
    newRows,
    duplicateRows,
    fuzzyDuplicateRows,
  };
}
