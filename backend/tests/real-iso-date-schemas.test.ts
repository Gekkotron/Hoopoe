// Every request schema that takes a calendar date must refuse impossible
// days (2026-13-45, 2026-02-30) itself. A bare YYYY-MM-DD regex lets them
// through to Postgres, which answers "date/time field value out of range"
// and the route used to return 500 instead of 400.
import { describe, it, expect } from 'vitest';
import type { z } from 'zod';
import * as tx from '../src/http/routes/transactions/schemas.js';
import * as goals from '../src/http/routes/goals/schemas.js';
import * as loans from '../src/http/routes/loans/schemas.js';
import * as fx from '../src/http/routes/fx-rates.js';
import * as accounts from '../src/http/routes/accounts/schemas.js';
import * as reports from '../src/http/routes/reports/schemas.js';
import { BackupBody } from '../src/http/routes/backup/schema.js';

const IMPOSSIBLE = ['2026-13-45', '2026-02-30'];

// The schema must flag the date field itself as "not a real calendar date",
// whatever else is missing from the object.
function flagsDate(schema: z.ZodType, input: Record<string, unknown>, path: string): boolean {
  const r = schema.safeParse(input);
  if (r.success) return false;
  return r.error.issues.some((i) => i.path.join('.') === path && /real calendar date/.test(i.message));
}

const cases: Array<[string, z.ZodType, string, (d: string) => Record<string, unknown>]> = [
  ['transactions CreateBody.date', tx.CreateBody, 'date', (d) => ({ date: d })],
  ['transactions PatchBody.date', tx.PatchBody, 'date', (d) => ({ date: d })],
  ['transactions ListQuery.fromDate', tx.ListQuery, 'fromDate', (d) => ({ fromDate: d })],
  ['transactions ListQuery.toDate', tx.ListQuery, 'toDate', (d) => ({ toDate: d })],
  ['goals CreateGoalBody.targetDate', goals.CreateGoalBody, 'targetDate', (d) => ({ targetDate: d })],
  ['goals CreateEventBody.eventDate', goals.CreateEventBody, 'eventDate', (d) => ({ eventDate: d })],
  ['loans LoanTermsBody.startDate', loans.LoanTermsBody, 'startDate', (d) => ({ startDate: d })],
  ['loans AsOfQuery.asOf', loans.AsOfQuery, 'asOf', (d) => ({ asOf: d })],
  ['fx-rates CreateBody.effectiveFrom', fx.CreateBody, 'effectiveFrom', (d) => ({ effectiveFrom: d })],
  ['fx-rates PatchBody.effectiveFrom', fx.PatchBody, 'effectiveFrom', (d) => ({ effectiveFrom: d })],
  ['accounts CreateBody.openingDate', accounts.CreateBody, 'openingDate', (d) => ({ openingDate: d })],
  ['accounts CreateBody.closedAt', accounts.CreateBody, 'closedAt', (d) => ({ closedAt: d })],
  ['accounts ValuationBody.date', accounts.ValuationBody, 'date', (d) => ({ date: d })],
  ['reports RangeQuery.fromDate', reports.RangeQuery, 'fromDate', (d) => ({ fromDate: d })],
  ['backup transactions[].date', BackupBody, 'transactions.0.date', (d) => ({ transactions: [{ date: d }] })],
  ['backup accounts[].openingDate', BackupBody, 'accounts.0.openingDate', (d) => ({ accounts: [{ openingDate: d }] })],
  ['backup balanceCheckpoints[].checkpointDate', BackupBody, 'balanceCheckpoints.0.checkpointDate', (d) => ({ balanceCheckpoints: [{ checkpointDate: d }] })],
];

describe('date fields reject impossible calendar days', () => {
  for (const [name, schema, path, build] of cases) {
    it(name, () => {
      for (const d of IMPOSSIBLE) expect(flagsDate(schema, build(d), path), `${name} with ${d}`).toBe(true);
      expect(flagsDate(schema, build('2024-02-29'), path), `${name} with a leap day`).toBe(false);
    });
  }
});
