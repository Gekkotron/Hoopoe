-- Recent changes of settings.bankSyncHours as [{ "at": ISO time, "prevHours": [..] }],
-- written by the writers that change the hours (settings PATCH, backup restore)
-- and read by the bank-sync scheduler as the exact time of each change.
ALTER TABLE user_settings
  ADD COLUMN bank_sync_hours_changes jsonb NOT NULL DEFAULT '[]'::jsonb;
