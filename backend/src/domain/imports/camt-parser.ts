import type { ParsedTransaction } from './ofx-parser.js';
import { assertSingleAccount, type FileAccount } from './single-account-guard.js';

// ISO 20022 bank-to-customer statements. CAMT.053 = end-of-day statement,
// CAMT.052 = intraday report. Same <Ntry> shape in both; the only difference
// is the wrapper (BkToCstmrStmt/Stmt vs BkToCstmrAcctRpt/Rpt), which this
// parser doesn't need to distinguish — iterating <Ntry> blocks covers both.
// Sign convention matches bank-sync-core.ts: the indicator carries the
// direction, applied to the magnitude so a pre-signed DBIT never flips
// positive.
//
// Reversals (<RvslInd>true</RvslInd>): ISO 20022 makes CdtDbtInd the
// direction of the reversal itself, and that is the default reading. Some
// banks (the German DK "Storno" convention) keep the original entry's
// direction instead. When a statement's opening and closing booked balances
// reconcile only with its reversals flipped, they are flipped.

const CAMT_NS_RE = /urn:iso:std:iso:20022:tech:xsd:camt\.05[23]\./;

export function parseCamt(buf: Buffer): ParsedTransaction[] {
  const raw = buf.toString('utf-8');
  if (!CAMT_NS_RE.test(raw)) {
    throw new Error('unsupported XML: not a CAMT.053/052 document');
  }
  // Strip namespace prefixes on element names so a bank emitting
  // <ns2:Ntry> reaches the same extraction as one emitting <Ntry>. Only tag
  // names are touched; xmlns=/xmlns: attributes and text content are untouched.
  const xml = raw.replace(/<(\/?)[\w.-]+:/g, '<$1');

  const statements = [...xml.matchAll(/<(Stmt|Rpt)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/g)].map((m) => m[2] ?? '');
  assertSingleAccount(statements.map(statementAccount));
  const out: ParsedTransaction[] = [];
  for (const stmt of statements.length > 0 ? statements : [xml]) {
    out.push(...parseStatement(stmt));
  }
  return out;
}

// The statement's own <Acct>. Entries are cut first: the counterparty and
// related accounts inside them are not the statement's.
function statementAccount(xml: string): FileAccount | null {
  const acct = xml.replace(/<Ntry>[\s\S]*?<\/Ntry>/g, '').match(/<Acct(?:\s[^>]*)?>([\s\S]*?)<\/Acct>/)?.[1];
  if (!acct) return null;
  const id = extractTag(acct, 'IBAN') ?? extractTagInParent(acct, 'Othr', 'Id');
  if (!id) return null;
  const label = [id, extractTag(acct, 'Ccy')].filter(Boolean).join(' ');
  return { key: label, label };
}

interface ParsedEntry {
  tx: ParsedTransaction;
  reversal: boolean;
}

function parseStatement(xml: string): ParsedTransaction[] {
  const entries: ParsedEntry[] = [];
  for (const m of xml.matchAll(/<Ntry>([\s\S]*?)<\/Ntry>/g)) {
    const entry = parseEntry(m[1] ?? '');
    if (entry) entries.push(entry);
  }
  if (entries.some((e) => e.reversal) && reversalsKeepOriginalDirection(xml, entries)) {
    for (const e of entries) {
      if (e.reversal) e.tx = { ...e.tx, amount: (-Number(e.tx.amount)).toFixed(2) };
    }
  }
  return entries.map((e) => e.tx);
}

function toCents(amount: string): number {
  return Math.round(Number(amount) * 100);
}

// Signed balance in cents for the first <Bal> whose type code is in `codes`.
function balanceCents(xml: string, codes: readonly string[]): number | null {
  for (const m of xml.matchAll(/<Bal(?:\s[^>]*)?>([\s\S]*?)<\/Bal>/g)) {
    const block = m[1] ?? '';
    const code = extractTagInParent(block, 'CdOrPrtry', 'Cd');
    if (!code || !codes.includes(code)) continue;
    const amt = Number(extractTag(block, 'Amt'));
    if (!Number.isFinite(amt)) return null;
    const cents = Math.round(Math.abs(amt) * 100);
    return extractTag(block, 'CdtDbtInd') === 'DBIT' ? -cents : cents;
  }
  return null;
}

// True only when the balances disagree with the ISO reading and agree with
// the flipped one; without both balances the ISO reading stands.
function reversalsKeepOriginalDirection(xml: string, entries: readonly ParsedEntry[]): boolean {
  const opening = balanceCents(xml, ['OPBD', 'PRCD']);
  const closing = balanceCents(xml, ['CLBD']);
  if (opening === null || closing === null) return false;
  const delta = closing - opening;
  let iso = 0;
  let flipped = 0;
  for (const e of entries) {
    const c = toCents(e.tx.amount);
    iso += c;
    flipped += e.reversal ? -c : c;
  }
  return iso !== delta && flipped === delta;
}

function parseEntry(block: string): ParsedEntry | null {
  // Only booked entries land in the ledger; PDNG rows change amount, date,
  // or vanish entirely before booking. Missing <Sts> is treated as BOOK
  // because some banks omit the tag on statements that are booked by nature.
  // camt.05x.001.08+ wraps the status as <Sts><Cd>BOOK</Cd></Sts>; older
  // versions carry it as plain text.
  const stsBlock = block.match(/<Sts(?:\s[^>]*)?>([\s\S]*?)<\/Sts>/);
  const sts = stsBlock ? (extractTag(stsBlock[1] ?? '', 'Cd') ?? extractText(stsBlock[1] ?? '')) : null;
  if (sts && sts !== 'BOOK') return null;

  const amtRaw = extractTag(block, 'Amt');
  const cdi = extractTag(block, 'CdtDbtInd');
  if (!amtRaw || !cdi) return null;
  const rawNum = Number(amtRaw);
  if (!Number.isFinite(rawNum)) return null;
  const magnitude = Math.abs(rawNum);
  const signed = cdi === 'DBIT' ? -magnitude : cdi === 'CRDT' ? magnitude : rawNum;

  const bookDt =
    extractTagInParent(block, 'BookgDt', 'Dt') ??
    extractTagInParent(block, 'BookgDt', 'DtTm');
  const valDt =
    extractTagInParent(block, 'ValDt', 'Dt') ??
    extractTagInParent(block, 'ValDt', 'DtTm');
  const rawDate = bookDt ?? valDt;
  if (!rawDate) return null;
  const date = rawDate.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;

  const ustrdFragments = [...block.matchAll(new RegExp(`<Ustrd>(${TEXT})</Ustrd>`, 'g'))]
    .map((m) => decodeXmlText(m[1] ?? '').trim())
    .filter((s) => s.length > 0);
  const remittance = ustrdFragments.join(' ');
  // The counterparty is whoever is on the other side of the movement: on a
  // DBIT (money leaving) it's the creditor; on a CRDT (money arriving) it's
  // the debtor.
  const counterparty =
    cdi === 'DBIT'
      ? extractTagInParent(block, 'Cdtr', 'Nm')
      : extractTagInParent(block, 'Dbtr', 'Nm');
  const rawLabel = firstNonEmpty(remittance, counterparty) ?? 'Transaction';
  const memo = counterparty && counterparty !== rawLabel ? counterparty : null;

  const fitid =
    extractTag(block, 'AcctSvcrRef') ??
    extractTag(block, 'EndToEndId') ??
    extractTag(block, 'NtryRef');

  return {
    tx: {
      date,
      amount: signed.toFixed(2),
      rawLabel,
      memo,
      fitid,
    },
    reversal: extractTag(block, 'RvslInd')?.toLowerCase() === 'true',
  };
}

// Element text: anything up to the next tag, with CDATA sections allowed.
const TEXT = '(?:[^<]|<!\\[CDATA\\[[\\s\\S]*?\\]\\]>)*';

const NAMED_ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };

// Single pass so CDATA content is taken literally and an escaped "&amp;lt;"
// decodes to "&lt;", not "<".
function decodeXmlText(s: string): string {
  return s.replace(
    /<!\[CDATA\[([\s\S]*?)\]\]>|&(#x[0-9a-f]+|#\d+|lt|gt|quot|apos|amp);/gi,
    (m, cdata: string | undefined, ent: string | undefined) => {
      if (cdata !== undefined) return cdata;
      const e = ent!.toLowerCase();
      if (e.startsWith('#x')) return safeCodePoint(parseInt(e.slice(2), 16));
      if (e.startsWith('#')) return safeCodePoint(Number(e.slice(1)));
      return NAMED_ENTITIES[e] ?? m;
    },
  );
}

function safeCodePoint(n: number): string {
  return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
}

function extractText(raw: string): string | null {
  const v = decodeXmlText(raw).trim();
  return v || null;
}

function extractTag(xml: string, tag: string): string | null {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>(${TEXT})</${tag}>`);
  const m = xml.match(re);
  if (!m) return null;
  return extractText(m[1] ?? '');
}

function extractTagInParent(xml: string, parent: string, child: string): string | null {
  const parentRe = new RegExp(`<${parent}(?:\\s[^>]*)?>([\\s\\S]*?)</${parent}>`);
  const parentM = xml.match(parentRe);
  if (!parentM) return null;
  return extractTag(parentM[1] ?? '', child);
}

function firstNonEmpty(...values: Array<string | null | undefined>): string | null {
  for (const v of values) {
    const t = v?.trim();
    if (t) return t;
  }
  return null;
}
