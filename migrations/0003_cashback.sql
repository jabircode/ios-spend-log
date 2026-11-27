-- Cashback gets its own direction so it is never counted as income or spending.
--
-- SQLite cannot alter a CHECK constraint in place, so the table is rebuilt.
-- Run this once; it is not idempotent.

PRAGMA foreign_keys = OFF;

CREATE TABLE transactions_new (
  id             TEXT PRIMARY KEY,
  created_at     TEXT NOT NULL,
  amount         INTEGER,
  currency       TEXT NOT NULL DEFAULT 'SGD',
  direction      TEXT NOT NULL CHECK (direction IN ('spend', 'income', 'refund', 'cashback')),
  merchant       TEXT,
  category       TEXT,
  account        TEXT,
  source         TEXT NOT NULL,
  status         TEXT NOT NULL CHECK (status IN ('OK', 'NEEDS_REVIEW')),
  dedupe_key     TEXT NOT NULL,
  created_minute TEXT NOT NULL,
  raw            TEXT NOT NULL,
  UNIQUE (dedupe_key, created_minute)
);

INSERT INTO transactions_new
  (id, created_at, amount, currency, direction, merchant, category, account,
   source, status, dedupe_key, created_minute, raw)
SELECT
   id, created_at, amount, currency, direction, merchant, category, account,
   source, status, dedupe_key, created_minute, raw
FROM transactions;

DROP TABLE transactions;
ALTER TABLE transactions_new RENAME TO transactions;

CREATE INDEX IF NOT EXISTS ix_tx_created ON transactions (created_at DESC);
CREATE INDEX IF NOT EXISTS ix_tx_dedupe  ON transactions (amount, direction, created_at);
CREATE INDEX IF NOT EXISTS ix_tx_status  ON transactions (status);
