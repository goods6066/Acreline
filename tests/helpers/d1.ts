// A real in-memory SQLite database behind the small part of D1 the Worker uses.
// The other tests answer queries by pattern; these need real rows, so the
// ownership checks (one account cannot read or delete another account's deals)
// are made against a database rather than a string match.
import { Database } from 'bun:sqlite'

type Recorded = { sql: string; params: unknown[] }

export function sqliteDb() {
  const raw = new Database(':memory:')
  const statements: Recorded[] = []

  // D1 hands back { success, results } and { success, meta: { changes } }.
  const bound = (sql: string, params: unknown[]) => ({
    run: async () => {
      statements.push({ sql, params })
      const result = raw.query(sql).run(...(params as never[]))
      return { success: true, meta: { changes: result.changes, last_row_id: Number(result.lastInsertRowid) } }
    },
    all: async () => {
      statements.push({ sql, params })
      return { success: true, results: raw.query(sql).all(...(params as never[])) }
    },
  })

  const db = {
    prepare(sql: string) {
      return {
        bind: (...params: unknown[]) => bound(sql, params),
        run: () => bound(sql, []).run(),
        all: () => bound(sql, []).all(),
      }
    },
    // D1 runs a batch as one transaction; the account delete relies on that.
    batch: async (statements: { run: () => Promise<unknown> }[]) => {
      raw.run('BEGIN')
      try {
        const results = []
        for (const statement of statements) results.push(await statement.run())
        raw.run('COMMIT')
        return results
      } catch (error) {
        raw.run('ROLLBACK')
        throw error
      }
    },
  }

  return { db: db as unknown as D1Database, raw, statements }
}
