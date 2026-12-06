import { and, eq, gt } from 'drizzle-orm';
import { db } from '../../../db/client.js';
import { accounts, categories, pdfImportDrafts, transactions } from '../../../db/schema.js';
import { buildV5Sections, loadV5Rows } from '../../../domain/backup/dump-v5.js';
import type { BackupDump } from './schema.js';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// A restore never clears an area the dump does not carry.
//
// Some areas only belong to the user (user_settings, fx_rates,
// envelope_month_holds): the wipe simply leaves them alone when the dump has
// no section for them (see WipeScope in wipe.ts).
//
// The others hang off the accounts, categories or transactions the restore
// replaces, through cascading FKs: envelope assignments and envelope settings
// (category), recurring series and their transaction links (category,
// transactions), PDF statement templates and parked PDF imports (account).
// They cannot survive the wipe in place, so when the dump lacks them (any
// pre-v5 dump, and pdf_import_drafts always, since they are never dumped)
// they are read here, before the wipe, in the dump's own natural-key form,
// and restored afterwards like any dump section: re-attached by account name,
// category (name, parent) and, for series links, (account name, dedupKey) of
// the dump's transactions. A row whose account or category is gone from the
// dump is skipped and counted, exactly as for a dump row.

export type ParkedDraft = {
  account: string;
  row: Omit<typeof pdfImportDrafts.$inferSelect, 'accountId'>;
};

export type CarryOver = {
  envelopeAssignments?: NonNullable<BackupDump['envelopeAssignments']>;
  envelopeCategorySettings?: NonNullable<BackupDump['envelopeCategorySettings']>;
  recurringSeries?: NonNullable<BackupDump['recurringSeries']>;
  pdfStatementTemplates?: NonNullable<BackupDump['pdfStatementTemplates']>;
  pdfImportDrafts: ParkedDraft[];
};

const txKey = (account: string, dedupKey: string) => `${account}\u0000${dedupKey}`;

export async function snapshotCarryOver(tx: Tx, uid: number, dump: BackupDump): Promise<CarryOver> {
  const accs = await tx
    .select({ id: accounts.id, name: accounts.name })
    .from(accounts)
    .where(eq(accounts.userId, uid));
  const accountNameById = new Map(accs.map((a) => [a.id, a.name]));

  // Unexpired drafts only: an expired one is garbage the sweeper would drop.
  const drafts = await tx
    .select()
    .from(pdfImportDrafts)
    .where(and(eq(pdfImportDrafts.userId, uid), gt(pdfImportDrafts.expiresAt, new Date())));
  const pdfDrafts: ParkedDraft[] = [];
  for (const { accountId, ...row } of drafts) {
    const account = accountNameById.get(accountId);
    if (account !== undefined) pdfDrafts.push({ account, row });
  }
  const carry: CarryOver = { pdfImportDrafts: pdfDrafts };

  const missing = {
    envelopeAssignments: dump.envelopeAssignments === undefined,
    envelopeCategorySettings: dump.envelopeCategorySettings === undefined,
    recurringSeries: dump.recurringSeries === undefined,
    pdfStatementTemplates: dump.pdfStatementTemplates === undefined,
  };
  if (!Object.values(missing).some(Boolean)) return carry;

  const cats = await tx.select().from(categories).where(eq(categories.userId, uid));
  // Series links are the only reason to read transactions; skip that when the
  // dump brings its own series.
  const txs = missing.recurringSeries
    ? await tx
        .select({ id: transactions.id, accountId: transactions.accountId, dedupKey: transactions.dedupKey })
        .from(transactions)
        .where(eq(transactions.userId, uid))
    : [];
  const rows = await loadV5Rows(uid, tx);

  const categoryById = new Map(cats.map((c) => [c.id, c]));
  const categoryParentName = (catId: number | null): string | null => {
    if (catId == null) return null;
    const c = categoryById.get(catId);
    if (!c || c.parentId == null) return null;
    return categoryById.get(c.parentId)?.name ?? null;
  };
  const { sections } = buildV5Sections(rows, {
    accs,
    txs,
    categoryById,
    accountById: new Map(accs.map((a) => [a.id, a])),
    categoryParentName,
  });

  if (missing.envelopeAssignments) carry.envelopeAssignments = sections.envelopeAssignments;
  if (missing.envelopeCategorySettings) carry.envelopeCategorySettings = sections.envelopeCategorySettings;
  if (missing.pdfStatementTemplates) carry.pdfStatementTemplates = sections.pdfStatementTemplates;
  if (missing.recurringSeries) {
    // buildV5Sections indexes links into `txs` (the pre-wipe rows); move them
    // onto the incoming dump's `transactions` array, which is what the restore
    // resolves against. A transaction the dump does not carry drops its link.
    const dumpIndexByKey = new Map(dump.transactions.map((t, i) => [txKey(t.account, t.dedupKey), i]));
    carry.recurringSeries = sections.recurringSeries.map((s) => ({
      ...s,
      transactions: s.transactions
        .map((i) => {
          const old = txs[i];
          const account = old ? accountNameById.get(old.accountId) : undefined;
          return account === undefined ? undefined : dumpIndexByKey.get(txKey(account, old!.dedupKey));
        })
        .filter((i): i is number => i !== undefined)
        .sort((a, b) => a - b),
    }));
  }
  return carry;
}

// Re-inserts the parked PDF imports under their account's new id, keeping
// their ids so an import the user had open still finalizes. Returns what it
// re-inserted and what it skipped because the dump dropped the account.
export async function restoreParkedDrafts(
  tx: Tx,
  uid: number,
  drafts: ParkedDraft[],
  accountIdByName: Map<string, number>,
): Promise<{ inserted: number; skipped: number }> {
  let inserted = 0;
  let skipped = 0;
  for (const d of drafts) {
    const accountId = accountIdByName.get(d.account);
    if (accountId === undefined) { skipped++; continue; }
    await tx.insert(pdfImportDrafts).values({ ...d.row, userId: uid, accountId });
    inserted++;
  }
  return { inserted, skipped };
}
