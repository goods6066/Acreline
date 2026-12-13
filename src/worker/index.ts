import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'

import { setCookie } from 'hono/cookie'

import { createSession, endAllSessions, endSession, randomToken, RESET_MS, SESSION_COOKIE, SESSION_MS, sessionUser, sha256Hex } from './auth'
import { SOURCE as LIVE_SOURCE } from './cuyahoga'
import { ensureSchema } from './db'
import { runIngest } from './ingest'
import { privacyPage, termsPage } from './legal'
import { sendInviteEmail, sendResetEmail } from './mail'
import { connectionKey, takeAuthSlot, takeSignupSlot, type AuthBucket } from './limits'
import { forgotPage, resetPage } from './pages'
import { hashPassword, verifyPassword } from './password'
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

// The tables are created on first use, so a fresh D1 database works with no
// separate migration step. The statements live in src/worker/db.ts (and
// migrations/0002_accounts.sql for the accounts tables).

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

// ---------------------------------------------------------------------------
// Accounts: email and password only, no third party and no social login. The
// password is a PBKDF2 hash (password.ts), the session is a random token in an
// httpOnly cookie whose hash is in D1 (auth.ts), and a signed-in person can keep
// the deals they chose to save. Sign-up, sign-in and reset share the waitlist's
// per-connection limit, so none of them can be used to send unlimited email.
// ---------------------------------------------------------------------------

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MIN_PASSWORD_LENGTH = 10
const MAX_PASSWORD_LENGTH = 200
const MAX_DEAL_KEY = 400
const MAX_DEAL_NUMBERS = 12
const DEAL_KINDS = ['preview', 'calculator', 'live'] as const

type DealKind = (typeof DEAL_KINDS)[number]
type DealNumber = { label: string; value: number; format: string }
type SavedDealRow = {
  id: number
  deal_key: string
  kind: string
  title: string
  subtitle: string
  numbers: string
  saved_at: string
}

const noStore = { 'Cache-Control': 'no-store' }

function readEmail(value: unknown) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function passwordProblem(password: string) {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters for your password.`
  if (password.length > MAX_PASSWORD_LENGTH) return 'That password is too long.'
  return null
}

// One message per purpose. A limited request says how long to wait and nothing
// about who or what exists.
const LIMIT_MESSAGE: Record<AuthBucket, string> = {
  signup: 'Too many signups from this connection. Try again in an hour.',
  signin: 'Too many sign-in attempts from this connection. Try again in an hour.',
  forgot: 'Too many reset requests from this connection. Try again in an hour.',
  reset: 'Too many attempts from this connection. Try again in an hour.',
}

function limited(c: Context<{ Bindings: Env }>, bucket: AuthBucket) {
  return c.json({ error: LIMIT_MESSAGE[bucket] }, 429, { 'Retry-After': '3600', ...noStore })
}

function unavailable(c: Context<{ Bindings: Env }>) {
  return c.json({ error: 'Accounts are temporarily unavailable. Please try again later.' }, 503, noStore)
}

// httpOnly: page scripts cannot read it. Secure: never sent over plain http.
// SameSite=Lax: another site cannot make a signed-in browser post here.
function setSessionCookie(c: Context<{ Bindings: Env }>, token: string) {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: Math.floor(SESSION_MS / 1000),
  })
}

function clearSessionCookie(c: Context<{ Bindings: Env }>) {
  setCookie(c, SESSION_COOKIE, '', { httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: 0 })
}

// The numbers a deal was saved with. Only finite numbers and one of the five
// known formats get in, so the account page never has to guess how to show one.
function readDealNumbers(value: unknown): DealNumber[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_DEAL_NUMBERS) return null
  const numbers: DealNumber[] = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') return null
    const { label, value: amount, format } = entry as { label?: unknown; value?: unknown; format?: unknown }
    if (typeof label !== 'string' || label.length === 0 || label.length > 40) return null
    if (typeof amount !== 'number' || !Number.isFinite(amount)) return null
    if (format !== 'usd' && format !== 'usd2' && format !== 'pct' && format !== 'ratio' && format !== 'int') return null
    numbers.push({ label, value: amount, format })
  }
  return numbers
}

function dealFromRow(row: SavedDealRow) {
  let numbers: DealNumber[] = []
  try {
    const parsed: unknown = JSON.parse(row.numbers)
    if (Array.isArray(parsed)) numbers = parsed as DealNumber[]
  } catch {
    numbers = []
  }
  return {
    id: row.id,
    key: row.deal_key,
    kind: row.kind,
    title: row.title,
    subtitle: row.subtitle,
    numbers,
    savedAt: row.saved_at,
  }
}

app.post('/api/auth/signup', async (c) => {
  const body = await c.req.json<{ email?: unknown; password?: unknown }>().catch(() => null)
  const email = readEmail(body?.email)
  const password = typeof body?.password === 'string' ? body.password : ''
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
    return c.json({ error: 'Enter a valid email address.' }, 400, noStore)
  }
  const problem = passwordProblem(password)
  if (problem) return c.json({ error: problem }, 400, noStore)

  const db = c.env?.DB
  if (!db) return unavailable(c)

  try {
    await ensureSchema(db)
    const slot = await takeAuthSlot(db, await connectionKey(c.req.raw.headers), 'signup')
    if (!slot.allowed) return limited(c, 'signup')

    const existing = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).all<{ id: number }>()
    if (existing.results.length > 0) {
      return c.json({ error: 'An account with that address already exists. Sign in instead.' }, 409, noStore)
    }

    const passwordRecord = await hashPassword(password)
    await db
      .prepare('INSERT INTO users (email, password_hash, password_salt, iterations, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(email, passwordRecord.hash, passwordRecord.salt, passwordRecord.iterations, new Date().toISOString())
      .run()

    const created = await db
      .prepare('SELECT id, email FROM users WHERE email = ?')
      .bind(email)
      .all<{ id: number; email: string }>()
    const user = created.results[0]
    if (!user) return c.json({ error: 'We could not create your account. Please try again.' }, 500, noStore)

    const session = await createSession(db, user.id)
    setSessionCookie(c, session.token)
    return c.json({ user: { id: user.id, email: user.email } }, 201, noStore)
  } catch {
    return c.json({ error: 'We could not create your account. Please try again.' }, 500, noStore)
  }
})

app.post('/api/auth/signin', async (c) => {
  const body = await c.req.json<{ email?: unknown; password?: unknown }>().catch(() => null)
  const email = readEmail(body?.email)
  const password = typeof body?.password === 'string' ? body.password : ''
  if (!email || !password || email.length > 254) {
    return c.json({ error: 'Enter your email address and password.' }, 400, noStore)
  }

  const db = c.env?.DB
  if (!db) return unavailable(c)

  // One message for a wrong address and a wrong password, so the form does not
  // say which addresses have accounts.
  const rejected = () => c.json({ error: 'Email or password is not correct.' }, 401, noStore)

  try {
    await ensureSchema(db)
    const slot = await takeAuthSlot(db, await connectionKey(c.req.raw.headers), 'signin')
    if (!slot.allowed) return limited(c, 'signin')

    const found = await db
      .prepare('SELECT id, email, password_hash, password_salt, iterations FROM users WHERE email = ?')
      .bind(email)
      .all<{ id: number; email: string; password_hash: string; password_salt: string; iterations: number }>()
    const user = found.results[0]

    // An address with no account still costs one hash, so the reply time does
    // not say which addresses have accounts.
    if (!user) {
      await hashPassword(password)
      return rejected()
    }

    const ok = await verifyPassword(password, {
      hash: user.password_hash,
      salt: user.password_salt,
      iterations: user.iterations,
    })
    if (!ok) return rejected()

    const session = await createSession(db, user.id)
    setSessionCookie(c, session.token)
    return c.json({ user: { id: user.id, email: user.email } }, 200, noStore)
  } catch {
    return c.json({ error: 'We could not sign you in. Please try again.' }, 500, noStore)
  }
})

app.post('/api/auth/signout', async (c) => {
  const db = c.env?.DB
  if (db) {
    try {
      await ensureSchema(db)
      await endSession(db, c.req.raw.headers)
    } catch {
      // The cookie is cleared either way: the browser forgets the token even if
      // the row could not be deleted.
    }
  }
  clearSessionCookie(c)
  return c.json({ ok: true }, 200, noStore)
})

app.get('/api/auth/me', async (c) => {
  const db = c.env?.DB
  if (!db) return unavailable(c)
  try {
    await ensureSchema(db)
    return c.json({ user: await sessionUser(db, c.req.raw.headers) }, 200, noStore)
  } catch {
    return c.json({ error: 'Accounts are temporarily unavailable.' }, 500, noStore)
  }
})

// A reset link by email. The answer is the same for an address with an account
// and one without, so the page cannot be used to check who is registered, and a
// mail is only attempted for an account that exists.
app.post('/api/auth/forgot', async (c) => {
  const body = await c.req.json<{ email?: unknown }>().catch(() => null)
  const email = readEmail(body?.email)
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
    return c.json({ error: 'Enter a valid email address.' }, 400, noStore)
  }

  const db = c.env?.DB
  if (!db) return unavailable(c)

  const answer = () => c.json({ ok: true }, 200, noStore)

  try {
    await ensureSchema(db)
    const slot = await takeAuthSlot(db, await connectionKey(c.req.raw.headers), 'forgot')
    if (!slot.allowed) return limited(c, 'forgot')

    const found = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).all<{ id: number }>()
    const user = found.results[0]
    if (!user || !c.env?.RESEND_API_KEY || !c.env?.MAIL_FROM) return answer()

    const token = randomToken()
    const now = Date.now()
    // Asking again makes the previous unused link stop working, so only one is
    // ever live.
    await db
      .prepare('UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL')
      .bind(new Date(now).toISOString(), user.id)
      .run()
    await db
      .prepare('INSERT INTO password_resets (user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .bind(user.id, await sha256Hex(token), new Date(now).toISOString(), new Date(now + RESET_MS).toISOString())
      .run()

    // The daily cap is shared with the waitlist, so the site as a whole cannot
    // send more than INVITE_DAILY_CAP emails in a day.
    const sending = reserveInvites(db, 1)
      .then(async (granted) => {
        if (!granted) {
          console.error('password reset email skipped: the daily cap is reached')
          return
        }
        const outcome = await sendResetEmail(c.env, email, new URL(c.req.url).origin, token)
        if (outcome.sent) return
        await releaseInvites(db, 1).catch(() => {})
        if (outcome.reason !== 'not-configured') console.error('password reset email not sent:', outcome.reason)
      })
      .catch((error: unknown) => {
        console.error('password reset email failed', error)
      })
    try {
      c.executionCtx.waitUntil(sending)
    } catch {
      // No execution context (tests, or a runtime without one). The promise is
      // already running, so the request is not held up either way.
    }

    return answer()
  } catch {
    return c.json({ error: 'We could not send a reset link. Please try again.' }, 500, noStore)
  }
})

app.post('/api/auth/reset', async (c) => {
  const body = await c.req.json<{ token?: unknown; password?: unknown }>().catch(() => null)
  const token = typeof body?.token === 'string' ? body.token.trim() : ''
  const password = typeof body?.password === 'string' ? body.password : ''
  const badLink = () =>
    c.json({ error: 'That reset link is no longer valid. Request a new one.' }, 400, noStore)

  if (!token || token.length > 200) return badLink()
  const problem = passwordProblem(password)
  if (problem) return c.json({ error: problem }, 400, noStore)

  const db = c.env?.DB
  if (!db) return unavailable(c)

  try {
    await ensureSchema(db)
    const slot = await takeAuthSlot(db, await connectionKey(c.req.raw.headers), 'reset')
    if (!slot.allowed) return limited(c, 'reset')

    const tokenHash = await sha256Hex(token)
    const found = await db
      .prepare('SELECT id, user_id, expires_at, used_at FROM password_resets WHERE token_hash = ?')
      .bind(tokenHash)
      .all<{ id: number; user_id: number; expires_at: string; used_at: string | null }>()
    const reset = found.results[0]
    if (!reset || reset.used_at || Date.parse(reset.expires_at) <= Date.now()) return badLink()

    const passwordRecord = await hashPassword(password)
    // Claim the token first, so two submissions racing cannot both change it.
    const claim = await db
      .prepare('UPDATE password_resets SET used_at = ? WHERE id = ? AND used_at IS NULL')
      .bind(new Date().toISOString(), reset.id)
      .run()
    if ((claim.meta?.changes ?? 0) === 0) return badLink()

    await db
      .prepare('UPDATE users SET password_hash = ?, password_salt = ?, iterations = ? WHERE id = ?')
      .bind(passwordRecord.hash, passwordRecord.salt, passwordRecord.iterations, reset.user_id)
      .run()
    // Anyone signed in with the old password is signed out.
    await endAllSessions(db, reset.user_id)
    clearSessionCookie(c)
    return c.json({ ok: true }, 200, noStore)
  } catch {
    return c.json({ error: 'We could not reset that password. Please try again.' }, 500, noStore)
  }
})

// A signed-in person removing their own account. The four statements run as one
// batch, so a failure cannot leave a half-deleted account behind. Every clause
// is keyed by the session's own user id: this can never delete another account's
// rows, and the waitlist table is not named here at all.
app.delete('/api/auth/user', async (c) => {
  const db = c.env?.DB
  if (!db) return unavailable(c)

  try {
    await ensureSchema(db)
    const user = await sessionUser(db, c.req.raw.headers)
    if (!user) return c.json({ error: 'Sign in to delete your account.' }, 401, noStore)

    await db.batch([
      db.prepare('DELETE FROM saved_deals WHERE user_id = ?').bind(user.id),
      db.prepare('DELETE FROM password_resets WHERE user_id = ?').bind(user.id),
      db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
      db.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
    ])
    clearSessionCookie(c)
    return c.json({ ok: true }, 200, noStore)
  } catch {
    return c.json({ error: 'We could not delete your account. Please try again.' }, 500, noStore)
  }
})

// A signed-in person's saved deals, newest first. Every query carries the user
// id, so one account can never read or delete another account's rows.
app.get('/api/deals', async (c) => {
  const db = c.env?.DB
  if (!db) return unavailable(c)

  try {
    await ensureSchema(db)
    const user = await sessionUser(db, c.req.raw.headers)
    if (!user) return c.json({ error: 'Sign in to see your saved deals.' }, 401, noStore)

    const { results } = await db
      .prepare(
        `SELECT id, deal_key, kind, title, subtitle, numbers, saved_at
         FROM saved_deals WHERE user_id = ? ORDER BY saved_at DESC, id DESC`,
      )
      .bind(user.id)
      .all<SavedDealRow>()
    return c.json({ deals: results.map(dealFromRow) }, 200, noStore)
  } catch {
    return c.json({ error: 'We could not read your saved deals.' }, 500, noStore)
  }
})

app.post('/api/deals', async (c) => {
  const body = await c.req
    .json<{ key?: unknown; kind?: unknown; title?: unknown; subtitle?: unknown; numbers?: unknown }>()
    .catch(() => null)
  const key = typeof body?.key === 'string' ? body.key.trim() : ''
  const kind = typeof body?.kind === 'string' ? body.kind : ''
  const title = typeof body?.title === 'string' ? body.title.trim() : ''
  const subtitle = typeof body?.subtitle === 'string' ? body.subtitle.trim() : ''
  const numbers = readDealNumbers(body?.numbers)

  if (!key || key.length > MAX_DEAL_KEY) return c.json({ error: 'That deal is missing its key.' }, 400, noStore)
  if (!DEAL_KINDS.includes(kind as DealKind)) {
    return c.json({ error: 'That deal has an unknown kind.' }, 400, noStore)
  }
  if (!title || title.length > 160 || subtitle.length > 160) {
    return c.json({ error: 'That deal is missing its title.' }, 400, noStore)
  }
  if (!numbers) return c.json({ error: 'That deal has no numbers to save.' }, 400, noStore)

  const db = c.env?.DB
  if (!db) return unavailable(c)

  try {
    await ensureSchema(db)
    const user = await sessionUser(db, c.req.raw.headers)
    if (!user) return c.json({ error: 'Sign in to save a deal.' }, 401, noStore)

    // The same deal saved twice updates its row, so a double click or a second
    // visit never grows the list.
    await db
      .prepare(
        `INSERT INTO saved_deals (user_id, deal_key, kind, title, subtitle, numbers, saved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, deal_key) DO UPDATE SET
           kind = excluded.kind,
           title = excluded.title,
           subtitle = excluded.subtitle,
           numbers = excluded.numbers,
           saved_at = excluded.saved_at`,
      )
      .bind(user.id, key, kind, title, subtitle, JSON.stringify(numbers), new Date().toISOString())
      .run()

    const stored = await db
      .prepare(
        'SELECT id, deal_key, kind, title, subtitle, numbers, saved_at FROM saved_deals WHERE user_id = ? AND deal_key = ?',
      )
      .bind(user.id, key)
      .all<SavedDealRow>()
    const row = stored.results[0]
    if (!row) return c.json({ error: 'We could not save that deal.' }, 500, noStore)
    return c.json({ deal: dealFromRow(row) }, 201, noStore)
  } catch {
    return c.json({ error: 'We could not save that deal. Please try again.' }, 500, noStore)
  }
})

app.delete('/api/deals/:id', async (c) => {
  const id = Number.parseInt(c.req.param('id'), 10)
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: 'That saved deal does not exist.' }, 404, noStore)
  }

  const db = c.env?.DB
  if (!db) return unavailable(c)

  try {
    await ensureSchema(db)
    const user = await sessionUser(db, c.req.raw.headers)
    if (!user) return c.json({ error: 'Sign in to remove a saved deal.' }, 401, noStore)

    // The owner is part of the DELETE itself.
    const result = await db.prepare('DELETE FROM saved_deals WHERE id = ? AND user_id = ?').bind(id, user.id).run()
    if ((result.meta?.changes ?? 0) === 0) {
      return c.json({ error: 'That saved deal is not on your list.' }, 404, noStore)
    }
    return c.json({ ok: true }, 200, noStore)
  } catch {
    return c.json({ error: 'We could not remove that deal. Please try again.' }, 500, noStore)
  }
})

// ---------------------------------------------------------------------------
// The live feed. One public county source, read by the scheduled job in
// ingest.ts. A record shows only what the county gave us: where the county has
// no amount the card shows no amount, and no figure here is estimated. These
// rows are sales that already closed and were recorded, never properties for
// sale and never an asking price.
// ---------------------------------------------------------------------------

const FEED_LIMIT_DEFAULT = 24
const FEED_LIMIT_MAX = 60
const feedCache = { 'Cache-Control': 'public, max-age=300' }
// How old the last read may be before a visitor's request starts another one in
// the background. The county publishes monthly, so a day is already generous;
// it keeps the feed current when no cron trigger is attached to the deployment.
const REFRESH_AFTER_MS = 24 * 60 * 60 * 1000

const DEAL_COLUMNS = `id, deal_key, source, source_record_id, source_url, fetched_at, parcel_number, address, city,
  state, zip, sale_amount, sale_date, deed_type, property_type, beds, baths, living_area, certified_tax_total`

type CountyDealRow = {
  id: number
  deal_key: string
  source: string
  source_record_id: string
  source_url: string
  fetched_at: string
  parcel_number: string
  address: string
  city: string
  state: string
  zip: string | null
  sale_amount: number | null
  sale_date: string
  deed_type: string | null
  property_type: string | null
  beds: number | null
  baths: number | null
  living_area: number | null
  certified_tax_total: number | null
}

type IngestRunRow = {
  id: number
  source: string
  started_at: string
  finished_at: string | null
  pages: number
  fetched: number
  written: number
  error: string | null
}

function titleCase(value: string) {
  return value
    .toLowerCase()
    .replace(/(^|[\s-])([a-z])/g, (_match, lead: string, letter: string) => lead + letter.toUpperCase())
}

// The numbers a person can save with a record. Built once, here, so the browser
// can never add a figure the county did not publish.
function countyNumbers(row: CountyDealRow): DealNumber[] {
  const numbers: DealNumber[] = []
  if (row.sale_amount !== null) numbers.push({ label: 'Recorded sale', value: row.sale_amount, format: 'usd' })
  if (row.sale_amount !== null && row.living_area !== null && row.living_area > 0) {
    numbers.push({ label: 'Sale $/sqft', value: Math.round(row.sale_amount / row.living_area), format: 'usd' })
  }
  if (row.certified_tax_total !== null) {
    numbers.push({ label: 'County tax value', value: row.certified_tax_total, format: 'usd' })
  }
  if (row.beds !== null) numbers.push({ label: 'Beds', value: row.beds, format: 'int' })
  if (row.baths !== null) numbers.push({ label: 'Baths', value: row.baths, format: 'int' })
  if (row.living_area !== null) numbers.push({ label: 'Living area', value: row.living_area, format: 'int' })
  return numbers
}

function countyDeal(row: CountyDealRow) {
  const city = titleCase(row.city)
  const cityLine = `${city}, ${row.state}${row.zip ? ` ${row.zip}` : ''}`
  const pricePerSqft =
    row.sale_amount !== null && row.living_area !== null && row.living_area > 0
      ? Math.round(row.sale_amount / row.living_area)
      : null

  return {
    id: row.id,
    key: row.deal_key,
    title: row.address,
    cityLine,
    city,
    state: row.state,
    zip: row.zip,
    parcel: row.parcel_number,
    saleDate: row.sale_date,
    deedType: row.deed_type,
    propertyType: row.property_type,
    saleAmount: row.sale_amount,
    pricePerSqft,
    certifiedTaxTotal: row.certified_tax_total,
    beds: row.beds,
    baths: row.baths,
    livingArea: row.living_area,
    numbers: countyNumbers(row),
    sourceUrl: row.source_url,
    readOn: row.fetched_at,
  }
}

function liveSource() {
  return {
    id: LIVE_SOURCE.id,
    name: LIVE_SOURCE.name,
    publisher: LIVE_SOURCE.publisher,
    pageUrl: LIVE_SOURCE.pageUrl,
    update: LIVE_SOURCE.update,
    disclaimer: LIVE_SOURCE.disclaimer,
  }
}

// Whether the source is due another read. A table that has never been read is
// due; so is one whose last read is a day old. This is what keeps the feed
// current when no cron trigger is attached to the deployment.
export function refreshDue(lastStartedAt: string | null | undefined, now: number) {
  if (!lastStartedAt) return true
  const started = Date.parse(lastStartedAt)
  if (!Number.isFinite(started)) return true
  return now - started >= REFRESH_AFTER_MS
}

// Start a read in the background, without holding up the answer. No execution
// context (tests, or a runtime without one) means no fetch.
function refreshInBackground(c: Context<{ Bindings: Env }>) {
  let context: { waitUntil(promise: Promise<unknown>): void } | undefined
  try {
    context = c.executionCtx
  } catch {
    context = undefined
  }
  if (!context) return
  context.waitUntil(runIngest(c.env as Env))
}

app.get('/api/live-deals', async (c) => {
  const requested = Number.parseInt(c.req.query('limit') ?? '', 10)
  const limit = Number.isFinite(requested)
    ? Math.min(Math.max(requested, 1), FEED_LIMIT_MAX)
    : FEED_LIMIT_DEFAULT
  const source = liveSource()

  const db = c.env?.DB
  if (!db) return c.json({ source, deals: [], total: 0, latestSaleDate: null, lastRun: null }, 200, feedCache)

  try {
    await ensureSchema(db)
    const rows = await db
      .prepare(`SELECT ${DEAL_COLUMNS} FROM county_deals WHERE source = ? ORDER BY sale_date DESC, id DESC LIMIT ?`)
      .bind(LIVE_SOURCE.id, limit)
      .all<CountyDealRow>()
    const stats = await db
      .prepare('SELECT COUNT(*) AS total, MAX(sale_date) AS newest FROM county_deals WHERE source = ?')
      .bind(LIVE_SOURCE.id)
      .all<{ total: number; newest: string | null }>()
    const runs = await db
      .prepare(
        'SELECT id, source, started_at, finished_at, pages, fetched, written, error FROM ingest_runs ORDER BY id DESC LIMIT 1',
      )
      .all<IngestRunRow>()

    const total = stats.results[0]?.total ?? 0
    if (refreshDue(runs.results[0]?.started_at, Date.now())) refreshInBackground(c)

    return c.json(
      {
        source,
        deals: rows.results.map(countyDeal),
        total,
        latestSaleDate: stats.results[0]?.newest ?? null,
        lastRun: runs.results[0] ?? null,
      },
      200,
      feedCache,
    )
  } catch {
    return c.json(
      { source, deals: [], total: 0, latestSaleDate: null, lastRun: null, error: 'The county feed is unavailable.' },
      503,
      noStore,
    )
  }
})

app.get('/api/live-deals/:id', async (c) => {
  const id = Number.parseInt(c.req.param('id'), 10)
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'That record does not exist.' }, 404, noStore)

  const db = c.env?.DB
  if (!db) return c.json({ error: 'The county feed is unavailable.' }, 503, noStore)

  try {
    await ensureSchema(db)
    const found = await db
      .prepare(`SELECT ${DEAL_COLUMNS} FROM county_deals WHERE id = ? AND source = ?`)
      .bind(id, LIVE_SOURCE.id)
      .all<CountyDealRow>()
    const row = found.results[0]
    if (!row) return c.json({ error: 'That record does not exist.' }, 404, noStore)
    return c.json({ deal: countyDeal(row) }, 200, feedCache)
  } catch {
    return c.json({ error: 'The county feed is unavailable.' }, 503, noStore)
  }
})

// A manual run, for the owner. It is shut until SUBSCRIBERS_TOKEN exists, and it
// never shows or changes that secret. The daily cron does not use this route.
app.post('/api/ingest', async (c) => {
  const blocked = await denied(c)
  if (blocked) return blocked

  const result = await runIngest(c.env as Env)
  return c.json({ ok: !result.error, ...result }, result.error ? 502 : 200, noStore)
})

// The two plain pages the reset email needs. Like /unsubscribe, the Worker
// serves them itself because the site has no router.
app.get('/forgot', (c) => c.html(forgotPage, 200, { 'Cache-Control': 'no-store' }))
app.get('/reset', (c) => c.html(resetPage(c.req.query('token') ?? ''), 200, { 'Cache-Control': 'no-store' }))

app.all('/api/*', (c) => c.json({ error: 'Not found.' }, 404))

app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw))

// Cloudflare calls `scheduled` on the module's default export for the cron in
// wrangler.jsonc. The handler never throws into the runtime: a failed run leaves
// an error on its ingest_runs row and the next tick tries again.
type ScheduledArgs = [controller: { scheduledTime: number; cron: string }, env: Env, context: { waitUntil(promise: Promise<unknown>): void }]

const worker = app as typeof app & { scheduled?: (...args: ScheduledArgs) => void }
worker.scheduled = (_controller, env, context) => {
  context.waitUntil(runIngest(env))
}

export default worker
