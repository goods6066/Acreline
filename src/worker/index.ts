import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'

// The Worker in front of the static site. Add API routes here; everything
// else falls through to the built assets (single-page-application mode).
type Env = {
  ASSETS: Fetcher
  DB?: D1Database
  SUBSCRIBERS_TOKEN?: string
}

const app = new Hono<{ Bindings: Env }>()

app.use('/api/*', bodyLimit({ maxSize: 16 * 1024, onError: (c) => c.json({ error: 'Request is too large.' }, 413) }))

app.get('/api/health', (c) => c.json({ ok: true, database: Boolean(c.env?.DB) }))

// The table is created on first write so a fresh D1 database works without a
// separate migration step. CREATE TABLE IF NOT EXISTS is a no-op afterwards,
// and the promise is cached per binding for the lifetime of the isolate.
const schemas = new WeakMap<D1Database, Promise<unknown>>()

function ensureSchema(db: D1Database) {
  let ready = schemas.get(db)
  if (!ready) {
    ready = db
      .prepare(
        `CREATE TABLE IF NOT EXISTS subscribers (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          email TEXT NOT NULL UNIQUE,
          source TEXT NOT NULL DEFAULT 'landing',
          created_at TEXT NOT NULL
        )`,
      )
      .run()
      .catch((error: unknown) => {
        schemas.delete(db)
        throw error
      })
    schemas.set(db, ready)
  }
  return ready
}

// Newsletter / waitlist capture. Emails are stored in the DB binding; no mail
// is sent from the Worker. Duplicate addresses are accepted silently so the
// response cannot be used to check who is already on the list.
app.post('/api/subscribe', async (c) => {
  const body = await c.req.json<{ email?: unknown }>().catch(() => null)
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return c.json({ error: 'Enter a valid email address.' }, 400)
  }

  const db = c.env?.DB
  if (!db) {
    return c.json({ error: 'Signups are temporarily unavailable. Please try again later.' }, 503)
  }

  try {
    await ensureSchema(db)
    await db
      .prepare('INSERT INTO subscribers (email, source, created_at) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING')
      .bind(email, 'landing', new Date().toISOString())
      .run()
    return c.json({ ok: true })
  } catch {
    return c.json({ error: 'We could not save your email. Please try again.' }, 500)
  }
})

// Owner-only access to the signup list. The routes stay shut until a
// SUBSCRIBERS_TOKEN secret exists, so a fresh deployment never serves or
// changes the list publicly. Read it with `GET /api/subscribers` (JSON) or
// `GET /api/subscribers?format=csv`, and remove one address with
// `DELETE /api/subscribers` carrying `{"email": "..."}`.
const EXPORT_PAGE = 1000
const EXPORT_MAX_ROWS = 20_000

type Subscriber = { id: number; email: string; source: string; created_at: string }

// Hash both values before comparing so the check does not leak the token's
// length or fail early on the first differing byte.
async function tokenMatches(provided: string, expected: string) {
  const encoder = new TextEncoder()
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(provided)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ])
  const left = new Uint8Array(a)
  const right = new Uint8Array(b)
  let difference = 0
  for (let i = 0; i < left.length; i += 1) difference |= left[i] ^ right[i]
  return difference === 0
}

// Shared gate for the owner routes: 503 until the secret exists, 401 for a
// missing or wrong bearer token. Returns the response to send, or null when the
// caller may continue.
async function denied(c: Context<{ Bindings: Env }>) {
  const expected = c.env?.SUBSCRIBERS_TOKEN
  if (!expected) {
    return c.json({ error: 'The signup export is not configured.' }, 503)
  }

  const authorization = c.req.header('authorization') ?? ''
  const provided = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : ''
  if (!provided || !(await tokenMatches(provided, expected))) {
    return c.json({ error: 'Unauthorized.' }, 401, { 'WWW-Authenticate': 'Bearer' })
  }

  return null
}

function csvCell(value: string | number) {
  const text = String(value)
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

app.get('/api/subscribers', async (c) => {
  const blocked = await denied(c)
  if (blocked) return blocked

  const db = c.env?.DB
  if (!db) {
    return c.json({ error: 'The database is unavailable.' }, 503)
  }

  try {
    await ensureSchema(db)

    // D1 caps how many rows one query returns, so page through by id.
    const rows: Subscriber[] = []
    let cursor = 0
    while (rows.length < EXPORT_MAX_ROWS) {
      const page = await db
        .prepare('SELECT id, email, source, created_at FROM subscribers WHERE id > ? ORDER BY id LIMIT ?')
        .bind(cursor, EXPORT_PAGE)
        .all<Subscriber>()
      rows.push(...page.results)
      if (page.results.length < EXPORT_PAGE) break
      cursor = page.results[page.results.length - 1].id
    }

    if (c.req.query('format') === 'csv') {
      const lines = ['id,email,source,created_at']
      for (const row of rows) {
        lines.push([row.id, row.email, row.source, row.created_at].map(csvCell).join(','))
      }
      const filename = `subscribers-${new Date().toISOString().slice(0, 10)}.csv`
      return c.body(`${lines.join('\n')}\n`, 200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      })
    }

    return c.json(
      { count: rows.length, truncated: rows.length >= EXPORT_MAX_ROWS, subscribers: rows },
      200,
      { 'Cache-Control': 'no-store' },
    )
  } catch {
    return c.json({ error: 'Could not read the subscriber list.' }, 500)
  }
})

// Owner-only removal of a single address, e.g. a test signup. The body is JSON
// rather than a query string so an email address never lands in a request log.
app.delete('/api/subscribers', async (c) => {
  const blocked = await denied(c)
  if (blocked) return blocked

  const body = await c.req.json<{ email?: unknown }>().catch(() => null)
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
  if (!email || email.length > 254) {
    return c.json({ error: 'Provide the address to remove as {"email": "..."}.' }, 400)
  }

  const db = c.env?.DB
  if (!db) {
    return c.json({ error: 'The database is unavailable.' }, 503)
  }

  try {
    await ensureSchema(db)
    const result = await db.prepare('DELETE FROM subscribers WHERE email = ?').bind(email).run()
    const deleted = result.meta?.changes ?? 0
    if (deleted === 0) {
      return c.json({ error: 'That address is not on the list.' }, 404)
    }
    return c.json({ ok: true, deleted }, 200, { 'Cache-Control': 'no-store' })
  } catch {
    return c.json({ error: 'Could not remove that address.' }, 500)
  }
})

app.all('/api/*', (c) => c.json({ error: 'Not found.' }, 404))

app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw))

export default app
