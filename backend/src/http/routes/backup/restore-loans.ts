import { and, eq } from 'drizzle-orm';
import { db } from '../../../db/client.js';
import { loanTransactions, loans } from '../../../db/schema.js';
import { toColumns } from '../../../domain/loans/record.js';
import type { BackupDump } from './schema.js';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const LINK_CHUNK = 500;

// Two passes so the self-referencing FK can never trip on row order:
// insert every loan with source_loan_id NULL, then re-link simulations to
// their source by name. The matching rule's account is resolved by name and
// each instalment link by its transaction's dump index; a rule or link
// whose account or transaction did not restore is dropped. Returns the
// inserted count.
export async function restoreLoans(
  tx: Tx,
  uid: number,
  dumpLoans: NonNullable<BackupDump['loans']>,
  accountIdByName: Map<string, number>,
  txIdByDumpIndex: Map<number, number>,
): Promise<number> {
  if (dumpLoans.length === 0) return 0;
  const inserted = await tx
    .insert(loans)
    .values(dumpLoans.map((l) => {
      const { sourceLoan, createdAt, updatedAt, match, transactions, ...rest } = l;
      void sourceLoan; // re-linked in the second pass below
      void transactions; // links inserted once the loan ids are known
      const matchAccountId = match ? (accountIdByName.get(match.account) ?? null) : null;
      return {
        ...toColumns(rest),
        userId: uid,
        sourceLoanId: null,
        matchAccountId,
        matchKeyword: matchAccountId !== null ? match!.keyword : null,
        ...(createdAt ? { createdAt: new Date(createdAt) } : {}),
        ...(updatedAt ? { updatedAt: new Date(updatedAt) } : {}),
      };
    }))
    .returning({ id: loans.id, name: loans.name });
  const idByName = new Map(inserted.map((r) => [r.name, r.id]));
  for (const l of dumpLoans) {
    if (l.sourceLoan === null) continue;
    const sourceId = idByName.get(l.sourceLoan);
    const selfId = idByName.get(l.name);
    if (sourceId === undefined || selfId === undefined) continue;
    await tx
      .update(loans)
      .set({ sourceLoanId: sourceId })
      .where(and(eq(loans.id, selfId), eq(loans.userId, uid)));
  }
  const links: Array<typeof loanTransactions.$inferInsert> = [];
  for (const l of dumpLoans) {
    const loanId = idByName.get(l.name);
    if (loanId === undefined || l.isSimulation) continue;
    for (const link of l.transactions ?? []) {
      const transactionId = txIdByDumpIndex.get(link.tx);
      if (transactionId === undefined) continue;
      links.push({ loanId, transactionId, instalmentDate: link.instalmentDate, source: link.source });
    }
  }
  for (let i = 0; i < links.length; i += LINK_CHUNK) {
    await tx.insert(loanTransactions).values(links.slice(i, i + LINK_CHUNK)).onConflictDoNothing();
  }
  return inserted.length;
}
