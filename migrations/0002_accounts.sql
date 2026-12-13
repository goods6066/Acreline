-- Accounts, sessions, password resets and saved deals.
--
-- Applied by ensureSchema() in src/worker/db.ts on the first request that needs
-- it, so a fresh deploy needs no separate migration step; every statement is
-- CREATE ... IF NOT EXISTS, so running it again is a no-op. The same file can be
-- applied by hand to a database in your own Cloudflare account:
--
--   npx wrangler d1 execute DB --remote --file migrations/0002_accounts.sql
--
-- One statement per `;`, because D1 prepares one statement at a time.

-- One row per person. The password is never stored: the row holds a PBKDF2 hash,
-- the random salt it was derived with, and the iteration count so the count can
-- be raised later without locking anyone out.
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  iterations INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

-- A session row holds a SHA-256 digest of the cookie's token, never the token,
-- so a copy of the database cannot be replayed as a signed-in user.
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

-- Single-use, one-hour reset links. Same hashing as a session token.
CREATE TABLE IF NOT EXISTS password_resets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE INDEX IF NOT EXISTS password_resets_user ON password_resets(user_id);

-- The numbers a person chose to keep, as they saw them. `numbers` is a small
-- JSON array of { label, value, format } so the account page shows the same
-- figures with the same units, and `deal_key` de-duplicates the same deal.
CREATE TABLE IF NOT EXISTS saved_deals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  deal_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  numbers TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  UNIQUE (user_id, deal_key)
);

CREATE INDEX IF NOT EXISTS saved_deals_user ON saved_deals(user_id, saved_at);

-- The hourly counter behind the signup, sign-in and password-reset limits.
-- `key` is a one-way hash of the purpose and the connection, never an address.
CREATE TABLE IF NOT EXISTS auth_attempts (
  key TEXT PRIMARY KEY,
  window_start TEXT NOT NULL,
  count INTEGER NOT NULL
);
