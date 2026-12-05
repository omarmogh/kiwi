-- Kiwiti's donor database (Cloudflare D1). Apply with:
--   npx wrangler d1 execute kiwi-donors --remote --file schema.sql
-- Every Ko-fi donation, as it arrives (refunds are marked, never deleted).
CREATE TABLE IF NOT EXISTS donations (
  tx TEXT PRIMARY KEY,          -- Ko-fi transaction id
  at TEXT NOT NULL,             -- when (ISO time)
  kiwi_id TEXT,                 -- from the message, or given by hand
  email TEXT,
  name TEXT,
  amount REAL,
  currency TEXT,
  message TEXT,                 -- whatever they wrote
  type TEXT,                    -- Donation, Subscription, Shop Order...
  tier INTEGER,                 -- their tier after this donation
  mailed TEXT,                  -- their code email: sent, failed, not needed...
  status TEXT NOT NULL DEFAULT 'paid',  -- paid | refunded
  refunded_at TEXT,
  note TEXT                     -- your own notes
);
CREATE INDEX IF NOT EXISTS donations_email ON donations(email);
CREATE INDEX IF NOT EXISTS donations_kiwi ON donations(kiwi_id);
-- Every Kiwiti that has asked for its ID: one ID per computer, never shared.
CREATE TABLE IF NOT EXISTS installs (
  kiwi_id TEXT PRIMARY KEY,
  device TEXT NOT NULL UNIQUE,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL
);
-- Every code signed, so a refund can switch it off.
CREATE TABLE IF NOT EXISTS codes (
  hash TEXT PRIMARY KEY,        -- sha256 of the code, as /check sees it
  email TEXT NOT NULL,
  tier INTEGER NOT NULL,
  at TEXT NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0
);
