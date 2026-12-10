-- Composite (user_id, date) index on transactions.
--
-- Many transaction reads are "this user's rows in a date range" (the
-- transactions list without an account filter, dashboard and report
-- aggregates, the duplicates window). The only index led by user_id was
-- the single-column transactions_user_idx (0007), so Postgres filtered the
-- date range row by row after the user_id lookup.
--
-- The composite index also serves every lookup on user_id alone (it is
-- the leading column), including the ON DELETE CASCADE from users, so it
-- replaces transactions_user_idx rather than sitting next to it.

CREATE INDEX IF NOT EXISTS transactions_user_date_idx ON transactions (user_id, date);
DROP INDEX IF EXISTS transactions_user_idx;
