import { createHash } from 'node:crypto';

export interface DedupInput {
  accountId: number;
  date: string;           // YYYY-MM-DD
  amount: string;         // signed decimal string e.g. "-25.30"
  normalizedLabel: string;
  fitid?: string | null;
}

// FITID is the bank-provided unique transaction id (when present in an OFX
// file). If the bank provides one we trust it — it survives label edits, time
// zones, etc. Otherwise we hash a tuple that's stable across re-imports.
//
// Without a FITID, two real transactions can share the whole tuple (two
// coffees at the same price on the same day). The key therefore carries an
// occurrence number: the n-th identical row of one file / statement /
// manual entry gets `#n`. Re-importing the same file yields the same
// numbers, so idempotency holds, and the second coffee is no longer dropped.
//
//   hash2:<sha256("<sha1 hex of account|date|amount|label>|#<n>")>
//
// The sha1 inner hash is the pre-2026-11 `hash:<hex>` key. Building on it
// lets migration 0050 (and backup restore) upgrade every stored key from
// the key alone — rows edited since import keep their original identity.
// The prefix tells at a glance how a row was deduped.

function legacyHex(t: DedupInput): string {
  const material = `${t.accountId}|${t.date}|${t.amount}|${t.normalizedLabel}`;
  return createHash('sha1').update(material).digest('hex');
}

function hashKey(legacy: string, occurrence: number): string {
  return `hash2:${createHash('sha256').update(`${legacy}|#${occurrence}`).digest('hex')}`;
}

function fitidKey(t: DedupInput): string | null {
  return t.fitid && t.fitid.trim() ? `fitid:${t.fitid.trim()}` : null;
}

// Key for one row. `occurrence` is 1-based; ignored when the row has a FITID.
export function computeDedupKey(t: DedupInput, occurrence = 1): string {
  if (!Number.isInteger(occurrence) || occurrence < 1) throw new Error(`invalid dedup occurrence ${occurrence}`);
  return fitidKey(t) ?? hashKey(legacyHex(t), occurrence);
}

// Keys for a whole file / statement, in order: identical FITID-less rows get
// #1, #2, … in the order they appear. Callers must pass every parsed row
// (before user skips) so preview, import and reconcile number alike.
export function computeDedupKeys(rows: readonly DedupInput[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((t) => {
    const fitid = fitidKey(t);
    if (fitid) return fitid;
    const legacy = legacyHex(t);
    const n = (seen.get(legacy) ?? 0) + 1;
    seen.set(legacy, n);
    return hashKey(legacy, n);
  });
}

// Candidate keys #1..#max for one row, used by manual "add anyway" to pick
// the first free occurrence. A FITID row has a single candidate.
export function dedupKeyCandidates(t: DedupInput, max: number): string[] {
  const fitid = fitidKey(t);
  if (fitid) return [fitid];
  const legacy = legacyHex(t);
  return Array.from({ length: max }, (_, i) => hashKey(legacy, i + 1));
}

// A stored row, as the account merge re-keys it.
export interface RekeyRow {
  id: number;
  date: string;
  amount: string;
  normalizedLabel: string;
  fitid: string | null;
  dedupKey: string;
}

// Highest occurrence searched when recovering a row's #n from its stored key.
// Same bound as manual "add anyway" (transactions/create.ts).
const MAX_RECOVERED_OCCURRENCE = 100;

// New dedup keys for rows moving from one account to another (account
// merge). A `hash2:` key hashes the account id, so a moved row would keep
// its source identity and a re-import into the target would duplicate it.
//
// Each row keeps its occurrence #n, recovered by matching its stored key
// against the source-account candidates. A row edited since import no
// longer matches its own fields: it is keyed from its current fields at
// the first free occurrence, after every recovered row has its slot. A key
// already in `taken` (the target's rows) is bumped to the next free #n.
// `fitid:` keys do not depend on the account and are left alone.
//
// Returns id -> new key, only for the rows whose key changes.
export function rekeyForAccount(
  rows: readonly RekeyRow[],
  fromAccountId: number,
  toAccountId: number,
  taken: ReadonlySet<string>,
): Map<number, string> {
  const used = new Set(taken);
  const recovered: Array<{ row: RekeyRow; n: number }> = [];
  const unrecovered: RekeyRow[] = [];
  for (const row of rows) {
    if (row.dedupKey.startsWith('fitid:')) continue;
    const legacy = legacyHex({ ...row, accountId: fromAccountId });
    let n = 0;
    for (let i = 1; i <= MAX_RECOVERED_OCCURRENCE; i++) {
      if (hashKey(legacy, i) === row.dedupKey) { n = i; break; }
    }
    if (n > 0) recovered.push({ row, n });
    else unrecovered.push(row);
  }

  const out = new Map<number, string>();
  const assign = (row: RekeyRow, from: number) => {
    const legacy = legacyHex({ ...row, accountId: toAccountId });
    let n = from;
    let key = hashKey(legacy, n);
    while (used.has(key)) key = hashKey(legacy, ++n);
    used.add(key);
    out.set(row.id, key);
  };
  for (const { row, n } of recovered) assign(row, n);
  for (const row of unrecovered) assign(row, 1);
  return out;
}

// Upgrades a pre-2026-11 `hash:<sha1 hex>` key (old backups, attachment
// archives) to the current scheme as occurrence #1. Same mapping as
// migration 0050. Any other key is returned unchanged.
export function upgradeLegacyDedupKey(key: string): string {
  const m = /^hash:([0-9a-f]{40})$/.exec(key);
  return m ? hashKey(m[1]!, 1) : key;
}
