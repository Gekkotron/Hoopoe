import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { db } from '../../../db/client.js';
import { transactions } from '../../../db/schema.js';
import { userId } from '../../plugins/auth.js';
import { ListQuery } from './schemas.js';
import { hydrateAttachmentCounts, hydrateSplits, parseId } from './helpers.js';
import { buildListWhere } from './filters.js';
import { runningBalancesFor } from './running-balance.js';

export function registerList(app: FastifyInstance): void {
  app.get('/api/transactions', async (req, reply) => {
    const uid = userId(req);
    const parsed = ListQuery.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid query', issues: parsed.error.issues });
    }
    const q = parsed.data;

    const where = buildListWhere(uid, q);
    const whereExpr = where.length > 0 ? and(...where) : undefined;
    const dir = q.order === 'asc' ? asc : desc;
    const orderCol =
      q.sort === 'amount' ? transactions.amount :
      q.sort === 'label'  ? transactions.normalizedLabel :
                            transactions.date;

    const rows = await db
      .select()
      .from(transactions)
      .where(whereExpr)
      .orderBy(dir(orderCol), dir(transactions.id))
      .limit(q.limit)
      .offset(q.offset);

    const countRows = await db
      .select({ total: sql<number>`COUNT(*)::int` })
      .from(transactions)
      .where(whereExpr);
    const total = countRows[0]?.total ?? 0;

    // Running balance: only computed when the view is scoped to one account
    // (the only case the UI can display it). Postgres accumulates the
    // account's history with a window function and returns the page's rows
    // only; see runningBalancesFor for the basis (same as currentBalance).
    const balanceById = q.accountId
      ? await runningBalancesFor(uid, q.accountId, rows.map((r) => r.id))
      : null;

    const withBalance = balanceById
      ? rows.map((r) => ({ ...r, runningBalance: balanceById.get(r.id) }))
      : rows;

    const hydrated = await hydrateSplits(withBalance);
    const withCounts = await hydrateAttachmentCounts(hydrated);
    return {
      transactions: withCounts,
      pagination: { total, limit: q.limit, offset: q.offset },
    };
  });

  app.get('/api/transactions/:id', async (req, reply) => {
    const uid = userId(req);
    const id = parseId(req, reply);
    if (id === null) return;
    const [row] = await db
      .select()
      .from(transactions)
      .where(and(eq(transactions.id, id), eq(transactions.userId, uid)));
    if (!row) return reply.code(404).send({ error: 'not found' });
    const [hydrated] = await hydrateSplits([row]);
    const [withCount] = await hydrateAttachmentCounts([hydrated!]);
    return { transaction: withCount };
  });
}
