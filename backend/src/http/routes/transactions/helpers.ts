import { inArray, sql } from 'drizzle-orm';
import { db } from '../../../db/client.js';
import { transactionAttachments, transactionSplits } from '../../../db/schema.js';

export { pgError, parseId } from '../../../lib/http.js';

// Amount-search widening: "19" → [19.00, 19.99] (finds 19.72),
// "55.5" → [55.50, 55.59] (finds 55.57), "19.72" → [19.72, 19.72] (exact).
// Callers combine with a sign-agnostic OR so both credit and debit match.
// The needle may carry a leading `-`, which is stripped by the caller.
export function buildAmountRange(unsignedNeedle: string): { lo: string; hi: string } {
  const [intPart, fracPart = ''] = unsignedNeedle.split('.');
  const missing = 2 - fracPart.length;
  const lo = `${intPart}.${fracPart}${'0'.repeat(missing)}`;
  const hi = `${intPart}.${fracPart}${'9'.repeat(missing)}`;
  return { lo, hi };
}

/**
 * Attach `splits: TransactionSplit[]` to each row. Batched single query on
 * `transaction_splits.transaction_id IN (...)`; empty array when the parent
 * has no splits.
 *
 * INVARIANT: callers MUST filter `rows` by the caller's `userId` before
 * hydration. This helper does NOT re-filter by user_id — it trusts that the
 * incoming `rows` are already scoped to the caller. Adding a new caller that
 * passes unscoped rows would leak splits across users.
 */
export async function hydrateSplits<T extends { id: number }>(rows: T[]): Promise<Array<T & { splits: Array<{
  id: number; transactionId: number; categoryId: number | null; amount: string; memo: string | null;
}> }>> {
  if (rows.length === 0) return rows.map((r) => ({ ...r, splits: [] }));
  const ids = rows.map((r) => r.id);
  const splits = await db
    .select()
    .from(transactionSplits)
    .where(inArray(transactionSplits.transactionId, ids));
  const byTx = new Map<number, Array<typeof splits[number]>>();
  for (const s of splits) {
    const arr = byTx.get(s.transactionId) ?? [];
    arr.push(s);
    byTx.set(s.transactionId, arr);
  }
  return rows.map((r) => ({
    ...r,
    splits: (byTx.get(r.id) ?? []).map((s) => ({
      id: s.id,
      transactionId: s.transactionId,
      categoryId: s.categoryId,
      amount: s.amount,
      memo: s.memo,
    })),
  }));
}

/**
 * Attach `attachmentCount: number` to each row via one batched aggregate
 * query on `transaction_attachments.transaction_id IN (...)`. Zero-cost for
 * rows with no attachments — they get `0` explicitly rather than `undefined`
 * so the frontend can rely on a numeric field.
 *
 * INVARIANT (same as hydrateSplits): callers MUST scope `rows` to the
 * caller's userId first. Attachments carry their own user_id but this
 * helper trusts the incoming ids are already ownership-checked.
 */
export async function hydrateAttachmentCounts<T extends { id: number }>(
  rows: T[],
): Promise<Array<T & { attachmentCount: number }>> {
  if (rows.length === 0) return rows.map((r) => ({ ...r, attachmentCount: 0 }));
  const ids = rows.map((r) => r.id);
  const counts = await db
    .select({
      transactionId: transactionAttachments.transactionId,
      count: sql<number>`COUNT(*)::int`,
    })
    .from(transactionAttachments)
    .where(inArray(transactionAttachments.transactionId, ids))
    .groupBy(transactionAttachments.transactionId);
  const byTx = new Map<number, number>();
  for (const c of counts) byTx.set(Number(c.transactionId), Number(c.count));
  return rows.map((r) => ({ ...r, attachmentCount: byTx.get(r.id) ?? 0 }));
}

// Escapes LIKE's wildcards (`%`, `_`) and its escape character (`\`) so a
// user-typed string matches literally. Pair with `ESCAPE '\'`.
export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, '\\$&');
}
