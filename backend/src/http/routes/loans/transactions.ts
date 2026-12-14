import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { db } from '../../../db/client.js';
import { accounts, loanTransactions, loans, transactions } from '../../../db/schema.js';
import { userId } from '../../plugins/auth.js';
import { parseId, pgError } from '../../../lib/http.js';
import { rankCandidates, type ScheduleRow } from '../../../domain/loans/engine/index.js';
import { CANDIDATE_WINDOW_DAYS } from '../../../domain/loans/engine/match.js';
import {
  listLinks,
  matchOf,
  scheduleOf,
  suggest,
  toInstalment,
  unlinkedDebits,
} from '../../../domain/loans/links.js';
import type { LoanRow } from '../../../domain/loans/record.js';
import { AssociateBody, CandidatesQuery, LinkBody, LinkParams, MatchRuleBody } from './schemas.js';

const CANDIDATE_LIMIT = 20;

function bad(reply: FastifyReply, issues: unknown) {
  return reply.code(400).send({ error: 'invalid input', issues });
}

// Loads the caller's loan for a link route and checks it can carry links.
// Sends the 400/404/422 reply itself and returns null when it must stop.
async function loadLinkable(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<{ uid: number; row: LoanRow; schedule: ScheduleRow[] } | null> {
  const uid = userId(req);
  const id = parseId(req, reply);
  if (id === null) return null;
  const [row] = await db.select().from(loans).where(and(eq(loans.id, id), eq(loans.userId, uid)));
  if (!row) {
    reply.code(404).send({ error: 'not found' });
    return null;
  }
  if (row.isSimulation) {
    reply.code(400).send({ error: 'a simulation has no transactions' });
    return null;
  }
  const schedule = scheduleOf(row);
  if (!schedule) {
    reply.code(422).send({ error: 'invalid loan' });
    return null;
  }
  return { uid, row, schedule };
}

async function ownsAccount(uid: number, accountId: number): Promise<boolean> {
  const [a] = await db.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.id, accountId), eq(accounts.userId, uid)));
  return !!a;
}

async function ownsTransaction(uid: number, transactionId: number): Promise<boolean> {
  const [t] = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(and(eq(transactions.id, transactionId), eq(transactions.userId, uid)));
  return !!t;
}

function shiftDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function registerTransactions(app: FastifyInstance): void {
  app.get('/api/loans/:id/transactions', async (req, reply) => {
    const uid = userId(req);
    const id = parseId(req, reply);
    if (id === null) return;
    const [row] = await db.select().from(loans).where(and(eq(loans.id, id), eq(loans.userId, uid)));
    if (!row) return reply.code(404).send({ error: 'not found' });
    return { match: matchOf(row), links: await listLinks(row.id) };
  });

  app.post('/api/loans/:id/transactions/suggest', async (req, reply) => {
    const ctx = await loadLinkable(req, reply);
    if (!ctx) return reply;
    const body = MatchRuleBody.safeParse(req.body);
    if (!body.success) return bad(reply, body.error.issues);
    if (!(await ownsAccount(ctx.uid, body.data.accountId))) return reply.code(404).send({ error: 'not found' });
    return { suggestions: await suggest(ctx.uid, ctx.row.id, ctx.schedule, body.data) };
  });

  // Saves the rule and links the pairs the user confirmed. A pair that no
  // longer fits (debit or instalment linked meanwhile, unknown date, debit
  // of another user) is skipped; the reply is the resulting state.
  app.post('/api/loans/:id/transactions/associate', async (req, reply) => {
    const ctx = await loadLinkable(req, reply);
    if (!ctx) return reply;
    const body = AssociateBody.safeParse(req.body);
    if (!body.success) return bad(reply, body.error.issues);
    const { accountId, keyword, links } = body.data;
    if (!(await ownsAccount(ctx.uid, accountId))) return reply.code(404).send({ error: 'not found' });
    const dates = new Set(ctx.schedule.map((r) => r.date));
    await db.transaction(async (tx) => {
      await tx
        .update(loans)
        .set({ matchAccountId: accountId, matchKeyword: keyword, updatedAt: new Date() })
        .where(eq(loans.id, ctx.row.id));
      for (const p of links) {
        if (!dates.has(p.instalmentDate)) continue;
        const [owned] = await tx
          .select({ id: transactions.id })
          .from(transactions)
          .where(and(eq(transactions.id, p.transactionId), eq(transactions.userId, ctx.uid)));
        if (!owned) continue;
        await tx
          .insert(loanTransactions)
          .values({ loanId: ctx.row.id, transactionId: p.transactionId, instalmentDate: p.instalmentDate, source: 'auto' })
          .onConflictDoNothing();
      }
    });
    return { match: { accountId, keyword }, links: await listLinks(ctx.row.id) };
  });

  app.get('/api/loans/:id/transactions/candidates', async (req, reply) => {
    const ctx = await loadLinkable(req, reply);
    if (!ctx) return reply;
    const q = CandidatesQuery.safeParse(req.query);
    if (!q.success) return bad(reply, q.error.issues);
    const row = ctx.schedule.find((r) => r.date === q.data.instalmentDate);
    if (!row) return reply.code(400).send({ error: 'not an instalment date' });
    const pool = await unlinkedDebits(ctx.uid, {
      from: shiftDays(row.date, -CANDIDATE_WINDOW_DAYS),
      to: shiftDays(row.date, CANDIDATE_WINDOW_DAYS),
    });
    return { candidates: rankCandidates(toInstalment(row), pool, CANDIDATE_LIMIT) };
  });

  app.post('/api/loans/:id/transactions', async (req, reply) => {
    const ctx = await loadLinkable(req, reply);
    if (!ctx) return reply;
    const body = LinkBody.safeParse(req.body);
    if (!body.success) return bad(reply, body.error.issues);
    const { instalmentDate, transactionId } = body.data;
    if (!ctx.schedule.some((r) => r.date === instalmentDate)) {
      return reply.code(400).send({ error: 'not an instalment date' });
    }
    if (!(await ownsTransaction(ctx.uid, transactionId))) return reply.code(404).send({ error: 'not found' });
    try {
      await db.insert(loanTransactions).values({ loanId: ctx.row.id, transactionId, instalmentDate, source: 'manual' });
    } catch (err) {
      if (pgError(err)?.code === '23505') return reply.code(409).send({ error: 'already linked' });
      throw err;
    }
    const link = (await listLinks(ctx.row.id)).find((l) => l.transaction.id === transactionId);
    return reply.code(201).send({ link });
  });

  app.delete('/api/loans/:id/transactions/:transactionId', async (req, reply) => {
    const uid = userId(req);
    const p = LinkParams.safeParse(req.params);
    if (!p.success) return reply.code(400).send({ error: 'invalid id' });
    const [row] = await db.select({ id: loans.id }).from(loans).where(and(eq(loans.id, p.data.id), eq(loans.userId, uid)));
    if (!row) return reply.code(404).send({ error: 'not found' });
    const [deleted] = await db
      .delete(loanTransactions)
      .where(and(eq(loanTransactions.loanId, row.id), eq(loanTransactions.transactionId, p.data.transactionId)))
      .returning({ id: loanTransactions.transactionId });
    if (!deleted) return reply.code(404).send({ error: 'not found' });
    return { ok: true };
  });
}
