import { z } from 'zod';
import { realIsoDate } from '../../../lib/dates.js';

const decimal = z
  .string()
  .regex(/^-?\d{1,12}(\.\d{1,2})?$/, 'must be a decimal with up to 12 integer and 2 fraction digits');

const positiveDecimal = decimal.refine(
  (v) => Number(v) > 0,
  'must be strictly positive',
);

const nonZeroDecimal = decimal.refine(
  (v) => Number(v) !== 0,
  'must be non-zero',
);

const color = z
  .string()
  .regex(/^#[0-9a-fA-F]{3,8}$/, 'must be a hex color like #RRGGBB or #RRGGBBAA');

export const CreateGoalBody = z.object({
  accountId: z.number().int().positive(),
  name: z.string().trim().min(1).max(128),
  targetAmount: positiveDecimal,
  targetDate: realIsoDate.nullable().optional(),
  color: color.nullable().optional(),
});

export const UpdateGoalBody = z
  .object({
    name: z.string().trim().min(1).max(128),
    targetAmount: positiveDecimal,
    targetDate: realIsoDate.nullable(),
    color: color.nullable(),
  })
  .partial();

export const CreateEventBody = z.object({
  amount: nonZeroDecimal,
  eventDate: realIsoDate,
  note: z.string().max(500).nullable().optional(),
});

export const UpdateEventBody = z
  .object({
    amount: nonZeroDecimal,
    eventDate: realIsoDate,
    note: z.string().max(500).nullable(),
  })
  .partial();

export const ListQuery = z.object({
  includeClosed: z
    .union([z.literal('0'), z.literal('1'), z.literal('true'), z.literal('false')])
    .optional(),
});

export const EventsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  before: z.coerce.number().int().positive().optional(),
});
