import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import type { EarlyRepayment, FinalPeriod, FixedPeriod } from '../domain/loans/engine/types.js';

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const categoryKindEnum = pgEnum('category_kind', [
  'expense',
  'income',
  'transfer',
  'neutral',
]);

export const signConstraintEnum = pgEnum('sign_constraint', [
  'positive',
  'negative',
  'any',
]);

export const matchModeEnum = pgEnum('match_mode', ['word', 'substring', 'regex']);

export const categorySourceEnum = pgEnum('category_source', [
  'manual',
  'auto',
  'default',
  'llm',
]);

export const importFormatEnum = pgEnum('import_format', ['ofx', 'csv', 'pdf', 'bank-sync', 'camt', 'qif', 'mt940', 'xlsx', 'bai2']);

export const recurringStatusEnum = pgEnum('recurring_status', [
  'detected',
  'confirmed',
  'dismissed',
]);

export const recurringEssentialnessEnum = pgEnum('recurring_essentialness', [
  'essential',
  'discretionary',
]);

// ---------------------------------------------------------------------------
// users  —  single-user auth (login basique, self-hosted)
// ---------------------------------------------------------------------------

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  username: text('username').notNull().unique('users_username_key'),
  passwordHash: text('password_hash').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// user_totp — optional RFC 6238 TOTP second factor (migration 0041).
// secret_ciphertext is a base64-encoded AES-256-GCM envelope under a
// SESSION_SECRET-derived key, with user_id bound as AAD (see
// domain/auth/totp-crypto.ts). enabled_at is NULL while enrolment is
// pending; a confirm flip it to now(). Deleting the row disables 2FA.
// See docs/superpowers/specs/2026-09-11-totp-2fa-design.md.
// ---------------------------------------------------------------------------

export const userTotp = pgTable('user_totp', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  secretCiphertext: text('secret_ciphertext').notNull(),
  enabledAt: timestamp('enabled_at', { withTimezone: true }),
  // RFC 6238 §5.2 replay defense (migration 0043). Highest TOTP counter
  // previously accepted for this user (floor(unixSec/30) at the matched
  // ±windowSlop offset). Every verify accepts only when the code's counter
  // strictly exceeds this value; the accepting UPDATE writes it back.
  lastUsedCounter: integer('last_used_counter').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// One-shot recovery codes, argon2id-hashed at rest. A successful /verify
// with a recovery code sets used_at in the same transaction that clears
// session.totpPending — no double-spend under a connection retry.
export const userTotpRecoveryCodes = pgTable(
  'user_totp_recovery_codes',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    idxUserUnused: index('user_totp_recovery_codes_user_unused_idx').on(t.userId),
  }),
);

// ---------------------------------------------------------------------------
// accounts  —  one row per bank account (current, savings, etc.)
//
// opening_balance + opening_date are mandatory: every reported balance is
// computed as opening_balance + SUM(amount WHERE date >= opening_date).
// Multi-currency: each account has its own `currency`; per-currency aggregates
// are complemented by a `consolidated` block driven by the fx_rates table
// (see backend/src/domain/fx/).
// ---------------------------------------------------------------------------

export const accounts = pgTable(
  'accounts',
  {
    id: serial('id').primaryKey(),
    // NOT NULL since migration 0007 (multi-user).
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    type: text('type').notNull(),
    currency: varchar('currency', { length: 3 }).notNull().default('EUR'),
    openingBalance: numeric('opening_balance', { precision: 14, scale: 2 })
      .notNull()
      .default('0'),
    openingDate: date('opening_date').notNull(),
    // User-controlled display order. Lower values appear first; name is the
    // tie-breaker when several rows share the same display_order.
    displayOrder: integer('display_order').notNull().default(0),
    // Optional lock period in years. If set, opening_balance and any
    // transaction without its own lock_years are considered "blocked" until
    // opening_date + lock_years — Dashboard uses this to split "available"
    // vs "blocked" totals. Purely a reporting hint; no hard constraint.
    lockYears: integer('lock_years'),
    // Nullable closing date. Non-null = account displayed with a "closed"
    // badge; balance math and bank sync are unaffected (see migration 0044).
    closedAt: date('closed_at'),
    // Optional manual IBAN (migration 0045). The accounts list query
    // returns COALESCE(synced bca.iban, this column); the backend refuses
    // updates to this field whenever a synced IBAN exists on the mapped
    // bank_connection_accounts row.
    iban: text('iban'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    uqUserName: uniqueIndex('accounts_user_name_idx').on(t.userId, t.name),
    idxUser: index('accounts_user_idx').on(t.userId),
    idxDisplayOrder: index('accounts_display_order_idx').on(t.displayOrder),
  }),
);

// Map "compte_courant.ofx" → account id. Multiple patterns per account, ranked
// by `priority` (highest first).
export const accountFilenamePatterns = pgTable('account_filename_patterns', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  pattern: text('pattern').notNull(),
  accountId: integer('account_id')
    .notNull()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  priority: integer('priority').notNull().default(0),
});

// ---------------------------------------------------------------------------
// categories  —  `kind` powers the sign guard: an income rule won't fire on a
// negative amount, an expense rule won't fire on a positive one.
// One row with is_default=true (`Divers`) is the fallback bucket.
// ---------------------------------------------------------------------------

export const categories = pgTable(
  'categories',
  {
    id: serial('id').primaryKey(),
    // NOT NULL since migration 0007 (multi-user).
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: categoryKindEnum('kind').notNull(),
    color: varchar('color', { length: 9 }),
    // Optional single emoji shown before the name (migration 0053).
    emoji: varchar('emoji', { length: 32 }),
    parentId: integer('parent_id').references((): AnyPgColumn => categories.id, {
      onDelete: 'set null',
    }),
    isDefault: boolean('is_default').notNull().default(false),
    // Flags the category as "internal movement" (self-transfer). Aggregates
    // that already skip transactions.transfer_group_id IS NOT NULL now also
    // skip rows tagged with a flagged category — covers users who don't rely
    // on the auto mirror-leg detector and instead tag one side manually.
    isInternalTransfer: boolean('is_internal_transfer').notNull().default(false),
  },
  (t) => ({
    uqUserParentName: uniqueIndex('categories_user_parent_name_idx').on(
      t.userId,
      sql`COALESCE(${t.parentId}, 0)`,
      t.name,
    ),
  }),
);

// ---------------------------------------------------------------------------
// category_budgets  —  Spending-cap mode ("Plafonds"). Envelope-mode data lives in envelope_* tables.
// One recurring spending limit per expense category (migration 0015). Two partial unique indexes (migration 0021) enforce
// uniqueness on (user_id, category_id, period) for global budgets
// (account_id IS NULL) and (user_id, category_id, period, account_id) for
// per-account budgets.
// ---------------------------------------------------------------------------

export const categoryBudgets = pgTable(
  'category_budgets',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    categoryId: integer('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    monthlyLimit: numeric('monthly_limit', { precision: 14, scale: 2 }).notNull(),
    currency: varchar('currency', { length: 3 }).notNull().default('EUR'),
    // v2 additions (migration 0021):
    //  - `period` widens `monthlyLimit` from "monthly cap" to "period target".
    //    The DB column name and JSON key stay `monthly_limit` / `monthlyLimit`
    //    for backup/restore compatibility.
    //  - `accountId` NULL = global (all accounts); non-NULL = scoped.
    period: text('period').notNull().default('monthly'),
    accountId: integer('account_id').references(() => accounts.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    uqGlobal: uniqueIndex('category_budgets_global_uniq')
      .on(t.userId, t.categoryId, t.period)
      .where(sql`account_id IS NULL`),
    uqScoped: uniqueIndex('category_budgets_scoped_uniq')
      .on(t.userId, t.categoryId, t.period, t.accountId)
      .where(sql`account_id IS NOT NULL`),
    idxUser: index('category_budgets_user_idx').on(t.userId),
  }),
);

// ---------------------------------------------------------------------------
// envelope_assignments  —  per-month allocation per category. Under the
// envelope model, income is allocated forward one month at a time.
// ---------------------------------------------------------------------------

export const envelopeAssignments = pgTable(
  'envelope_assignments',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    categoryId: integer('category_id').notNull().references(() => categories.id, { onDelete: 'cascade' }),
    month: date('month').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    currency: varchar('currency', { length: 3 }).notNull().default('EUR'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    uniq: unique('envelope_assignments_user_id_category_id_month_key')
      .on(t.userId, t.categoryId, t.month),
    byUserMonth: index('envelope_assignments_user_month_idx')
      .on(t.userId, t.month),
  }),
);

// ---------------------------------------------------------------------------
// envelope_category_settings  —  per-envelope configuration: optional target
// and overspend policy. Row exists only when user configures something.
// ---------------------------------------------------------------------------

export const envelopeCategorySettings = pgTable(
  'envelope_category_settings',
  {
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    categoryId: integer('category_id').notNull().references(() => categories.id, { onDelete: 'cascade' }),
    targetAmount: numeric('target_amount', { precision: 14, scale: 2 }),
    targetDate: date('target_date'),
    targetKind: text('target_kind'),
    overspendPolicy: text('overspend_policy').notNull().default('rollover_negative'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.categoryId] }) }),
);

// ---------------------------------------------------------------------------
// envelope_month_holds  —  "hold for next month" buffer. A hold on month M
// deducts from month M's pool and releases into month M+1's pool.
// ---------------------------------------------------------------------------

export const envelopeMonthHolds = pgTable(
  'envelope_month_holds',
  {
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    month: date('month').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.userId, t.month] }) }),
);

// ---------------------------------------------------------------------------
// rules  —  rule engine. match_mode='word' is the default and prevents
// "paye" from matching "payweb"; matching is accent/case-insensitive thanks
// to an index on immutable_unaccent(lower(keyword)).
// ---------------------------------------------------------------------------

export const rules = pgTable(
  'rules',
  {
    id: serial('id').primaryKey(),
    // NOT NULL since migration 0007 (multi-user).
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    categoryId: integer('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    keyword: text('keyword').notNull(),
    signConstraint: signConstraintEnum('sign_constraint').notNull().default('any'),
    matchMode: matchModeEnum('match_mode').notNull().default('word'),
    priority: integer('priority').notNull().default(0),
    enabled: boolean('enabled').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    idxPriority: index('rules_priority_idx').on(t.priority),
    // Rule matching compares keywords accent- and case-insensitively.
    idxKeywordNorm: index('rules_keyword_norm_idx').on(
      sql`immutable_unaccent(lower(${t.keyword}))`,
    ),
  }),
);

// ---------------------------------------------------------------------------
// rule_splits — companion table (migration 0042). Presence of one or more
// rows for a rule flips the engine from single-category mode to split mode:
// each row becomes a transaction_splits row on match, with `percent` scaled
// against parent.amount. Percentages sum to exactly 100, enforced by a
// deferrable trigger (same pattern as transaction_splits_checksum from 0014).
// See docs/superpowers/specs/2026-09-16-rule-auto-splits-design.md.
// ---------------------------------------------------------------------------

export const ruleSplits = pgTable(
  'rule_splits',
  {
    id: serial('id').primaryKey(),
    ruleId: integer('rule_id')
      .notNull()
      .references(() => rules.id, { onDelete: 'cascade' }),
    categoryId: integer('category_id').references(() => categories.id, {
      onDelete: 'set null',
    }),
    percent: integer('percent').notNull(),
    position: integer('position').notNull().default(0),
  },
  (t) => ({
    idxRule: index('rule_splits_rule_idx').on(t.ruleId),
  }),
);

// ---------------------------------------------------------------------------
// file_imports  —  audit row per uploaded file. Lets the UI explain "this
// import inserted 0 transactions because every row was already in the DB".
// ---------------------------------------------------------------------------

export const fileImports = pgTable('file_imports', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  filename: text('filename').notNull(),
  accountId: integer('account_id')
    .notNull()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  format: importFormatEnum('format').notNull(),
  importedAt: timestamp('imported_at', { withTimezone: true }).notNull().defaultNow(),
  totalLines: integer('total_lines').notNull(),
  insertedCount: integer('inserted_count').notNull(),
  dedupSkipped: integer('dedup_skipped').notNull(),
  userSkipped: integer('user_skipped').notNull().default(0),
  // Closing balance printed on the statement + the date that balance is "as of".
  // Optional — set when the user reconciles the import against the bank's PDF.
  statedBalance: numeric('stated_balance', { precision: 14, scale: 2 }),
  statedBalanceDate: date('stated_balance_date'),
}, (t) => ({
  idxUser: index('file_imports_user_idx').on(t.userId),
}));

// ---------------------------------------------------------------------------
// transactions  —  one row per leg.
// An internal transfer is two rows (one per account) linked by
// `transfer_group_id`. This keeps per-account balances as a plain SUM(amount)
// and excludes transfers from expense/income aggregates via
// `WHERE transfer_group_id IS NULL`.
//
// `dedup_key` is FITID when present, else sha1(account|date|amount|normalized_label).
// UNIQUE(account_id, dedup_key) makes re-imports idempotent at the DB level.
// ---------------------------------------------------------------------------

export const transactions = pgTable(
  'transactions',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    // NOT NULL since migration 0007 (multi-user).
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'restrict' }),
    date: date('date').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    rawLabel: text('raw_label').notNull(),
    normalizedLabel: text('normalized_label').notNull(),
    memo: text('memo'),
    notes: text('notes'),
    fitid: text('fitid'),
    dedupKey: text('dedup_key').notNull(),
    categoryId: integer('category_id').references(() => categories.id, {
      onDelete: 'set null',
    }),
    categorySource: categorySourceEnum('category_source').notNull().default('auto'),
    // Independent of category_source: tracks the ventilation's origin so a
    // user who accepts an auto-emitted split then re-tags the parent's
    // primary category (a category_source='manual' bump) doesn't accidentally
    // lock the ventilation from re-emission. NULL = no splits on this row
    // (or splits were cleared). See migration 0042.
    splitsSource: categorySourceEnum('splits_source'),
    transferGroupId: uuid('transfer_group_id'),
    sourceFileId: integer('source_file_id').references(() => fileImports.id, {
      onDelete: 'set null',
    }),
    importedAt: timestamp('imported_at', { withTimezone: true }).notNull().defaultNow(),
    // True when the user has reviewed the row in the "Possibles doublons" panel
    // and confirmed it is NOT a duplicate of its same-date/same-amount neighbours.
    notDuplicate: boolean('not_duplicate').notNull().default(false),
    // Per-transaction lock override. Clocked from the transaction date (unlike
    // the account default which is clocked from opening_date). Null falls back
    // to the account's lock_years, and null there means no lock at all.
    lockYears: integer('lock_years'),
  },
  (t) => ({
    uqDedup: uniqueIndex('transactions_account_dedup_uq').on(t.accountId, t.dedupKey),
    idxAccountDate: index('transactions_account_date_idx').on(t.accountId, t.date),
    idxTransferGroup: index('transactions_transfer_group_idx').on(t.transferGroupId),
    idxCategory: index('transactions_category_idx').on(t.categoryId),
    // Also serves lookups on user_id alone (migration 0052).
    idxUserDate: index('transactions_user_date_idx').on(t.userId, t.date),
    // Accent/case-insensitive label lookups, and the trigram index behind
    // the Tri grouping's similarity search (see docs/contributors/database.md).
    idxNormalizedLabelNorm: index('transactions_normalized_label_norm_idx').on(
      sql`immutable_unaccent(lower(${t.normalizedLabel}))`,
    ),
    idxNormalizedLabelTrgm: index('transactions_normalized_label_trgm_idx')
      .using('gin', t.normalizedLabel.op('gin_trgm_ops')),
  }),
);

// ---------------------------------------------------------------------------
// pdf_statement_templates — one row per learned bank layout, keyed by
// content fingerprint (SHA-256 of PDF text items).
// ---------------------------------------------------------------------------

export const pdfStatementTemplates = pgTable(
  'pdf_statement_templates',
  {
    id: serial('id').primaryKey(),
    // Nullable for legacy rows from before migration 0007 — those stay around
    // but the per-user lookup won't pick them up.
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    fingerprint: text('fingerprint').notNull(),
    // Nullable for legacy rows created before migration 0006. The orchestrator
    // requires a non-null accountId match for the auto-apply path.
    accountId: integer('account_id').references(() => accounts.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    zones: jsonb('zones').notNull(),
    source: text('source').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    uqFingerprintAccount: uniqueIndex('pdf_statement_templates_fingerprint_account_idx')
      .on(t.fingerprint, t.accountId),
  }),
);

// ---------------------------------------------------------------------------
// pdf_import_drafts — parked uploads, expires after 24 hours.
// The user paints zones on the UI, which fires a POST to finalize the template.
// ---------------------------------------------------------------------------

export const pdfImportDrafts = pgTable(
  'pdf_import_drafts',
  {
    id: serial('id').primaryKey(),
    // NOT NULL since migration 0007 (multi-user).
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    pdfBytes: text('pdf_bytes').notNull(),
    textItems: jsonb('text_items').notNull(),
    fingerprint: text('fingerprint').notNull(),
    sourceKind: text('source_kind').notNull().default('pdf'),
    ocrStatus: text('ocr_status').notNull().default('not_needed'),
    ocrProgress: integer('ocr_progress').notNull().default(0),
    ocrTotal: integer('ocr_total').notNull().default(0),
    ocrError: text('ocr_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true })
      .notNull()
      .default(sql`now() + interval '24 hours'`),
  },
  (t) => ({
    idxExpires: index('pdf_import_drafts_expires_at_idx').on(t.expiresAt),
  }),
);

// ---------------------------------------------------------------------------
// balance_checkpoints — manual reconciliation markers per account.
// Displayed as diamonds on the Dashboard chart when a specific account is
// scoped; drifts against the computed cumulative render in an amber style.
// ---------------------------------------------------------------------------

export const balanceCheckpoints = pgTable(
  'balance_checkpoints',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    checkpointDate: date('checkpoint_date').notNull(),
    expectedAmount: numeric('expected_amount', { precision: 14, scale: 2 }).notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    uqAccountDate: unique('balance_checkpoints_account_date_uq').on(
      t.accountId,
      t.checkpointDate,
    ),
    idxAccount: index('balance_checkpoints_account_idx').on(t.accountId),
    idxUser: index('balance_checkpoints_user_idx').on(t.userId),
  }),
);

// ---------------------------------------------------------------------------
// user_settings — per-user configurable defaults. JSONB blob so adding
// future keys does not require a schema migration. The Zod schema at
// backend/src/domain/settings/schema.ts is the source of truth for shape.
// ---------------------------------------------------------------------------

export const userSettings = pgTable('user_settings', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  settings: jsonb('settings').notNull().default({}),
  dismissedTips: jsonb('dismissed_tips')
    .$type<Record<string, string>>()
    .notNull()
    .default({}),
  mcpEnabled: boolean('mcp_enabled').notNull().default(false),
  mcpKeyWrapped: text('mcp_key_wrapped'),
  mcpReadOnly: boolean('mcp_read_only').notNull().default(true),
  // Recent bankSyncHours changes, recorded by the writers that change the
  // hours; the bank-sync scheduler reads them (see recordScheduleChange).
  bankSyncHoursChanges: jsonb('bank_sync_hours_changes')
    .$type<Array<{ at: string; prevHours: number[]; floor?: true }>>()
    .notNull()
    .default([]),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// notifications — per-user in-app notifications (big transactions, low
// balance, exceeded envelopes, failed bank syncs, etc.). idempotency lets
// emitters upsert-guard against re-firing the same event.
// ---------------------------------------------------------------------------

export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    payload: jsonb('payload').notNull(),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    idempotency: text('idempotency').notNull(),
  },
  (t) => ({
    userCreatedIdx: index('notifications_user_created_idx').on(t.userId, t.createdAt.desc()),
    userIdempotencyUq: uniqueIndex('notifications_user_idempotency_uq').on(t.userId, t.idempotency),
  }),
);

// ---------------------------------------------------------------------------
// recurring_series — detected recurring transaction patterns (migration 0027).
// The detector groups a user's transactions by (fuzzy label similarity,
// cadence bucket, amount tolerance) and emits one row here per repeating
// pattern. Users can Confirm/Dismiss the detection and tag a series as
// essential vs discretionary; those decisions are preserved across
// regenerate runs.
// ---------------------------------------------------------------------------

export const recurringSeries = pgTable(
  'recurring_series',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    cadenceDays: integer('cadence_days').notNull(),
    avgAmount: numeric('avg_amount', { precision: 14, scale: 2 }).notNull(),
    amountStddev: numeric('amount_stddev', { precision: 14, scale: 2 })
      .notNull()
      .default('0'),
    categoryId: integer('category_id').references(() => categories.id, {
      onDelete: 'set null',
    }),
    firstSeenAt: date('first_seen_at').notNull(),
    lastSeenAt: date('last_seen_at').notNull(),
    nextDueAt: date('next_due_at').notNull(),
    status: recurringStatusEnum('status').notNull().default('detected'),
    essentialness: recurringEssentialnessEnum('essentialness'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    uqUserLabelCadence: unique('recurring_series_user_id_label_cadence_days_key').on(
      t.userId,
      t.label,
      t.cadenceDays,
    ),
    idxUserStatus: index('recurring_series_user_status_idx').on(t.userId, t.status),
    idxNextDue: index('recurring_series_next_due_idx').on(t.userId, t.nextDueAt),
  }),
);

// Join table: which transactions contributed to each series. Cascades
// both ways so a series drop or a transaction delete keeps the graph
// consistent without needing manual cleanup.
export const recurringSeriesTransactions = pgTable(
  'recurring_series_transactions',
  {
    seriesId: integer('series_id')
      .notNull()
      .references(() => recurringSeries.id, { onDelete: 'cascade' }),
    transactionId: bigint('transaction_id', { mode: 'number' })
      .notNull()
      .references(() => transactions.id, { onDelete: 'cascade' }),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.seriesId, t.transactionId] }),
    idxTx: index('recurring_series_transactions_tx_idx').on(t.transactionId),
  }),
);

// ---------------------------------------------------------------------------
// transaction_splits — ventilation of one transaction across N (>= 2)
// categories. Sum-of-amounts must equal parent.amount, enforced by a
// deferrable trigger installed in migration 0014. Ownership derived
// transitively via transaction_id (no user_id column needed).
// ---------------------------------------------------------------------------

export const transactionSplits = pgTable(
  'transaction_splits',
  {
    id: serial('id').primaryKey(),
    transactionId: bigint('transaction_id', { mode: 'number' })
      .notNull()
      .references(() => transactions.id, { onDelete: 'cascade' }),
    categoryId: integer('category_id').references(() => categories.id, {
      onDelete: 'set null',
    }),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    memo: text('memo'),
  },
  (t) => ({
    idxTx:  index('transaction_splits_tx_idx').on(t.transactionId),
    idxCat: index('transaction_splits_cat_idx').on(t.categoryId),
  }),
);

// ---------------------------------------------------------------------------
// transaction_attachments — persistent files (receipts, invoices) tied to a
// transaction (migration 0034). Bytes live on disk under
// DATA_DIR/attachments/<user_id>/<attachment_id>.bin; only the metadata +
// relative path sit in Postgres so pg_dump / PGlite bundles stay light. See
// backend/src/domain/attachments/storage.ts for the disk contract.
// ---------------------------------------------------------------------------

export const transactionAttachments = pgTable(
  'transaction_attachments',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    transactionId: bigint('transaction_id', { mode: 'number' })
      .notNull()
      .references(() => transactions.id, { onDelete: 'cascade' }),
    filename: text('filename').notNull(),
    mime: text('mime').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    storedPath: text('stored_path').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    idxTx: index('transaction_attachments_transaction_idx').on(t.transactionId),
    idxUser: index('transaction_attachments_user_idx').on(t.userId),
  }),
);

// ---------------------------------------------------------------------------
// bank_sync_credentials — per-user Enable Banking application credentials
// (migration 0028). One row per user: the application ID plus the RS256
// private key, AES-256-GCM-encrypted under a SESSION_SECRET-derived key
// (see domain/bank-sync/crypto.ts). The plaintext key never leaves the
// backend: no route returns it and no log line carries it.
// ---------------------------------------------------------------------------

export const bankSyncCredentials = pgTable('bank_sync_credentials', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  applicationId: text('application_id').notNull(),
  privateKeyEncrypted: text('private_key_encrypted').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// bank_connections — one row per authorized Enable Banking consent session
// (migration 0029). The PSD2 consent expires at valid_until (90–180 days);
// expiry or revocation flips status to 'needs_reconnect' so the UI can
// prompt for re-authorization instead of surfacing errors.
// ---------------------------------------------------------------------------

export const bankConnectionStatusEnum = pgEnum('bank_connection_status', [
  'active',
  'needs_reconnect',
]);

export const bankConnections = pgTable(
  'bank_connections',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sessionId: text('session_id').notNull(),
    aspspName: text('aspsp_name').notNull(),
    aspspCountry: text('aspsp_country').notNull().default('FR'),
    validUntil: date('valid_until').notNull(),
    status: bankConnectionStatusEnum('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    idxUser: index('bank_connections_user_idx').on(t.userId),
  }),
);

// Accounts returned by Enable Banking at session creation, plus the user's
// mapping to an Hoopoe account. account_id NULL = unmapped (sync skips it);
// ON DELETE SET NULL keeps the connection alive when an account is removed.
export const bankConnectionAccounts = pgTable(
  'bank_connection_accounts',
  {
    id: serial('id').primaryKey(),
    connectionId: integer('connection_id')
      .notNull()
      .references(() => bankConnections.id, { onDelete: 'cascade' }),
    bankAccountUid: text('bank_account_uid').notNull(),
    iban: text('iban'),
    name: text('name'),
    currency: text('currency'),
    accountId: integer('account_id').references(() => accounts.id, { onDelete: 'set null' }),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
  },
  (t) => ({
    uqConnectionUid: unique('bank_connection_accounts_connection_id_bank_account_uid_key').on(
      t.connectionId,
      t.bankAccountUid,
    ),
    idxConnection: index('bank_connection_accounts_connection_idx').on(t.connectionId),
  }),
);

// ---------------------------------------------------------------------------
// fx_rates — user-entered manual FX rates (migration 0038). One row per
// (user, from_ccy, to_ccy, effective_from): the rate to convert 1 unit of
// from_ccy into to_ccy, effective from that date onward until superseded by
// a later effective_from row for the same pair.
// ---------------------------------------------------------------------------

export const fxRates = pgTable(
  'fx_rates',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    fromCcy: varchar('from_ccy', { length: 3 }).notNull(),
    toCcy: varchar('to_ccy', { length: 3 }).notNull(),
    effectiveFrom: date('effective_from').notNull(),
    rate: numeric('rate', { precision: 20, scale: 10 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    uqPairEffective: uniqueIndex('fx_rates_user_pair_effective_uq').on(
      t.userId,
      t.fromCcy,
      t.toCcy,
      t.effectiveFrom,
    ),
    idxLookup: index('fx_rates_user_pair_effective_idx').on(
      t.userId,
      t.fromCcy,
      t.toCcy,
      t.effectiveFrom,
    ),
  }),
);

// ---------------------------------------------------------------------------
// savings_goals + savings_goal_events — per-account named targets ("piggy
// banks", migration 0037). A goal is a layer of intent: progress is the sum
// of explicit contribution/withdrawal events, not a fraction of the account
// balance, so many goals can share one account without arbitrary splitting.
// closed_at is the whole state machine (NULL = active, non-NULL = archived).
// See docs/superpowers/specs/2026-08-13-savings-goals-design.md.
// ---------------------------------------------------------------------------

export const savingsGoals = pgTable(
  'savings_goals',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    targetAmount: numeric('target_amount', { precision: 14, scale: 2 }).notNull(),
    targetDate: date('target_date'),
    color: varchar('color', { length: 9 }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    uqUserAccountName: unique('savings_goals_user_account_name_uq').on(
      t.userId,
      t.accountId,
      t.name,
    ),
    idxUser: index('savings_goals_user_idx').on(t.userId),
    idxAccount: index('savings_goals_account_idx').on(t.accountId),
  }),
);

export const savingsGoalEvents = pgTable(
  'savings_goal_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    goalId: integer('goal_id').notNull().references(() => savingsGoals.id, { onDelete: 'cascade' }),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    eventDate: date('event_date').notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    idxGoalDate: index('savings_goal_events_goal_date_idx').on(t.goalId, t.eventDate),
    idxUser: index('savings_goal_events_user_idx').on(t.userId),
  }),
);

// ---------------------------------------------------------------------------
// account_valuations — user-entered market value snapshots for investment
// accounts (migration 0047). The latest row at or before a date replaces the
// book balance as the account's "Valeur"; one row per (account, date).
// ---------------------------------------------------------------------------

export const accountValuations = pgTable(
  'account_valuations',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    accountId: integer('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    value: numeric('value', { precision: 14, scale: 2 }).notNull(),
    source: text('source').notNull().default('manual'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    uqAccountDate: unique('account_valuations_account_date_uq').on(t.accountId, t.date),
    idxUser: index('account_valuations_user_idx').on(t.userId),
  }),
);

// ---------------------------------------------------------------------------
// loans — user loans and saved simulations (migration 0048). Inputs only:
// the schedule is recomputed by domain/loans/engine on every read.
// ---------------------------------------------------------------------------

export const loans = pgTable(
  'loans',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: text('kind').notNull().default('other'),
    isSimulation: boolean('is_simulation').notNull().default(false),
    // Self-reference — same `(): AnyPgColumn` annotation as categories.parentId.
    sourceLoanId: integer('source_loan_id').references((): AnyPgColumn => loans.id, { onDelete: 'set null' }),
    currency: varchar('currency', { length: 3 }).notNull().default('EUR'),
    principal: numeric('principal', { precision: 14, scale: 2 }).notNull(),
    startDate: date('start_date').notNull(),
    annualRate: numeric('annual_rate', { precision: 7, scale: 4 }).notNull(),
    insuranceRate: numeric('insurance_rate', { precision: 7, scale: 4 }).notNull().default('0'),
    insuranceBasis: text('insurance_basis').notNull().default('initial'),
    insuranceMonthlyAmount: numeric('insurance_monthly_amount', { precision: 14, scale: 2 }),
    fees: numeric('fees', { precision: 14, scale: 2 }).notNull().default('0'),
    periods: jsonb('periods').$type<FixedPeriod[]>().notNull().default([]),
    finalPeriod: jsonb('final_period').$type<FinalPeriod>().notNull(),
    earlyRepayments: jsonb('early_repayments').$type<EarlyRepayment[]>().notNull().default([]),
    // Saved matching rule (migration 0054): account + label keyword that
    // the import fan-out uses to link new debits. Both null = no rule.
    matchAccountId: integer('match_account_id').references(() => accounts.id, { onDelete: 'set null' }),
    matchKeyword: text('match_keyword'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    uqUserName: unique('loans_user_name_uq').on(t.userId, t.name),
    idxUser: index('loans_user_idx').on(t.userId),
  }),
);

// ---------------------------------------------------------------------------
// loan_transactions — which debit paid which instalment of a real loan
// (migration 0054). Display only. A debit pays one loan; an instalment has
// one debit. Ownership is transitive through loan_id.
// ---------------------------------------------------------------------------

export const loanTransactions = pgTable(
  'loan_transactions',
  {
    loanId: integer('loan_id').notNull().references(() => loans.id, { onDelete: 'cascade' }),
    transactionId: bigint('transaction_id', { mode: 'number' })
      .notNull()
      .references(() => transactions.id, { onDelete: 'cascade' }),
    instalmentDate: date('instalment_date').notNull(),
    source: text('source').notNull().default('auto'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.loanId, t.transactionId] }),
    uqTx: unique('loan_transactions_tx_uq').on(t.transactionId),
    uqInstalment: unique('loan_transactions_instalment_uq').on(t.loanId, t.instalmentDate),
  }),
);

// ---------------------------------------------------------------------------
// backup_destinations — per-user remote backup destination (migration 0031).
// One row per user: WebDAV or folder target for scheduled encrypted backups.
// secret_encrypted (WebDAV password) and passphrase_encrypted (enc1 backup
// passphrase) are AES-256-GCM-encrypted under a SESSION_SECRET-derived key
// (see domain/backup/secrets.ts). Plaintext secrets never leave the backend.
// ---------------------------------------------------------------------------

export const backupDestinations = pgTable('backup_destinations', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  config: jsonb('config').notNull(),
  secretEncrypted: text('secret_encrypted'),
  passphraseEncrypted: text('passphrase_encrypted').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  lastRunAt: timestamp('last_run_at', { withTimezone: true }),
  lastError: text('last_error'),
  // Fingerprint of the user's attachment library at the last successful
  // scheduled upload of an attachment archive. NULL means "never uploaded" —
  // the first run always uploads. See domain/backup/attachments-fingerprint.
  lastAttachmentFingerprint: text('last_attachment_fingerprint'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
