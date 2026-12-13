import { expect, spyOn, test } from 'bun:test'
import app from '../src/worker/index'

const routes = ['/api/subscribe']

type Recorded = { sql: string; params: unknown[] }
type Row = { id: number; email: string; source: string; created_at: string }

// Minimal stand-in for a D1 binding: records statements so tests can check the
// SQL the Worker runs without needing workerd or a real database.
function fakeDb({
  changes = 1,
  fail = false,
  rows = [],
  respond,
}: {
  changes?: number
  fail?: boolean
  rows?: Row[]
  // Answer a query by its SQL, for tests about the limiter and the backfill.
  respond?: (sql: string) => Record<string, unknown>[] | undefined
} = {}) {
  const statements: Recorded[] = []
  const db = {
    prepare(sql: string) {
      return {
        bind(...params: unknown[]) {
          return {
            run: async () => {
              if (fail) throw new Error('database unavailable')
              statements.push({ sql, params })
              return { success: true, meta: { changes } }
            },
            all: async () => {
              if (fail) throw new Error('database unavailable')
              statements.push({ sql, params })
              return { success: true, results: respond?.(sql) ?? rows }
            },
          }
        },
        all: async () => {
          if (fail) throw new Error('database unavailable')
          statements.push({ sql, params: [] })
          return { success: true, results: respond?.(sql) ?? rows }
        },
        run: async () => {
          if (fail) throw new Error('database unavailable')
          statements.push({ sql, params: [] })
          return { success: true, meta: { changes: 0 } }
        },
      }
    },
  }
  return { db: db as unknown as D1Database, statements }
}

test('malformed public form input is rejected with JSON rather than a server error', async () => {
  for (const route of routes) {
    for (const body of ['null', '[]', '{}', '{', '{"email": {}}']) {
      const response = await app.request(`https://example.test${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      })
      expect(response.status).toBeGreaterThanOrEqual(400)
      expect(response.status).toBeLessThan(500)
      expect((await response.json()).error).toBeString()
    }
  }
})

test('oversized requests and unknown API routes never fall through to HTML', async () => {
  const oversized = await app.request(`https://example.test${routes[0]}`, {
    method: 'POST',
    body: 'x'.repeat(20_000),
  })
  expect(oversized.status).toBe(413)
  const missing = await app.request('https://example.test/api/missing')
  expect(missing.status).toBe(404)
  expect((await missing.json()).error).toBeString()
})

test('a valid address is stored once, lowercased, and the table is created only once', async () => {
  const { db, statements } = fakeDb()
  const request = (email: string) =>
    app.request(
      `https://example.test${routes[0]}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      },
      { DB: db } as never,
    )

  const first = await request('  Reader@Example.com  ')
  expect(first.status).toBe(200)
  expect(await first.json()).toEqual({ ok: true })

  const second = await request('reader@example.com')
  expect(second.status).toBe(200)

  const seeds = statements.filter((s) => s.sql.trimStart().startsWith('CREATE TABLE IF NOT EXISTS subscribers'))
  const inserts = statements.filter((s) => s.sql.trimStart().startsWith('INSERT INTO subscribers'))
  expect(seeds).toHaveLength(1)
  expect(inserts).toHaveLength(2)
  expect(inserts[0].params[0]).toBe('reader@example.com')
  expect(inserts[0].params[1]).toBe('landing')
  expect(inserts[0].params[2]).toBeString()
})

test('duplicate addresses and database failures stay JSON and never 500 silently', async () => {
  const duplicate = fakeDb({ changes: 0 })
  const duplicateResponse = await app.request(
    `https://example.test${routes[0]}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'again@example.com' }),
    },
    { DB: duplicate.db } as never,
  )
  expect(duplicateResponse.status).toBe(200)
  expect(await duplicateResponse.json()).toEqual({ ok: true })

  const broken = fakeDb({ fail: true })
  const brokenResponse = await app.request(
    `https://example.test${routes[0]}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'again@example.com' }),
    },
    { DB: broken.db } as never,
  )
  expect(brokenResponse.status).toBe(500)
  expect((await brokenResponse.json()).error).toBeString()
})

const exportUrl = 'https://example.test/api/subscribers'
const exportToken = 'a-long-random-owner-token'
const sampleRows: Row[] = [
  { id: 1, email: 'first@example.com', source: 'landing', created_at: '2026-11-01T10:00:00.000Z' },
  { id: 2, email: 'second@example.com', source: 'landing', created_at: '2026-11-02T10:00:00.000Z' },
]

test('the signup export stays shut until a token secret is configured', async () => {
  const { db, statements } = fakeDb({ rows: sampleRows })
  const response = await app.request(exportUrl, {}, { DB: db } as never)
  expect(response.status).toBe(503)
  expect((await response.json()).error).toBeString()
  expect(statements).toHaveLength(0)
})

test('the signup export rejects missing, wrong and non-bearer credentials', async () => {
  const { db } = fakeDb({ rows: sampleRows })
  const env = { DB: db, SUBSCRIBERS_TOKEN: exportToken } as never
  for (const headers of [{}, { authorization: 'Bearer wrong-token' }, { authorization: `Basic ${exportToken}` }]) {
    const response = await app.request(exportUrl, { headers }, env)
    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe('Bearer')
    expect((await response.json()).error).toBeString()
  }
})

test('the owner token returns the rows as JSON and as CSV', async () => {
  const { db } = fakeDb({ rows: sampleRows })
  const env = { DB: db, SUBSCRIBERS_TOKEN: exportToken } as never
  const headers = { authorization: `Bearer ${exportToken}` }

  const json = await app.request(exportUrl, { headers }, env)
  expect(json.status).toBe(200)
  expect(json.headers.get('cache-control')).toBe('no-store')
  expect(await json.json()).toEqual({ count: 2, truncated: false, subscribers: sampleRows })

  const csv = await app.request(`${exportUrl}?format=csv`, { headers }, env)
  expect(csv.status).toBe(200)
  expect(csv.headers.get('content-type')).toStartWith('text/csv')
  expect(csv.headers.get('content-disposition')).toContain('attachment')
  expect(await csv.text()).toBe(
    'id,email,source,created_at\n' +
      '1,first@example.com,landing,2026-11-01T10:00:00.000Z\n' +
      '2,second@example.com,landing,2026-11-02T10:00:00.000Z\n',
  )
})

test('the authenticated export reports a database failure as JSON', async () => {
  const broken = fakeDb({ fail: true })
  const env = { DB: broken.db, SUBSCRIBERS_TOKEN: exportToken } as never
  const failure = await app.request(exportUrl, { headers: { authorization: `Bearer ${exportToken}` } }, env)
  expect(failure.status).toBe(500)
  expect((await failure.json()).error).toBeString()

  const noBinding = await app.request(exportUrl, { headers: { authorization: `Bearer ${exportToken}` } }, { SUBSCRIBERS_TOKEN: exportToken } as never)
  expect(noBinding.status).toBe(503)
})

const deleteHeaders = { authorization: `Bearer ${exportToken}`, 'Content-Type': 'application/json' }
const deleteRequest = (email: unknown, env: unknown) =>
  app.request(
    exportUrl,
    { method: 'DELETE', headers: deleteHeaders, body: JSON.stringify({ email }) },
    env as never,
  )

test('removing an address stays shut until a token secret is configured', async () => {
  const { db, statements } = fakeDb()
  const response = await deleteRequest('first@example.com', { DB: db })
  expect(response.status).toBe(503)
  expect((await response.json()).error).toBeString()
  expect(statements).toHaveLength(0)
})

test('removing an address rejects missing, wrong and non-bearer credentials', async () => {
  const { db, statements } = fakeDb()
  const env = { DB: db, SUBSCRIBERS_TOKEN: exportToken }
  for (const authorization of [undefined, 'Bearer wrong-token', `Basic ${exportToken}`]) {
    const response = await app.request(
      exportUrl,
      {
        method: 'DELETE',
        headers: authorization ? { authorization, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'first@example.com' }),
      },
      env as never,
    )
    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe('Bearer')
  }
  expect(statements).toHaveLength(0)
})

test('the owner token removes exactly one lowercased address', async () => {
  const { db, statements } = fakeDb({ changes: 1 })
  const response = await deleteRequest('  First@Example.com ', { DB: db, SUBSCRIBERS_TOKEN: exportToken })
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ ok: true, deleted: 1 })

  const deletes = statements.filter((s) => s.sql.trimStart().startsWith('DELETE FROM'))
  expect(deletes).toHaveLength(1)
  expect(deletes[0].params).toEqual(['first@example.com'])
})

test('removing an address that is not on the list says so', async () => {
  const { db } = fakeDb({ changes: 0 })
  const response = await deleteRequest('missing@example.com', { DB: db, SUBSCRIBERS_TOKEN: exportToken })
  expect(response.status).toBe(404)
  expect((await response.json()).error).toBeString()
})

test('removing an address with no email never reaches the database', async () => {
  const { db, statements } = fakeDb()
  const env = { DB: db, SUBSCRIBERS_TOKEN: exportToken }
  for (const email of [undefined, '', '   ', 42, 'x'.repeat(300)]) {
    const response = await deleteRequest(email, env)
    expect(response.status).toBe(400)
    expect((await response.json()).error).toBeString()
  }
  expect(statements).toHaveLength(0)
})

test('a database failure during removal is reported as JSON', async () => {
  const broken = fakeDb({ fail: true })
  const response = await deleteRequest('first@example.com', { DB: broken.db, SUBSCRIBERS_TOKEN: exportToken })
  expect(response.status).toBe(500)
  expect((await response.json()).error).toBeString()

  const noBinding = await deleteRequest('first@example.com', { SUBSCRIBERS_TOKEN: exportToken })
  expect(noBinding.status).toBe(503)
})

const unsubscribeUrl = 'https://example.test/api/unsubscribe'
const unsubscribe = (email: unknown, env: unknown) =>
  app.request(
    unsubscribeUrl,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) },
    env as never,
  )

test('the opt-out page is served as HTML with a working form', async () => {
  const response = await app.request('https://example.test/unsubscribe')
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toStartWith('text/html')
  const html = await response.text()
  expect(html).toContain('<form id="unsubscribe-form">')
  expect(html).toContain("fetch('/api/unsubscribe'")
  expect(html).toContain('name="robots" content="noindex"')
})

test('the footer legal pages are served as HTML and promise only the address is stored', async () => {
  const privacy = await app.request('https://example.test/privacy')
  expect(privacy.status).toBe(200)
  expect(privacy.headers.get('content-type')).toStartWith('text/html')
  const privacyHtml = await privacy.text()
  expect(privacyHtml).toContain('<h1>Privacy</h1>')
  expect(privacyHtml).toContain('we store the email address you submit, and nothing else about you')
  expect(privacyHtml).toContain('href="/unsubscribe"')
  // The account can be deleted by its owner, and the page says so.
  expect(privacyHtml).toContain('delete their account on the account page')
  // The anti-abuse counter is documented rather than hidden, and it holds a
  // hash of the connection rather than the connection's address.
  expect(privacyHtml).toContain('anti-abuse counter')
  expect(privacyHtml).toContain('one-way hash')
  expect(privacyHtml).not.toContain("connection's IP address")

  const terms = await app.request('https://example.test/terms')
  expect(terms.status).toBe(200)
  expect(terms.headers.get('content-type')).toStartWith('text/html')
  const termsHtml = await terms.text()
  expect(termsHtml).toContain('<h1>Terms</h1>')
  expect(termsHtml).toContain('$39.99')
  expect(termsHtml).toContain('href="/privacy"')
  // Neither page may be swallowed by the single-page app shell.
  expect(privacyHtml).not.toContain('<div id="root">')
  expect(termsHtml).not.toContain('<div id="root">')
})

test('opting out deletes the address after normalising it like a signup', async () => {
  const { db, statements } = fakeDb({ changes: 1 })
  const response = await unsubscribe('  Reader@Example.com ', { DB: db })
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ ok: true })
  expect(response.headers.get('cache-control')).toBe('no-store')

  const deletes = statements.filter((s) => s.sql.trimStart().startsWith('DELETE FROM'))
  expect(deletes).toHaveLength(1)
  expect(deletes[0].params).toEqual(['reader@example.com'])
})

test('opting out answers the same for an unknown address so the list cannot be probed', async () => {
  const { db } = fakeDb({ changes: 0 })
  const response = await unsubscribe('missing@example.com', { DB: db })
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ ok: true })
})

test('opting out without a usable address never reaches the database', async () => {
  const { db, statements } = fakeDb()
  for (const email of [undefined, '', '   ', 42, 'nope', 'a@b', 'x'.repeat(300)]) {
    const response = await unsubscribe(email, { DB: db })
    expect(response.status).toBe(400)
    expect((await response.json()).error).toBeString()
  }
  expect(statements).toHaveLength(0)
})

test('opting out reports a missing database and a failed delete', async () => {
  const noBinding = await unsubscribe('reader@example.com', {})
  expect(noBinding.status).toBe(503)

  const broken = fakeDb({ fail: true })
  const failure = await unsubscribe('reader@example.com', { DB: broken.db })
  expect(failure.status).toBe(500)
  expect((await failure.json()).error).toBeString()
})

test('a missing database binding reports unavailability instead of pretending to save', async () => {
  const response = await app.request(`https://example.test${routes[0]}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'reader@example.com' }),
  })
  expect(response.status).toBe(503)
  expect((await response.json()).error).toBeString()
})

const inviteSubject = 'You are on the Acreline list'

type MailCall = {
  url: string
  authorization: string
  body: { from: string; to: string[]; subject: string; text: string; html: string; reply_to?: string }
}

// Stands in for Resend so tests can see exactly what would go over the wire.
function stubResend(status = 200) {
  const calls: MailCall[] = []
  const original = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>
    calls.push({
      url: String(input),
      authorization: headers.Authorization ?? headers.authorization ?? '',
      body: JSON.parse(String(init?.body ?? '{}')) as MailCall['body'],
    })
    const payload = status === 200 ? { id: 'email_test_123' } : { message: 'sender domain is not verified' }
    return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  return { calls, restore: () => (globalThis.fetch = original) }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const signup = (email: string, env: unknown) =>
  app.request(
    `https://example.test${routes[0]}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) },
    env as never,
  )

test('a new signup sends one invite email that links the opt-out on its own origin', async () => {
  const resend = stubResend()
  try {
    const { db } = fakeDb({ changes: 1 })
    const response = await signup('  Reader@Example.com  ', {
      DB: db,
      RESEND_API_KEY: 're_test_key',
      MAIL_FROM: 'Acreline AI <invites@example.test>',
      MAIL_REPLY_TO: 'hello@example.test',
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    await settle()

    expect(resend.calls).toHaveLength(1)
    expect(resend.calls[0].url).toBe('https://api.resend.com/emails')
    expect(resend.calls[0].authorization).toBe('Bearer re_test_key')
    expect(resend.calls[0].body.from).toBe('Acreline AI <invites@example.test>')
    expect(resend.calls[0].body.to).toEqual(['reader@example.com'])
    expect(resend.calls[0].body.subject).toBe(inviteSubject)
    expect(resend.calls[0].body.reply_to).toBe('hello@example.test')
    expect(resend.calls[0].body.html).toContain('href="https://example.test/unsubscribe"')
    expect(resend.calls[0].body.text).toContain('https://example.test/unsubscribe')
  } finally {
    resend.restore()
  }
})

test('repeat signups, an unconfigured sender and a Resend failure never mail twice or fail the signup', async () => {
  const resend = stubResend()
  const quiet = spyOn(console, 'error').mockImplementation(() => {})
  try {
    // Already on the list: the insert changes nothing, so nothing is sent.
    const duplicate = await signup('again@example.com', { DB: fakeDb({ changes: 0 }).db, RESEND_API_KEY: 're_test_key', MAIL_FROM: 'A <a@example.test>' })
    expect(duplicate.status).toBe(200)
    await settle()
    expect(resend.calls).toHaveLength(0)

    // No key or no sender: signups keep working and no request is attempted.
    const unconfigured = await signup('reader@example.com', { DB: fakeDb({ changes: 1 }).db })
    expect(unconfigured.status).toBe(200)
    await settle()
    expect(resend.calls).toHaveLength(0)

    // A provider error is logged, never surfaced to the visitor.
    const failing = stubResend(500)
    try {
      const broken = await signup('reader@example.com', { DB: fakeDb({ changes: 1 }).db, RESEND_API_KEY: 're_test_key', MAIL_FROM: 'A <a@example.test>' })
      expect(broken.status).toBe(200)
      expect(await broken.json()).toEqual({ ok: true })
      await settle()
      expect(failing.calls).toHaveLength(1)
      expect(quiet).toHaveBeenCalled()
    } finally {
      failing.restore()
    }
  } finally {
    quiet.mockRestore()
    resend.restore()
  }
})

test('the invite escapes the address it echoes into the HTML body', async () => {
  const { inviteEmail } = await import('../src/worker/mail')
  const { html, text } = inviteEmail('a"<script>@example.com', 'https://example.test')
  expect(html).not.toContain('<script>')
  expect(html).toContain('a&quot;&lt;script&gt;@example.com')
  expect(text).toContain('a"<script>@example.com')
})

test('the health check reports whether email is configured', async () => {
  const off = await app.request('https://example.test/api/health', {}, { DB: fakeDb().db } as never)
  expect(await off.json()).toEqual({ ok: true, database: true, email: false })

  const on = await app.request(
    'https://example.test/api/health',
    {},
    { DB: fakeDb().db, RESEND_API_KEY: 're_test_key', MAIL_FROM: 'A <a@example.test>' } as never,
  )
  expect(await on.json()).toEqual({ ok: true, database: true, email: true })
})

// The honeypot and the limiter both look at the request, so these posts carry a
// connection IP the way Cloudflare would.
const signupFrom = (body: unknown, env: unknown, ip = '203.0.113.9') =>
  app.request(
    `https://example.test${routes[0]}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
      body: JSON.stringify(body),
    },
    env as never,
  )

test('the hidden honeypot field stores the address flagged and mails nothing', async () => {
  const resend = stubResend()
  try {
    const { db, statements } = fakeDb({ changes: 1 })
    const response = await signupFrom(
      { email: 'bot@example.com', acrel_ref: 'Acme Bot Company' },
      { DB: db, RESEND_API_KEY: 're_test_key', MAIL_FROM: 'A <a@example.test>' },
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    await settle()
    const inserts = statements.filter((s) => s.sql.startsWith('INSERT INTO subscribers'))
    expect(inserts).toHaveLength(1)
    expect(inserts[0].params[1]).toBe('landing-honeypot')
    // A flagged row must not spend a slot of the day's mail allowance either.
    expect(statements.some((s) => s.sql.includes('INSERT INTO mail_quota'))).toBe(false)
    expect(resend.calls).toHaveLength(0)
  } finally {
    resend.restore()
  }
})

test('the earlier honeypot field name still flags a cached page', async () => {
  const resend = stubResend()
  try {
    const { db, statements } = fakeDb({ changes: 1 })
    const response = await signupFrom(
      { email: 'bot@example.com', company: 'Acme Bot Company' },
      { DB: db, RESEND_API_KEY: 're_test_key', MAIL_FROM: 'A <a@example.test>' },
    )
    expect(response.status).toBe(200)
    await settle()
    expect(statements.some((s) => s.sql.includes('INSERT INTO subscribers') && s.params[1] === 'landing-honeypot')).toBe(true)
    expect(resend.calls).toHaveLength(0)
  } finally {
    resend.restore()
  }
})

test('one connection cannot mint more signups than the hourly limit', async () => {
  const { SIGNUP_LIMIT, windowStart } = await import('../src/worker/limits')
  const resend = stubResend()
  const { db, statements } = fakeDb({
    changes: 1,
    respond: (sql) => (sql.includes('FROM signup_attempts') ? [{ window_start: windowStart(), count: SIGNUP_LIMIT }] : undefined),
  })
  try {
    const response = await signupFrom(
      { email: 'reader@example.com' },
      { DB: db, RESEND_API_KEY: 're_test_key', MAIL_FROM: 'A <a@example.test>' },
    )
    expect(response.status).toBe(429)
    expect(response.headers.get('retry-after')).toBe('3600')
    expect((await response.json()).error).toBeString()
    await settle()
    expect(statements.some((s) => s.sql.includes('INSERT INTO subscribers'))).toBe(false)
    expect(resend.calls).toHaveLength(0)
  } finally {
    resend.restore()
  }
})

test('a connection under the limit is counted before its address is stored', async () => {
  const { db, statements } = fakeDb({ changes: 1 })
  const response = await signupFrom({ email: 'reader@example.com', company: '' }, { DB: db })
  expect(response.status).toBe(200)
  expect(statements.some((s) => s.sql.includes('INSERT INTO signup_attempts'))).toBe(true)
  expect(statements.some((s) => s.sql.includes('INSERT INTO subscribers'))).toBe(true)
})

test('the rate limiter counts a hash of the connection, never the address', async () => {
  const { db, statements } = fakeDb({ changes: 1 })
  const ip = '198.51.100.7'
  const response = await signupFrom({ email: 'reader@example.com' }, { DB: db }, ip)
  expect(response.status).toBe(200)

  const counted = statements.filter((s) => s.sql.includes('signup_attempts') && s.params.length > 0)
  // The lookup and the write use the same key, so the limit is unchanged.
  expect(counted.length).toBeGreaterThan(0)
  for (const statement of counted) {
    expect(statement.params[0]).not.toBe(ip)
    expect(statement.params[0]).toMatch(/^[0-9a-f]{64}$/)
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ip))
  const expectedDigest = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  expect(counted[0].params[0]).toBe(expectedDigest)

  // Nothing written about the subscriber carries the address either.
  for (const statement of statements) {
    expect(statement.params).not.toContain(ip)
  }
})

test('an address whose invite went out is marked so the backfill skips it', async () => {
  const resend = stubResend()
  const { db, statements } = fakeDb({ changes: 1 })
  try {
    await signupFrom({ email: 'reader@example.com' }, { DB: db, RESEND_API_KEY: 're_test_key', MAIL_FROM: 'A <a@example.test>' })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(statements.some((s) => s.sql.startsWith('UPDATE subscribers SET invited_at = ?'))).toBe(true)
    // The send drew one slot from the global daily counter.
    expect(statements.some((s) => s.sql.includes('INSERT INTO mail_quota'))).toBe(true)
    expect(statements.some((s) => s.sql.includes('UPDATE mail_quota'))).toBe(false)
  } finally {
    resend.restore()
  }
})

test('the daily cap stops signup mail without failing the signup', async () => {
  const { INVITE_DAILY_CAP } = await import('../src/worker/quota')
  const resend = stubResend()
  const quiet = spyOn(console, 'error').mockImplementation(() => {})
  try {
    const { db, statements } = fakeDb({
      changes: 1,
      respond: (sql) => (sql.startsWith('SELECT sent FROM mail_quota') ? [{ sent: INVITE_DAILY_CAP }] : undefined),
    })
    const response = await signupFrom(
      { email: 'reader@example.com' },
      { DB: db, RESEND_API_KEY: 're_test_key', MAIL_FROM: 'A <a@example.test>' },
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    await settle()
    expect(statements.some((s) => s.sql.includes('INSERT INTO subscribers'))).toBe(true)
    expect(statements.some((s) => s.sql.includes('INSERT INTO mail_quota'))).toBe(false)
    expect(resend.calls).toHaveLength(0)
    expect(quiet).toHaveBeenCalled()
  } finally {
    quiet.mockRestore()
    resend.restore()
  }
})

const inviteUrl = 'https://example.test/api/subscribers/invite'
const ownerEnv = { SUBSCRIBERS_TOKEN: exportToken }
const mailEnv = { RESEND_API_KEY: 're_test_key', MAIL_FROM: 'A <a@example.test>' }
const inviteRequest = (body: unknown, env: unknown) =>
  app.request(
    inviteUrl,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${exportToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    env as never,
  )

const pendingRows = [
  { id: 3, email: 'early@example.com' },
  { id: 4, email: 'earlier@example.com' },
]

test('the backfill needs the owner token and a configured sender', async () => {
  const { db } = fakeDb()
  const noToken = await inviteRequest({}, { DB: db })
  expect(noToken.status).toBe(503)

  const wrongToken = await app.request(
    inviteUrl,
    { method: 'POST', headers: { authorization: 'Bearer nope', 'Content-Type': 'application/json' }, body: '{}' },
    { DB: db, ...ownerEnv } as never,
  )
  expect(wrongToken.status).toBe(401)

  const unconfigured = await inviteRequest({}, { DB: db, ...ownerEnv })
  expect(unconfigured.status).toBe(503)
  expect((await unconfigured.json()).error).toBeString()
})

test('a dry run lists who is pending, clamps the batch and sends nothing', async () => {
  const resend = stubResend()
  const { db, statements } = fakeDb({
    respond: (sql) => {
      if (sql.includes('invited_at IS NULL') && sql.includes('LIMIT')) return pendingRows
      if (sql.startsWith('SELECT COUNT')) return [{ pending: 7 }]
      return undefined
    },
  })
  try {
    const response = await inviteRequest({ dryRun: true, limit: 999 }, { DB: db, ...ownerEnv, ...mailEnv })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      dryRun: true,
      wouldSend: 2,
      remaining: 7,
      dailyRemaining: 100,
      emails: ['early@example.com', 'earlier@example.com'],
    })
    await settle()
    expect(resend.calls).toHaveLength(0)
    expect(statements.some((s) => s.sql.startsWith('UPDATE'))).toBe(false)
    const batch = statements.find((s) => s.sql.includes('invited_at IS NULL') && s.sql.includes('LIMIT'))
    // The honeypot source is bound first, so the batch size is the last parameter.
    expect(batch?.params[1]).toBe(100)
    expect(batch?.params[0]).toBe('landing-honeypot')
  } finally {
    resend.restore()
  }
})

test('the backfill mails each pending row once and marks it invited', async () => {
  const resend = stubResend()
  const { db, statements } = fakeDb({
    changes: 1,
    respond: (sql) => {
      if (sql.includes('invited_at IS NULL') && sql.includes('LIMIT')) return pendingRows
      if (sql.startsWith('SELECT COUNT')) return [{ pending: 0 }]
      return undefined
    },
  })
  try {
    const response = await inviteRequest({}, { DB: db, ...ownerEnv, ...mailEnv })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, sent: 2, failed: 0, failures: [], remaining: 0 })
    expect(resend.calls.map((call) => call.body.to[0])).toEqual(['early@example.com', 'earlier@example.com'])
    expect(statements.filter((s) => s.sql.includes('WHERE id = ? AND invited_at IS NULL'))).toHaveLength(2)
  } finally {
    resend.restore()
  }
})

test('the backfill stops at the daily cap and says when to try again', async () => {
  const { INVITE_DAILY_CAP } = await import('../src/worker/quota')
  const resend = stubResend()
  try {
    const { db, statements } = fakeDb({
      respond: (sql) => {
        if (sql.startsWith('SELECT sent FROM mail_quota')) return [{ sent: INVITE_DAILY_CAP }]
        if (sql.startsWith('SELECT COUNT')) return [{ pending: 3 }]
        return undefined
      },
    })
    const response = await inviteRequest({}, { DB: db, ...ownerEnv, ...mailEnv })
    expect(response.status).toBe(429)
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(await response.json()).toMatchObject({ dailyRemaining: 0, remaining: 3 })
    await settle()
    expect(resend.calls).toHaveLength(0)
    expect(statements.some((s) => s.sql.includes('INSERT INTO mail_quota'))).toBe(false)
  } finally {
    resend.restore()
  }
})

test('a failed send is put back so the next batch retries it', async () => {
  const resend = stubResend(500)
  const quiet = spyOn(console, 'error').mockImplementation(() => {})
  const { db, statements } = fakeDb({
    changes: 1,
    respond: (sql) => {
      if (sql.includes('invited_at IS NULL') && sql.includes('LIMIT')) return [pendingRows[0]]
      if (sql.startsWith('SELECT COUNT')) return [{ pending: 1 }]
      return undefined
    },
  })
  try {
    const response = await inviteRequest({}, { DB: db, ...ownerEnv, ...mailEnv })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, sent: 0, failed: 1, remaining: 1 })
    expect(statements.some((s) => s.sql === 'UPDATE subscribers SET invited_at = NULL WHERE id = ?')).toBe(true)
  } finally {
    quiet.mockRestore()
    resend.restore()
  }
})
