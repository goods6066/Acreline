-- Real county deal records, read from one public source by the scheduled job.
--
-- Applied by ensureSchema() in src/worker/db.ts on the first request that needs
-- it, so a fresh deploy needs no separate migration step; every statement is
-- CREATE ... IF NOT EXISTS, so running it again is a no-op. The same file can be
-- applied by hand to a database in your own Cloudflare account:
--
--   npx wrangler d1 execute DB --remote --file migrations/0003_county_deals.sql
--
-- One statement per `;`, because D1 prepares one statement at a time.

-- One row per county record. `deal_key` is built from the county's own
-- identifiers (its parcel number, the sale date and the recorded amount), so a
-- second run of the same page updates the row instead of adding another one.
-- `source`, `source_record_id`, `source_url` and `fetched_at` are on every row:
-- a card can always say where it came from and when we read it.
--
-- `sale_amount` is NULL where the county has no recorded amount. NULL means
-- "the record does not say", and the page must show nothing rather than a zero.
CREATE TABLE IF NOT EXISTS county_deals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  deal_key TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  source_url TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  parcel_number TEXT NOT NULL,
  address TEXT NOT NULL,
  city TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'OH',
  zip TEXT,
  sale_amount REAL,
  sale_date TEXT NOT NULL,
  deed_type TEXT,
  property_type TEXT,
  beds REAL,
  baths REAL,
  living_area REAL,
  certified_tax_total REAL
);

CREATE INDEX IF NOT EXISTS county_deals_feed ON county_deals(source, sale_date DESC);

-- One row per ingest run, written at the start and finished at the end. It is
-- how the page can say when the source was last read, and how a failed run is
-- visible instead of silent.
CREATE TABLE IF NOT EXISTS ingest_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  pages INTEGER NOT NULL DEFAULT 0,
  fetched INTEGER NOT NULL DEFAULT 0,
  written INTEGER NOT NULL DEFAULT 0,
  error TEXT
);
