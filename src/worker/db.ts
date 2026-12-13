// The database schema, applied on the first request that needs it. A fresh D1
// database therefore works with no separate migration step: every statement is
// CREATE ... IF NOT EXISTS, so running it again is a no-op, and the promise is
// cached per binding for the lifetime of the isolate.
//
// The accounts tables live in migrations/0002_accounts.sql so the owner can
// apply the same statements by hand to a database in their own Cloudflare
// account. This module is the one place that runs them at deploy time.
import accountsMigration from '../../migrations/0002_accounts.sql?raw'
import countyDealsMigration from '../../migrations/0003_county_deals.sql?raw'

const baseSchema = [
  `CREATE TABLE IF NOT EXISTS subscribers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    source TEXT NOT NULL DEFAULT 'landing',
    created_at TEXT NOT NULL,
    invited_at TEXT
  )`,
  // `ip` holds a hash of the connection address, not the address.
  `CREATE TABLE IF NOT EXISTS signup_attempts (
    ip TEXT PRIMARY KEY,
    window_start TEXT NOT NULL,
    count INTEGER NOT NULL
  )`,
  // One row per UTC day: the global ceiling on invite emails (quota.ts).
  `CREATE TABLE IF NOT EXISTS mail_quota (
    day TEXT PRIMARY KEY,
    sent INTEGER NOT NULL
  )`,
]

// D1 prepares one statement at a time, so the migration file is split into its
// statements. Comment lines are dropped first so a `--` note never becomes one.
export function migrationStatements(sql: string) {
  return sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean)
}

const schemas = new WeakMap<D1Database, Promise<unknown>>()

export function ensureSchema(db: D1Database) {
  let ready = schemas.get(db)
  if (!ready) {
    ready = (async () => {
      for (const sql of [...baseSchema, ...migrationStatements(accountsMigration), ...migrationStatements(countyDealsMigration)]) {
        await db.prepare(sql).run()
      }
      // Databases created before the invite email existed have no invited_at
      // column; add it in place. A database made above already has one, so the
      // duplicate-column error is the expected outcome and is swallowed.
      await db
        .prepare('ALTER TABLE subscribers ADD COLUMN invited_at TEXT')
        .run()
        .catch((error: unknown) => {
          if (!/duplicate column/i.test(String(error))) throw error
        })
    })().catch((error: unknown) => {
      schemas.delete(db)
      throw error
    })
    schemas.set(db, ready)
  }
  return ready
}
