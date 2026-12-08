import type { FastifyInstance } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { db } from '../../../db/client.js';
import { transactions } from '../../../db/schema.js';
import { userId } from '../../plugins/auth.js';
import { attachmentPathsOf, unlinkAttachmentFiles } from '../../../domain/attachments/orphans.js';
import { parseId } from './helpers.js';

// Delete a single transaction. If the row is half of a linked internal
// transfer pair, also unlink the mirror leg so it doesn't silently become
// an "invisible" orphan (transfer_group_id IS NULL filters in the
// aggregates would otherwise hide it).
export function registerDelete(app: FastifyInstance): void {
  app.delete('/api/transactions/:id', async (req, reply) => {
    const id = parseId(req, reply);
    if (id === null) return;

    const uid = userId(req);
    const [existing] = await db
      .select({ id: transactions.id, transferGroupId: transactions.transferGroupId })
      .from(transactions)
      .where(and(eq(transactions.id, id), eq(transactions.userId, uid)));
    if (!existing) return reply.code(404).send({ error: 'not found' });

    // The unlink + delete run inside one DB transaction (mirroring bulk.ts)
    // so a crash between the two statements can't leave the mirror leg
    // permanently unlinked while the row survives.
    const orphaned = await db.transaction(async (tx) => {
      const paths = await attachmentPathsOf(tx, uid, eq(transactions.id, id));
      if (existing.transferGroupId) {
        await tx
          .update(transactions)
          .set({ transferGroupId: null })
          .where(and(eq(transactions.transferGroupId, existing.transferGroupId), eq(transactions.userId, uid)));
      }
      await tx.delete(transactions).where(and(eq(transactions.id, id), eq(transactions.userId, uid)));
      return paths;
    });
    await unlinkAttachmentFiles(orphaned, req.log);
    return { ok: true };
  });
}
