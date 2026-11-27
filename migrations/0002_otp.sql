-- One-time login codes delivered over Telegram.
-- Only a hash is stored; the code itself exists in the Telegram message and nowhere else.

CREATE TABLE IF NOT EXISTS otp_codes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,          -- ISO 8601 UTC
  expires_at TEXT NOT NULL,
  code_hash  TEXT NOT NULL,          -- HMAC-SHA256(SESSION_SECRET, code)
  attempts   INTEGER NOT NULL DEFAULT 0,
  used       INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS ix_otp_created ON otp_codes (created_at DESC);
