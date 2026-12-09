import { and, eq, type SQL } from 'drizzle-orm';
import type { db } from '../../db/client.js';
import { transactionAttachments, transactions } from '../../db/schema.js';
import { unlinkAttachment } from './storage.js';

// Deleting a transaction cascades its transaction_attachments rows, but the
// files under DATA_DIR/attachments stay behind. Every delete path therefore
// reads the stored paths it is about to orphan inside its DB transaction,
// then unlinks them once that transaction has committed: a rollback keeps
// both the rows and the files.

type Executor = Pick<typeof db, 'select'>;

// Stored paths of the caller's attachments hanging off the transactions that
// `where` (a condition on `transactions`) selects. Run it inside the delete's
// DB transaction, before the delete.
export async function attachmentPathsOf(
  exec: Executor,
  uid: number,
  where: SQL | undefined,
): Promise<string[]> {
  const rows = await exec
    .select({ storedPath: transactionAttachments.storedPath })
    .from(transactionAttachments)
    .innerJoin(transactions, eq(transactionAttachments.transactionId, transactions.id))
    .where(and(eq(transactionAttachments.userId, uid), where));
  return rows.map((r) => r.storedPath);
}

interface WarnLogger {
  warn(obj: object, msg: string): void;
}

// Best effort, after commit: the rows are already gone, so a failed unlink is
// logged and never fails the request. Empty paths belong to upload
// reservations that never got a file.
export async function unlinkAttachmentFiles(
  paths: readonly string[],
  log?: WarnLogger,
): Promise<void> {
  for (const p of paths) {
    if (p === '') continue;
    try {
      await unlinkAttachment(p);
    } catch (err) {
      log?.warn({ err, storedPath: p }, 'attachment file unlink failed');
    }
  }
}
