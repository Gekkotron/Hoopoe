// Canonical shape of the entities returned by the API.
//
// Currently only the frontend (`frontend/src/api/types.ts`) imports from
// this file — the backend still derives its types from drizzle's
// `$inferSelect`. That's an intentional first step: the frontend used
// to hand-mirror the whole shape, so any DB rename went undetected
// until runtime. Now a rename requires updating this file *and* the
// backend's drizzle schema together, and the frontend catches the
// mismatch at compile time.
//
// The full plan (task 13 of the 2026-07-23 audit) is to have the
// backend consume this file too — that needs a `TypeScript solution`
// setup or npm workspaces so `shared/` can sit above both packages
// without breaking backend's `rootDir: src` dist layout. Left as a
// follow-up; extend this file rather than adding new bespoke
// interfaces to `api/types.ts`.
//
// Money amounts are strings (`"1234.56"`) because postgres numeric
// doesn't fit in JS number without losing 2-decimal precision.

export type CategoryKind = 'expense' | 'income' | 'neutral';
export type CategorySource = 'manual' | 'auto' | 'default' | 'llm';

export interface Category {
  id: number;
  name: string;
  kind: CategoryKind;
  color: string | null;
  // One emoji shown before the name (backend migration 0053). Optional so
  // older payloads and test fixtures still validate; missing reads as none.
  emoji?: string | null;
  parentId: number | null;
  isDefault: boolean;
  isInternalTransfer: boolean;
}

export interface TransactionSplit {
  id: number;
  transactionId: number;
  categoryId: number | null;
  amount: string;
  memo: string | null;
}

export interface Transaction {
  id: number;
  accountId: number;
  date: string;
  amount: string;
  rawLabel: string;
  normalizedLabel: string;
  memo: string | null;
  notes: string | null;
  fitid: string | null;
  dedupKey: string;
  categoryId: number | null;
  categorySource: CategorySource;
  // Independent of categorySource: tracks the ventilation's origin
  // (backend migration 0042). NULL/undefined = no splits or splits
  // cleared; 'auto' = engine-emitted from a split-mode rule; 'manual' =
  // user-edited via PUT /api/transactions/:id/splits. Optional so
  // pre-0042 payloads still validate.
  splitsSource?: CategorySource | null;
  transferGroupId: string | null;
  sourceFileId: number | null;
  importedAt: string;
  lockYears?: number | null;
  runningBalance?: string;
  splits: TransactionSplit[];
  // Count of transaction_attachments rows on this transaction; hydrated by
  // the list/get handlers. Optional so pre-attachments-feature payloads and
  // test fixtures still validate — a missing value reads as "0 attachments",
  // matching the paperclip-indicator hide behaviour on the row.
  attachmentCount?: number;
}

export interface Attachment {
  id: number;
  transactionId: number;
  filename: string;
  mime: string;
  sizeBytes: number;
  createdAt: string;
}

export interface Account {
  id: number;
  name: string;
  type: string;
  currency: string;
  openingBalance: string;
  openingDate: string;
  currentBalance?: string;
  transactionCount?: number;
  countedTransactionCount?: number;
  displayOrder?: number;
  createdAt?: string;
  lockYears?: number | null;
  availableBalance?: string;
  closedAt?: string | null;       // YYYY-MM-DD; non-null = account is closed
  // IBAN of the account. Backend returns COALESCE(synced bca.iban,
  // accounts.iban): the sync-populated value wins over the user-entered
  // one. Null when neither source has an IBAN. If several
  // bank_connection_accounts rows point here, backend returns one
  // deterministically (MAX).
  iban?: string | null;
  // True when the IBAN above comes from a bank_connection_accounts row —
  // i.e. the manual field is locked and the backend will refuse PUTs that
  // try to overwrite it. False/undefined = user may freely edit.
  ibanLocked?: boolean;
  // Investment valuation fields (migration 0047). `contributed` (Versé) is
  // null unless the account is investment|savings. `value` (Valeur) is the
  // latest manual valuation for investment accounts, the book balance
  // otherwise. `gainPct` is a RATIO (0.0523 = +5.23 %), not a percentage.
  contributed?: string | null;
  latestValue?: string | null;
  latestValueDate?: string | null;  // YYYY-MM-DD
  value?: string;
  gain?: string | null;
  gainPct?: number | null;
}

export interface AccountValuation {
  id: number;
  date: string;     // YYYY-MM-DD
  value: string;    // fixed-point string
  source: string;
}

// GET /api/reports/investments-timeseries — Versé / Valeur / Gain per bucket
// for investment + savings accounts. Money fields are fixed-point strings;
// `estimated` marks interpolated or carried-forward values.
export interface InvestmentsSeriesPoint {
  currency: string;
  bucket: string;   // YYYY-MM-DD (first of month when granularity=month)
  contributed: string;
  value: string;
  gain: string;
  estimated: boolean;
}

export interface InvestmentsConsolidatedPoint {
  bucket: string;
  contributed: string;
  value: string;
  gain: string;
  estimated: boolean;
  unmapped: string[];
}

export interface InvestmentsTimeseries {
  points: InvestmentsSeriesPoint[];
  consolidated: { display: string; points: InvestmentsConsolidatedPoint[] } | null;
}

export interface BalanceCheckpoint {
  id: number;
  accountId: number;
  checkpointDate: string;   // YYYY-MM-DD
  expectedAmount: string;   // fixed-point string, per project convention
  note: string | null;
  createdAt: string;
}

// Savings goals (migration 0037). A goal is a "layer of intent" over an
// account's real balance — its progress is the sum of explicit contribution
// and withdrawal events, not a fraction of the account balance. Amounts stay
// fixed-point strings per the project's numeric-precision convention.
export interface SavingsGoal {
  id: number;
  accountId: number;
  name: string;
  targetAmount: string;
  targetDate: string | null;      // YYYY-MM-DD
  color: string | null;
  closedAt: string | null;        // ISO string; non-null = archived
  currency: string;               // inherited from the account
  savedAmount: string;            // SUM(events.amount)
  eventCount: number;
  rawPct: number;                 // real ratio (unclamped)
  progressPct: number;            // clamped to [0, 100] for the bar
  perMonthNeeded: string | null;  // null when no deadline / already met
  overdueDays: number | null;     // null unless past deadline AND under target
}

export interface SavingsGoalEvent {
  id: number;
  goalId: number;
  amount: string;    // signed: positive = contribution, negative = withdrawal
  eventDate: string; // YYYY-MM-DD
  note: string | null;
  createdAt: string;
}

// Notifications (migration 0040). Emitters upsert-guard on (userId,
// idempotency) so the same event never fires twice.
export type NotificationKind =
  | 'big_transaction'
  | 'account_low'
  | 'envelope_exceeded'
  | 'bank_sync_failed'
  | 'test';

// `accountName` / `categoryName` are set by the emitter (see
// backend/src/domain/notifications/emit.ts:enrichPayload) so the renderer
// can print the account or category as the user knows it instead of
// `account #12`. Optional so a legacy row stored before enrichment
// existed still renders (the renderer falls back to the id).
export type NotificationPayload =
  | { kind: 'big_transaction'; single: { txId: number; accountId: number; accountName?: string; amount: number; merchant: string | null } }
  | { kind: 'big_transaction'; summary: { accountId: number; accountName?: string; count: number; total: number; direction?: 'debit' | 'credit' } }
  | { kind: 'account_low'; accountId: number; accountName?: string; balance: number; floor: number }
  | { kind: 'envelope_exceeded'; categoryId: number; categoryName?: string; envelope: number; spent: number; month: string }
  | { kind: 'bank_sync_failed'; accountId: number; accountName?: string; reason: string }
  | { kind: 'test' };

export interface Notification {
  id: number;
  kind: NotificationKind;
  payload: NotificationPayload;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Loans (migration 0048). Mirrors backend/src/domain/loans/engine/types.ts
// and backend/src/domain/loans/record.ts by hand — the backend's rootDir
// can't import this file. The demo handler type-checks engine output against
// these types, so a drift fails `tsc -b` in the frontend.
// ---------------------------------------------------------------------------

export type LoanKind = 'mortgage' | 'consumer' | 'auto' | 'other';
export type LoanInsuranceBasis = 'initial' | 'remaining' | 'remaining_annual';
export type LoanFixedPeriodKind = 'payment' | 'partial_deferral' | 'total_deferral';
export type LoanRepaymentEffect = 'reduce_payment' | 'shorten';

export interface LoanFixedPeriod {
  kind: LoanFixedPeriodKind;
  months: number;
  amount?: string;
  rate?: string | null;
}

export type LoanFinalPeriod =
  | { solve: 'payment'; endDate: string; rate?: string | null }
  | { solve: 'end_date'; amount: string; rate?: string | null };

export interface LoanEarlyRepayment {
  date: string;
  amount: string;
  effect: LoanRepaymentEffect;
  penalty?: string;
}

export interface LoanTermsInput {
  principal: string;
  startDate: string;
  annualRate: string;
  insuranceRate: string;
  insuranceBasis: LoanInsuranceBasis;
  // Optional flat monthly premium. When set (non-null), overrides the
  // rate × basis computation. `null`/omitted keeps the rate-based behaviour.
  insuranceAmount?: string | null;
  fees: string;
  periods: LoanFixedPeriod[];
  finalPeriod: LoanFinalPeriod;
  earlyRepayments: LoanEarlyRepayment[];
}

export interface LoanInput extends LoanTermsInput {
  name: string;
  kind: LoanKind;
  isSimulation: boolean;
  sourceLoanId: number | null;
  currency: string;
}

export interface Loan extends LoanInput {
  id: number;
  createdAt: string;
  updatedAt: string;
}

export interface LoanScheduleRow {
  index: number;
  date: string;
  periodIndex: number; // -1 = final period
  kind: LoanFixedPeriodKind | 'final';
  rate: string;
  payment: string;
  interest: string;
  capital: string;
  insurance: string;
  earlyRepayment: string | null;
  balance: string;
}

export interface LoanSummary {
  currentPayment: string;
  currentPaymentWithInsurance: string;
  solvedPayment: string | null;
  endDate: string;
  durationMonths: number;
  totals: {
    interest: string;
    insurance: string;
    fees: string;
    penalties: string;
    cost: string;
    totalPaid: string;
  };
  today: {
    asOf: string;
    capitalOwed: string;
    repaidPct: number;
    interestPaid: string;
    monthsLeft: number;
    nextInstalment: { date: string; amount: string } | null;
    status: 'not_started' | 'active' | 'repaid';
  };
}

// Engine errors (422 body `errors`) and warnings share this shape; `code`
// is an i18n key under `loans:issues.*`, `field` a dotted LoanTermsInput path.
export interface LoanIssue {
  code: string;
  field?: string;
}

export interface LoanListItem extends Loan {
  summary: LoanSummary | null; // null = stored terms the engine now rejects
}

export interface LoanDetail {
  loan: Loan;
  schedule: LoanScheduleRow[];
  summary: LoanSummary | null;
  warnings: LoanIssue[];
  errors?: LoanIssue[];
}

export interface LoanSimulation {
  schedule: LoanScheduleRow[];
  summary: LoanSummary;
  warnings: LoanIssue[];
}

// Loan ↔ transaction links (migration 0054). Mirrors
// backend/src/domain/loans/links.ts. Display only: the schedule ignores them.
export interface LoanLinkTransaction {
  id: number;
  accountId: number;
  date: string;
  amount: string; // signed; a debit is negative
  label: string; // raw label
}

export interface LoanLink {
  instalmentDate: string;
  source: 'auto' | 'manual';
  transaction: LoanLinkTransaction;
}

// Saved rule: the import links new debits of this account whose label
// contains the keyword.
export interface LoanMatch {
  accountId: number;
  keyword: string;
}

export interface LoanLinks {
  match: LoanMatch | null;
  links: LoanLink[];
}

export interface LoanSuggestion {
  instalmentDate: string;
  expected: string; // payment + insurance
  transaction: LoanLinkTransaction;
}
