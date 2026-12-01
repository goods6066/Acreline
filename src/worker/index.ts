import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'

// The Worker in front of the static site. Add API routes here; everything
// else falls through to the built assets (single-page-application mode).
type Env = {
  ASSETS: Fetcher
  DB?: D1Database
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

app.all('/api/*', (c) => c.json({ error: 'Not found.' }, 404))

app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw))

export default app
