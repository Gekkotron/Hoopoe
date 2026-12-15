-- Links between a real loan and the bank debits that paid its instalments
-- (T-667). Display only: the schedule is still computed from the loan's
-- terms; a link just says "this debit paid the instalment of that date".
--
-- match_account_id + match_keyword are the loan's saved matching rule
-- (account + label keyword). The import fan-out uses them to link freshly
-- imported debits automatically. Deleting the account clears the rule.
--
-- A debit pays one loan (unique transaction_id) and an instalment has one
-- debit (unique loan_id, instalment_date). Ownership is transitive through
-- the loan; both sides cascade so deletes need no cleanup.

ALTER TABLE loans ADD COLUMN IF NOT EXISTS match_account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS match_keyword TEXT;

CREATE TABLE loan_transactions (
  loan_id         INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  transaction_id  BIGINT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  instalment_date DATE NOT NULL,
  source          TEXT NOT NULL DEFAULT 'auto',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (loan_id, transaction_id),
  CONSTRAINT loan_transactions_tx_uq UNIQUE (transaction_id),
  CONSTRAINT loan_transactions_instalment_uq UNIQUE (loan_id, instalment_date),
  CONSTRAINT loan_transactions_source_chk CHECK (source IN ('auto', 'manual'))
);
