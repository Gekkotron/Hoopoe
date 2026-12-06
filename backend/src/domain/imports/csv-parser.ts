import { parse } from 'csv-parse/sync';
import iconv from 'iconv-lite';
import type { ParsedTransaction } from './ofx-parser.js';
import { parseFrenchDate, parseFrenchAmount, parseAmountAuto } from './french-numerics.js';

// French banks export CSV with:
//   - separator ';'  (because the decimal is ',')
//   - decimal ','
//   - dates JJ/MM/AAAA
// Column names vary by bank. We try a list of common header names and require
// at least: a date column, a label column, and either a signed Montant column
// or a Débit + Crédit pair.

export const DATE_HEADERS = ['date', 'date operation', 'date opération', 'date comptable', 'date valeur', 'date de l\'operation', "date de l'opération"];
export const LABEL_HEADERS = ['libelle', 'libellé', 'libelle operation', 'libellé opération', 'description', 'details', 'détails', 'communication'];
export const AMOUNT_HEADERS = ['montant', 'amount', 'mouvement'];
export const DEBIT_HEADERS = ['debit', 'débit'];
export const CREDIT_HEADERS = ['credit', 'crédit'];
export const MEMO_HEADERS = ['notes', 'memo', 'commentaire', 'remarque'];

export function strip(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim();
}

export function findHeader(headers: string[], candidates: string[]): string | null {
  const stripped = headers.map((h) => ({ raw: h, norm: strip(h) }));
  for (const c of candidates) {
    const cn = strip(c);
    const hit = stripped.find((h) => h.norm === cn);
    if (hit) return hit.raw;
  }
  return null;
}

function decodeBuffer(buf: Buffer): string {
  // Quickly sniff between UTF-8 and Windows-1252 by trying to decode as UTF-8
  // strictly; if it fails (mojibake characters), fall back.
  const utf8 = buf.toString('utf8');
  // Heuristic: if there's the replacement char or stray 0xC2 in places we
  // wouldn't expect, treat as latin1. Very crude but good enough.
  if (utf8.includes('�')) {
    return iconv.decode(buf, 'windows-1252');
  }
  return utf8;
}

export function parseFrenchCsv(buf: Buffer): ParsedTransaction[] {
  const text = decodeBuffer(buf);

  // Try ';' first (the French convention). If that yields a single column, retry with ','.
  // Track which delimiter succeeded — the amount parser depends on it because
  // a comma-delimited file typically uses '.' as the decimal separator, while
  // the semicolon-delimited (French) convention uses ','.
  let rows: Record<string, string>[];
  let delimiter: ';' | ',' = ';';
  try {
    rows = parse(text, {
      delimiter: ';',
      columns: true,
      trim: true,
      skip_empty_lines: true,
      relax_column_count: true,
      bom: true,
    });
    if (!rows.length || Object.keys(rows[0]!).length < 2) throw new Error('too few columns');
  } catch {
    delimiter = ',';
    rows = parse(text, {
      delimiter: ',',
      columns: true,
      trim: true,
      skip_empty_lines: true,
      relax_column_count: true,
      bom: true,
    });
  }

  if (!rows.length) return [];

  // Semicolon path is French-first (a lone ',' is always the decimal point,
  // "950.00" still reads as 950.00). Comma path auto-detects per value and
  // reads "1,234" as thousands, as a US-style export would mean it.
  const parseAmount = delimiter === ',' ? parseAmountAuto : parseFrenchAmount;

  const headers = Object.keys(rows[0]!);
  const dateCol = findHeader(headers, DATE_HEADERS);
  const labelCol = findHeader(headers, LABEL_HEADERS);
  const memoCol = findHeader(headers, MEMO_HEADERS);
  const amountCol = findHeader(headers, AMOUNT_HEADERS);
  const debitCol = findHeader(headers, DEBIT_HEADERS);
  const creditCol = findHeader(headers, CREDIT_HEADERS);

  if (!dateCol || !labelCol) {
    throw new Error(
      `CSV: missing required column. Found headers: ${headers.join(', ')}. Need a date column and a label column.`,
    );
  }
  if (!amountCol && !(debitCol || creditCol)) {
    throw new Error(
      `CSV: missing amount column. Need either "Montant" or a Débit/Crédit pair. Found: ${headers.join(', ')}`,
    );
  }

  const out: ParsedTransaction[] = [];
  for (const row of rows) {
    const dateRaw = row[dateCol];
    const labelRaw = row[labelCol];
    if (!dateRaw || !labelRaw) continue;

    let amount: string;
    if (amountCol) {
      amount = parseAmount(row[amountCol] ?? '');
    } else {
      const d = debitCol ? row[debitCol] : '';
      const c = creditCol ? row[creditCol] : '';
      // Some banks fill the unused side with "0,00" instead of leaving it
      // blank; a zero debit must not shadow the credit on the same row.
      const debit = d && d.trim() ? parseAmount(d) : '';
      if (debit !== '' && Number(debit) !== 0) {
        amount = debit.startsWith('-') ? debit : `-${debit}`;
      } else {
        const credit = c && c.trim() ? parseAmount(c) : '';
        amount = credit !== '' ? credit : debit;
      }
    }
    // A blank amount cell (carried-forward balance rows, footers) is not a
    // transaction; an empty string would fail the NUMERIC insert and abort
    // the whole file.
    if (amount === '') continue;

    out.push({
      date: parseFrenchDate(dateRaw),
      amount,
      rawLabel: labelRaw.trim(),
      memo: memoCol ? (row[memoCol]?.trim() || null) : null,
      fitid: null,
    });
  }

  return out;
}
