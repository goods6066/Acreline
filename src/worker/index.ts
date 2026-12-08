import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'

import { privacyPage, termsPage } from './legal'
import { sendInviteEmail } from './mail'
import { connectionKey, takeSignupSlot } from './limits'
import { remainingInvites, reserveInvites, releaseInvites, secondsUntilReset } from './quota'

// The Worker in front of the static site. Add API routes here; everything
// else falls through to the built assets (single-page-application mode).
type Env = {
  ASSETS: Fetcher
  DB?: D1Database
  SUBSCRIBERS_TOKEN?: string
  RESEND_API_KEY?: string
  MAIL_FROM?: string
  MAIL_REPLY_TO?: string
}

const app = new Hono<{ Bindings: Env }>()

app.use('/api/*', bodyLimit({ maxSize: 16 * 1024, onError: (c) => c.json({ error: 'Request is too large.' }, 413) }))

app.get('/api/health', (c) =>
  c.json({ ok: true, database: Boolean(c.env?.DB), email: Boolean(c.env?.RESEND_API_KEY && c.env?.MAIL_FROM) }),
)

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
          created_at TEXT NOT NULL,
          invited_at TEXT
        )`,
      )
      .run()
      .then(() => db.prepare(
        // `ip` holds a hash of the connection address, not the address.
        `CREATE TABLE IF NOT EXISTS signup_attempts (
          ip TEXT PRIMARY KEY,
          window_start TEXT NOT NULL,
          count INTEGER NOT NULL
        )`,
      ).run())
      // One row per UTC day: the global ceiling on invite emails (quota.ts).
      .then(() => db.prepare(
        `CREATE TABLE IF NOT EXISTS mail_quota (
          day TEXT PRIMARY KEY,
          sent INTEGER NOT NULL
        )`,
      ).run())
      // Databases created before the invite email existed have no invited_at
      // column; add it in place. A database made above already has one, so the
      // duplicate-column error is the expected outcome and is swallowed.
      .then(() =>
        db.prepare('ALTER TABLE subscribers ADD COLUMN invited_at TEXT').run().catch((error: unknown) => {
          if (!/duplicate column/i.test(String(error))) throw error
        }),
      )
      .catch((error: unknown) => {
        schemas.delete(db)
        throw error
      })
    schemas.set(db, ready)
  }
  return ready
}

// Addresses the honeypot caught keep their own source: visible in the owner's
// export, never mailed by a signup or the backfill, and promoted to a normal
// row if the same address later arrives cleanly.
const HONEYPOT_SOURCE = 'landing-honeypot'

// Newsletter / waitlist capture. Emails are stored in the DB binding and a new
// address is sent the invite email the form promises. Duplicate addresses are
// accepted silently and get no second email, so the response cannot be used to
// check who is already on the list and a repeat submission cannot be used to
// mail someone repeatedly.
app.post('/api/subscribe', async (c) => {
  const body = await c.req.json<{ email?: unknown; acrel_ref?: unknown; company?: unknown }>().catch(() => null)
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
  // The hidden field no person can reach. `company` is what the first version
  // used and is still read, so a cached page keeps the protection it had.
  const trap =
    [body?.acrel_ref, body?.company].find((value): value is string => typeof value === 'string' && value.trim() !== '') ?? ''
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return c.json({ error: 'Enter a valid email address.' }, 400)
  }

  const db = c.env?.DB
  if (!db) {
    return c.json({ error: 'Signups are temporarily unavailable. Please try again later.' }, 503)
  }

  try {
    await ensureSchema(db)

    const slot = await takeSignupSlot(db, await connectionKey(c.req.raw.headers))
    if (!slot.allowed) {
      return c.json({ error: 'Too many signups from this connection. Try again later.' }, 429, {
        'Retry-After': '3600',
        'Cache-Control': 'no-store',
      })
    }

    const result = await db
      .prepare(
        // A flagged row left by the honeypot is promoted when the same address
        // arrives cleanly, so a bot planting an address can never keep its
        // owner from being mailed. A real duplicate still changes nothing.
        `INSERT INTO subscribers (email, source, created_at) VALUES (?, ?, ?)
         ON CONFLICT(email) DO UPDATE SET source = excluded.source
           WHERE subscribers.source = ? AND excluded.source = 'landing'`,
      )
      .bind(email, trap ? HONEYPOT_SOURCE : 'landing', new Date().toISOString(), HONEYPOT_SOURCE)
      .run()

    // Only a genuinely new row gets an email: a repeat submission is silent,
    // and sending never blocks or fails the signup. A honeypot hit is stored
    // but never mailed, so an autofill false positive keeps the address while
    // a script gets nothing from the form.
    if ((result.meta?.changes ?? 0) > 0 && !trap && c.env?.RESEND_API_KEY && c.env?.MAIL_FROM) {
      const sending = reserveInvites(db, 1)
        .then(async (granted) => {
          if (!granted) {
            console.error('invite email skipped: the daily cap is reached')
            return
          }
          const outcome = await sendInviteEmail(c.env, email, new URL(c.req.url).origin)
          if (outcome.sent) {
            // Recorded so the owner backfill never mails this address again.
            await db
              .prepare('UPDATE subscribers SET invited_at = ? WHERE email = ?')
              .bind(new Date().toISOString(), email)
              .run()
              .catch(() => {})
            return
          }
          // A skipped send is the normal unconfigured state; a failed one is
          // worth a log line and gives its slot back to the daily cap. The
          // visitor still sees a saved signup either way.
          await releaseInvites(db, 1).catch(() => {})
          if (outcome.reason !== 'not-configured') {
            console.error('invite email not sent:', outcome.reason)
          }
        })
        .catch((error: unknown) => {
          console.error('invite email failed', error)
        })
      try {
        c.executionCtx.waitUntil(sending)
      } catch {
        // No execution context (the test harness, or a runtime without one).
        // The promise is already running, so the signup is not held up either way.
      }
    }

    return c.json({ ok: true }, 200, { 'Cache-Control': 'no-store' })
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

// Owner-only backfill for everyone who signed up before the invite email
// existed. Each row is claimed (invited_at set) before it is mailed, so two
// calls cannot mail the same person, and a failed send is put back for the next
// call. A batch is also clamped to what is left of the global daily cap, which
// is what stops the form and the backfill together from spending the quota.
const INVITE_BATCH_DEFAULT = 20
const INVITE_BATCH_MAX = 100

app.post('/api/subscribers/invite', async (c) => {
  const blocked = await denied(c)
  if (blocked) return blocked

  if (!c.env?.RESEND_API_KEY || !c.env?.MAIL_FROM) {
    return c.json({ error: 'Email is not configured. Add RESEND_API_KEY and MAIL_FROM.' }, 503)
  }

  const db = c.env?.DB
  if (!db) {
    return c.json({ error: 'The database is unavailable.' }, 503)
  }

  const body = await c.req.json<{ limit?: unknown; dryRun?: unknown }>().catch(() => null)
  const rawLimit = body?.limit
  const requested = typeof rawLimit === 'number' && Number.isFinite(rawLimit) ? Math.floor(rawLimit) : INVITE_BATCH_DEFAULT
  const limit = Math.min(Math.max(requested, 1), INVITE_BATCH_MAX)
  const dryRun = body?.dryRun === true

  try {
    await ensureSchema(db)
    // Honeypot rows are not pending: the form could not vouch for them.
    const pendingSql = 'SELECT id, email FROM subscribers WHERE invited_at IS NULL AND source <> ? ORDER BY id LIMIT ?'
    const dailyRemaining = await remainingInvites(db)
    const batch = Math.min(limit, dailyRemaining)
    const pending =
      batch > 0
        ? await db.prepare(pendingSql).bind(HONEYPOT_SOURCE, batch).all<{ id: number; email: string }>()
        : { results: [] as { id: number; email: string }[] }

    const countPending = async () => {
      const { results } = await db
        .prepare('SELECT COUNT(*) AS pending FROM subscribers WHERE invited_at IS NULL AND source <> ?')
        .bind(HONEYPOT_SOURCE)
        .all<{ pending: number }>()
      return results[0]?.pending ?? 0
    }

    if (dryRun) {
      return c.json(
        {
          dryRun: true,
          wouldSend: pending.results.length,
          remaining: await countPending(),
          dailyRemaining,
          emails: pending.results.map((row) => row.email),
        },
        200,
        { 'Cache-Control': 'no-store' },
      )
    }

    const capReached = (remaining: number) =>
      c.json(
        { error: 'The daily email cap is reached. Try again after 00:00 UTC.', dailyRemaining: 0, remaining },
        429,
        { 'Retry-After': String(secondsUntilReset()), 'Cache-Control': 'no-store' },
      )

    if (pending.results.length === 0) {
      // Nothing to claim: the list is done, or the day's allowance is spent.
      const remaining = await countPending()
      if (remaining > 0) return capReached(remaining)
      return c.json({ ok: true, sent: 0, failed: 0, failures: [], remaining: 0 }, 200, { 'Cache-Control': 'no-store' })
    }

    // The reservation is the real gate: it is one atomic statement, so two
    // isolates cannot both spend the last slots of the day.
    const granted = await reserveInvites(db, pending.results.length)
    if (granted === 0) return capReached(await countPending())

    const origin = new URL(c.req.url).origin
    const claimedAt = new Date().toISOString()
    let sent = 0
    const failures: { email: string; reason?: string }[] = []

    for (const row of pending.results.slice(0, granted)) {
      const claim = await db
        .prepare('UPDATE subscribers SET invited_at = ? WHERE id = ? AND invited_at IS NULL')
        .bind(claimedAt, row.id)
        .run()
      if ((claim.meta?.changes ?? 0) === 0) {
        // Someone else claimed it, so its slot goes back.
        await releaseInvites(db, 1).catch(() => {})
        continue
      }

      const outcome = await sendInviteEmail(c.env, row.email, origin)
      if (outcome.sent) {
        sent += 1
      } else {
        await db.prepare('UPDATE subscribers SET invited_at = NULL WHERE id = ?').bind(row.id).run()
        await releaseInvites(db, 1).catch(() => {})
        failures.push({ email: row.email, reason: outcome.reason })
      }
    }

    return c.json(
      { ok: true, sent, failed: failures.length, failures, remaining: await countPending() },
      200,
      { 'Cache-Control': 'no-store' },
    )
  } catch {
    return c.json({ error: 'Could not send the invites.' }, 500)
  }
})

// Public opt-out. Anyone holding the address can remove it — that is what an
// unsubscribe has to allow — and the answer is the same whether or not the row
// existed, so the endpoint cannot be used to check who is on the list.
app.post('/api/unsubscribe', async (c) => {
  const body = await c.req.json<{ email?: unknown }>().catch(() => null)
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
  // Same shape check as the signup form: nothing else can be in the table, so
  // anything else is a bad request rather than a quiet no-op.
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return c.json({ error: 'Enter the address you subscribed with.' }, 400)
  }

  const db = c.env?.DB
  if (!db) {
    return c.json({ error: 'Unsubscribe is temporarily unavailable. Please try again later.' }, 503)
  }

  try {
    await ensureSchema(db)
    await db.prepare('DELETE FROM subscribers WHERE email = ?').bind(email).run()
    return c.json({ ok: true }, 200, { 'Cache-Control': 'no-store' })
  } catch {
    return c.json({ error: 'We could not remove that address. Please try again.' }, 500)
  }
})

// The page the email copy promises. The site is a single-page app with no
// router, so the Worker serves this one document itself.
const unsubscribePage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="dark" />
<meta name="robots" content="noindex" />
<title>Unsubscribe — Acreline AI</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: #0b0908; color: #f5f2ef; font: 15px/1.55 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { width: 100%; max-width: 440px; border-radius: 24px; padding: 32px; background: #151210; box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.06); }
  h1 { margin: 0 0 8px; font-size: 24px; letter-spacing: -0.02em; }
  p { margin: 0 0 20px; color: #a9a29b; }
  form { display: flex; gap: 8px; flex-wrap: wrap; }
  label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  input { flex: 1 1 220px; min-width: 0; height: 48px; padding: 0 16px; border: 0; border-radius: 14px; background: #0b0908; color: inherit; font: inherit; box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.12); }
  input:focus { outline: none; box-shadow: inset 0 0 0 1px rgb(255 122 69 / 0.7); }
  button { height: 48px; padding: 0 20px; border: 0; border-radius: 14px; background: #ff7a45; color: #170c06; font: inherit; font-weight: 600; cursor: pointer; }
  button:disabled { opacity: 0.6; cursor: default; }
  #status { margin: 16px 0 0; font-size: 14px; }
  #status.ok { color: #ffb547; }
  footer { margin: 24px 0 0; font-size: 13px; }
  a { color: #a9a29b; }
</style>
</head>
<body>
<main>
  <h1>Unsubscribe</h1>
  <p>We store only the email address you gave us. Enter it here and it is deleted from the list.</p>
  <form id="unsubscribe-form">
    <label for="email">Email</label>
    <input id="email" name="email" type="email" required autocomplete="email" placeholder="you@example.com" />
    <button type="submit">Unsubscribe</button>
  </form>
  <p id="status" role="status" aria-live="polite"></p>
  <footer><a href="/">Back to Acreline AI</a></footer>
</main>
<script>
  const form = document.getElementById('unsubscribe-form')
  const status = document.getElementById('status')
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const button = form.querySelector('button')
    button.disabled = true
    status.className = ''
    status.textContent = 'Removing…'
    try {
      const response = await fetch('/api/unsubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: document.getElementById('email').value }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || 'Something went wrong.')
      form.hidden = true
      status.className = 'ok'
      status.textContent = 'That address is off the list. You will not hear from us again.'
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Something went wrong.'
      button.disabled = false
    }
  })
</script>
</body>
</html>`

app.get('/unsubscribe', (c) => c.html(unsubscribePage, 200, { 'Cache-Control': 'no-store' }))

// The footer's legal links. Both are plain documents the Worker owns, so they
// resolve without the single-page app needing a router.
app.get('/privacy', (c) => c.html(privacyPage, 200, { 'Cache-Control': 'public, max-age=3600' }))
app.get('/terms', (c) => c.html(termsPage, 200, { 'Cache-Control': 'public, max-age=3600' }))

app.all('/api/*', (c) => c.json({ error: 'Not found.' }, 404))

app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw))

export default app
