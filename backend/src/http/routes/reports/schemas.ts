import { z } from 'zod';
import { realIsoDate } from '../../../lib/dates.js';

// Comma-separated list of positive ints, e.g. "1,3,7". Empty string is
// rejected so callers don't smuggle an unfiltered request through the
// multi-account path. Duplicates are preserved but the SQL IN clause makes
// them idempotent.
const AccountIdsCsv = z
  .string()
  .regex(/^\d+(,\d+)*$/, 'must be a comma-separated list of positive integers')
  .transform((s) => s.split(',').map((n) => Number(n)))
  .refine((arr) => arr.every((n) => Number.isInteger(n) && n > 0), {
    message: 'each id must be a positive integer',
  });

export const RangeQuery = z.object({
  fromDate: realIsoDate.optional(),
  toDate: realIsoDate.optional(),
  granularity: z.enum(['day', 'month']).default('day'),
  // Optional per-account filter. Applied to the categories report so the
  // Dashboard donut can follow the currently-scoped account. Not applied to
  // the other endpoints in this file — they aggregate across accounts by
  // design.
  accountId: z.coerce.number().int().positive().optional(),
  // Multi-account variant: when present, takes precedence over accountId.
  // Used by the Dashboard's "All available accounts" scope to aggregate over
  // the subset whose lock has elapsed.
  accountIds: AccountIdsCsv.optional(),
});

// Years 0000-0999 are refused: Date.UTC maps 0..99 to 1900..1999 (year=0050
// reported 1950), and the six-period history window would reach back past
// year 0 into dates Postgres can't parse.
const notBefore1000 = (s: string) => Number(s.slice(0, 4)) >= 1000;

export const BudgetQuery = z.object({
  period: z.enum(['monthly', 'yearly']).default('monthly'),
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'must be YYYY-MM')
    .refine(notBefore1000, 'year must be 1000 or later')
    .optional(),
  year: z
    .string()
    .regex(/^\d{4}$/, 'must be YYYY')
    .refine(notBefore1000, 'year must be 1000 or later')
    .optional(),
  accountId: z.coerce.number().int().positive().optional(),
});
