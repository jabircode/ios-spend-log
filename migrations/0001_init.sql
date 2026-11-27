-- Spend Log schema (Cloudflare D1 / SQLite)
--
-- Amounts are stored as INTEGER cents so sums never drift.
-- A row with amount = NULL is an unparseable notification awaiting review.

CREATE TABLE IF NOT EXISTS transactions (
  id             TEXT PRIMARY KEY,
  created_at     TEXT NOT NULL,                       -- ISO 8601 UTC
  amount         INTEGER,                             -- cents; NULL = needs review
  currency       TEXT NOT NULL DEFAULT 'SGD',
  direction      TEXT NOT NULL CHECK (direction IN ('spend', 'income', 'refund')),
  merchant       TEXT,
  category       TEXT,
  account        TEXT,
  source         TEXT NOT NULL,
  status         TEXT NOT NULL CHECK (status IN ('OK', 'NEEDS_REVIEW')),
  dedupe_key     TEXT NOT NULL,
  created_minute TEXT NOT NULL,                       -- YYYY-MM-DDTHH:MM (UTC)
  raw            TEXT NOT NULL,
  -- Atomic guard against Shortcuts firing twice inside the same minute.
  UNIQUE (dedupe_key, created_minute)
);

CREATE INDEX IF NOT EXISTS ix_tx_created ON transactions (created_at DESC);
CREATE INDEX IF NOT EXISTS ix_tx_dedupe  ON transactions (amount, direction, created_at);
CREATE INDEX IF NOT EXISTS ix_tx_status  ON transactions (status);

-- Notifications deliberately not logged as spending: OTPs, promos, statements,
-- duplicates. Kept so nothing is silently lost.
CREATE TABLE IF NOT EXISTS ignored (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  source     TEXT NOT NULL,
  reason     TEXT NOT NULL,
  raw        TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_ignored_created ON ignored (created_at DESC);

-- keyword -> category. Keywords are stored normalised (lowercase, alphanumeric
-- only) because matching is substring-based; the longest match wins.
CREATE TABLE IF NOT EXISTS rules (
  keyword_norm TEXT PRIMARY KEY,      -- normalised; this is what matching uses
  keyword      TEXT NOT NULL,         -- as typed, for display
  category     TEXT NOT NULL
);
