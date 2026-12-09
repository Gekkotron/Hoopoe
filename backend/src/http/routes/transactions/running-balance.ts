import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { db } from '../../../db/client.js';
import { accounts, transactions } from '../../../db/schema.js';

/**
 * Running balance of ONE account, for the given transaction ids only.
 *
 * Same basis as `currentBalance` (see accounts.ts / reports.ts):
 * opening_balance + Σ amounts of the account's transactions dated on or after
 * its opening_date, accumulated in (date asc, id asc) order up to and
 * including each row. Postgres sums the history with a window function and
 * returns only the requested rows, so the page never pulls the account's
 * history into Node. The sum stays in `numeric`, so it is exact, and comes
 * back as a 2-dp string ("115.50").
 *
 * Keyed by tx id, so the list's filters and sort never change a row's value.
 * Ids from another account, from before opening_date, or not owned by `uid`
 * get no entry.
 */
export async function runningBalancesFor(
  uid: number,
  accountId: number,
  ids: number[],
): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (ids.length === 0) return out;

  const history = db
    .select({
      id: transactions.id,
      balance: sql<string>`(${accounts.openingBalance} + SUM(${transactions.amount}) OVER (
        ORDER BY ${transactions.date}, ${transactions.id}
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
      ))::text`.as('balance'),
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(and(
      eq(transactions.userId, uid),
      eq(transactions.accountId, accountId),
      eq(accounts.userId, uid),
      gte(transactions.date, accounts.openingDate),
    ))
    .as('history');

  const rows = await db
    .select({ id: history.id, balance: history.balance })
    .from(history)
    .where(inArray(history.id, ids));
  for (const r of rows) out.set(r.id, r.balance);
  return out;
}
