# Loans — link the monthly transactions

**Status:** implemented
**Date:** 2026-12-14
**Card:** T-667

## Problem

The loans page computes a schedule, but it never says whether an
instalment was actually debited. The v1 design left "linking a loan to an
account or matching transactions" out of scope. Users want, on the loan
page, every monthly debit of the loan attached to its instalment.

## Decisions (from the card)

1. **Matching:** a rule saved on the loan (account + label keyword)
   suggests one debit per instalment; the user confirms them in one click
   and can link or unlink a single instalment by hand.
2. **New imports:** debits imported later are linked automatically when
   they match the loan's saved rule.
3. **Display only:** a "Transaction" column in the schedule and
   "N of M instalments matched". The computed schedule and summary do not
   change.

## Data model

Migration `0054_loan_transactions.sql`:

- `loans.match_account_id integer → accounts ON DELETE SET NULL` and
  `loans.match_keyword text` — the saved rule. Both null = no rule.
- `loan_transactions`:

| column | type | notes |
|---|---|---|
| `loan_id` | integer NOT NULL → loans ON DELETE CASCADE | |
| `transaction_id` | bigint NOT NULL → transactions ON DELETE CASCADE | unique: a debit pays one loan |
| `instalment_date` | date NOT NULL | the schedule row it pays; unique per loan |
| `source` | text NOT NULL default `auto` | `auto` (rule) / `manual` |
| `created_at` | timestamptz NOT NULL default now() | |

PK `(loan_id, transaction_id)`, unique `(transaction_id)`, unique
`(loan_id, instalment_date)`. Ownership is transitive through the loan.

Links are only for real loans; simulations cannot have any.
`PUT /api/loans/:id` keeps them in step with the new terms: it deletes the
links whose `instalment_date` is no longer a schedule row (their debits
become linkable again), and all of them when the body says `isSimulation`.

The rule columns are kept out of `LoanInput`, so the editor's full-replace
`PUT /api/loans/:id` never wipes them.

## Matching (pure, `domain/loans/engine/match.ts`)

For each schedule row with something to pay (`payment + insurance > 0`)
and no link yet, a candidate is a transaction that:

- is a debit (`amount < 0`) on the rule's account, not linked to any loan;
- has a raw label containing the keyword, case and accents ignored;
- is dated within **±10 days** of the instalment;
- has `|amount|` within **5 %** (at least 1 €) of the instalment with
  insurance **or** without it (insurance debited by an outside insurer).

Instalments are processed in date order. Each one takes the closest-dated
candidate (ties: closest amount, then lowest id), and a transaction is used
once. Monthly windows of ±10 days never overlap, so the greedy pass is
stable.

The engine folder stays dependency-free, so the demo handler reuses the
same matcher.

## HTTP API

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/loans/:id/transactions` | — | `{ match, links }` |
| POST | `/api/loans/:id/transactions/suggest` | `{ accountId, keyword }` | `{ suggestions }` |
| POST | `/api/loans/:id/transactions/associate` | `{ accountId, keyword, links: [{ instalmentDate, transactionId }] }` | `{ match, links }` |
| GET | `/api/loans/:id/transactions/candidates` | `?instalmentDate=` | `{ candidates }` |
| POST | `/api/loans/:id/transactions` | `{ instalmentDate, transactionId }` | `201 { link }` |
| DELETE | `/api/loans/:id/transactions/:transactionId` | — | `{ ok: true }` |

- `match` = `{ accountId, keyword } | null`; a link =
  `{ instalmentDate, source, transaction: { id, accountId, date, amount, label } }`.
- `associate` saves the rule and inserts the confirmed links. A pair is
  checked like a manual link and skipped if it no longer fits (a race with
  an import); the response carries the final state.
- `candidates` (manual link) = unlinked debits on any of the user's
  accounts within ±15 days of the instalment, closest amount first, at most 20.
- Errors: unknown or foreign loan / account / transaction → 404;
  a simulation → 400; an `instalmentDate` that is not a schedule row → 400;
  instalment or transaction already linked → 409.

## Automatic linking on import

`runPostCommitFanOut` calls `autoLinkLoanTransactions(userId, accountId,
insertedIds)`. For every real loan whose rule points at the import's
account, it matches **only the freshly inserted rows**, so a debit the user
unlinked by hand is never linked again behind their back. Failures are
logged to the import trace and never reach the import response.

## Loan page

- A **Transactions** section in the loan drawer (real loans only): the
  rule (account · keyword), "N of M past instalments matched", and an
  **Associate transactions** button. The dialog asks for the account and
  the keyword, previews the matches (one checkbox per instalment), then
  links the checked ones.
- The schedule table gains a **Transaction** column: a linked instalment
  shows the debit's date and amount (label as tooltip) with an unlink
  button; a past instalment with no link shows **Link…**, which opens the
  candidates list; a future one shows `—`.

## Backup

Each dumped loan gains an optional `match: { account, keyword } | null`
(the account by name) and `transactions: [{ instalmentDate, tx, source }]`,
where `tx` is the transaction's index in the dump, as recurring series do.
Restore remaps both; a link whose account or transaction did not restore
is skipped. Older dumps restore without links.

## Non-goals

- Changing the computed schedule from the amounts actually paid.
- Several transactions for one instalment.
- MCP tools for loan links.
