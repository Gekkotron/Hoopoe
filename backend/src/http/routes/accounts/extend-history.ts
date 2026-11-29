import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../../db/client.js';
import { userId } from '../../plugins/auth.js';
import { parseId } from './helpers.js';

const Body = z.object({ dryRun: z.boolean().optional() }).strict();

interface Preview {
  previousOpeningDate: string;
  previousOpeningBalance: string;
  openingDate: string;
  openingBalance: string;
  transactionCount: number;
}

// Fix for an opening date set too late (typically: account created at
// today's balance, older statements imported afterwards). Every balance,
// running-balance and timeseries query ignores transactions dated before
// opening_date, so that history never shows up.
//
// Moves opening_date back to the earliest transaction and lowers
// opening_balance by the sum of the transactions that become counted:
//   new_opening_balance = old_opening_balance - Σ(t.amount, t.date < old_opening_date)
// The balance at the old opening date and today's balance are unchanged,
// so the operation is lossless. If the user never imported some period in
// between, the older balances are shifted by that period's net amount;
// balance checkpoints in that range show the drift.
//
// Not automatic (import only auto-heals a today-or-future opening date):
// deleting a wrongly imported file after the shift would change today's
// balance, so the user confirms it, with a dry-run preview first.
export function registerExtendHistory(app: FastifyInstance): void {
  app.post('/api/accounts/:id/extend-history', async (req, reply) => {
    const uid = userId(req);
    const id = parseId(req, reply);
    if (id === null) return;
    const parsed = Body.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid input', issues: parsed.error.issues });
    }

    const result = await db.transaction(async (tx) => {
      const acctRows = await tx.execute<{
        opening_date: string; opening_balance: string; lock_years: number | null;
      }>(sql`
        SELECT to_char(opening_date, 'YYYY-MM-DD') AS opening_date,
               opening_balance::text AS opening_balance,
               lock_years
          FROM accounts
         WHERE id = ${id} AND user_id = ${uid}
         FOR UPDATE
      `);
      const acct = acctRows.rows[0];
      if (!acct) return { code: 404 as const, body: { error: 'not found' } };
      // Lock periods run from opening_date, so moving it would unlock the
      // money early. Those accounts keep their date; the user edits it by hand.
      if (acct.lock_years !== null) {
        return { code: 409 as const, body: { error: 'locked account: edit its opening date manually' } };
      }

      const pre = await tx.execute<{ earliest: string | null; n: number; new_balance: string }>(sql`
        SELECT to_char(MIN(t.date), 'YYYY-MM-DD') AS earliest,
               COUNT(*)::int AS n,
               (${acct.opening_balance}::numeric - COALESCE(SUM(t.amount), 0))::text AS new_balance
          FROM transactions t
         WHERE t.account_id = ${id} AND t.user_id = ${uid}
           AND t.date < ${acct.opening_date}::date
      `);
      const row = pre.rows[0];
      if (!row?.earliest || row.n === 0) {
        return { code: 409 as const, body: { error: 'no transactions before the opening date' } };
      }
      const preview: Preview = {
        previousOpeningDate: acct.opening_date,
        previousOpeningBalance: acct.opening_balance,
        openingDate: row.earliest,
        openingBalance: row.new_balance,
        transactionCount: row.n,
      };
      if (parsed.data.dryRun) return { code: 200 as const, body: { preview } };

      await tx.execute(sql`
        UPDATE accounts
           SET opening_date = ${preview.openingDate}::date,
               opening_balance = ${preview.openingBalance}::numeric
         WHERE id = ${id} AND user_id = ${uid}
      `);
      return { code: 200 as const, body: { preview, applied: true } };
    });

    return reply.code(result.code).send(result.body);
  });
}
