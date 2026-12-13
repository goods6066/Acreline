import { expect, spyOn, test } from 'bun:test'

import app from '../src/worker/index'
import { ITERATIONS, hashPassword, verifyPassword } from '../src/worker/password'
import { sha256Hex } from '../src/worker/auth'
import { sqliteDb } from './helpers/d1'

const base = 'https://example.test'
const goodPassword = 'trip-to-ohio-42'

// A browser-ish client per account: its own cookie jar and its own connection
// address, so the per-connection limiter counts each one separately.
const mailEnv = { RESEND_API_KEY: 're_test_key', MAIL_FROM: 'Acreline AI <invites@example.test>' }

function client(db: D1Database, ip = '203.0.113.10', env: Record<string, unknown> = {}) {
  let cookie = ''
  const send = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers ?? {})
    headers.set('cf-connecting-ip', ip)
    if (init.body !== undefined) headers.set('Content-Type', 'application/json')
    if (cookie) headers.set('cookie', cookie)
    return app.request(`${base}${path}`, { ...init, headers }, { DB: db, ...env } as never)
  }
  const remember = (response: Response) => {
    const header = response.headers.get('set-cookie') ?? ''
    const match = header.match(/acreline_session=([^;]*)/)
    if (match) cookie = match[1] ? `acreline_session=${match[1]}` : ''
    return response
  }
  return {
    get: (path: string) => send(path),
    post: (path: string, body?: unknown) =>
      send(path, { method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }) }).then(remember),
    del: (path: string) => send(path, { method: 'DELETE' }).then(remember),
    cookie,
  }
}

const deal = (key = 'preview:1420-marigold-st') => ({
  key,
  kind: 'preview',
  title: '1420 Marigold St',
  subtitle: 'Cleveland, OH · Tax deed',
  numbers: [
    { label: 'Asking', value: 4_800, format: 'usd' },
    { label: 'Cash flow', value: 1_212, format: 'usd' },
    { label: 'DSCR', value: 1.84, format: 'ratio' },
  ],
})

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

type MailCall = { url: string; body: { from: string; to: string[]; subject: string; text: string; html: string } }

function stubResend(status = 200) {
  const calls: MailCall[] = []
  const original = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>
    calls.push({
      url: String(input),
      body: JSON.parse(String(init?.body ?? '{}')) as MailCall['body'],
    })
    const payload = status === 200 ? { id: 'email_test_123' } : { message: 'sender domain is not verified' }
    return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  return { calls, restore: () => (globalThis.fetch = original) }
}

test('a password is stored as a slow hash with its own random salt', async () => {
  // Workers rejects PBKDF2 above 100,000, so the count is pinned here.
  expect(ITERATIONS).toBe(100_000)

  const first = await hashPassword(goodPassword)
  const second = await hashPassword(goodPassword)

  expect(first.iterations).toBe(100_000)
  expect(first.salt).not.toBe(second.salt)
  expect(first.hash).not.toBe(second.hash)
  expect(first.hash).toMatch(/^[0-9a-f]{64}$/)
  expect(first.hash).not.toContain(goodPassword)

  expect(await verifyPassword(goodPassword, first)).toBe(true)
  expect(await verifyPassword(`${goodPassword} `, first)).toBe(false)
  expect(await verifyPassword('', first)).toBe(false)
  expect(await verifyPassword(goodPassword, second)).toBe(true)
})

test('signing up stores a hash, sets a hard cookie and keeps no plain password', async () => {
  const { db, raw, statements } = sqliteDb()
  const buyer = client(db)

  const response = await buyer.post('/api/auth/signup', { email: '  Buyer@Example.com ', password: goodPassword })
  expect(response.status).toBe(201)
  expect(await response.json()).toEqual({ user: { id: 1, email: 'buyer@example.com' } })

  const cookie = response.headers.get('set-cookie') ?? ''
  expect(cookie).toContain('acreline_session=')
  expect(cookie).toContain('HttpOnly')
  expect(cookie).toContain('Secure')
  expect(cookie.toLowerCase()).toContain('samesite=lax')
  expect(cookie).toContain('Max-Age=2592000')

  const user = raw.query('SELECT * FROM users').get() as Record<string, unknown>
  expect(user.email).toBe('buyer@example.com')
  expect(user.password_hash).toMatch(/^[0-9a-f]{64}$/)
  expect(String(user.password_hash)).not.toBe(goodPassword)
  expect(user.iterations).toBe(100_000)
  expect(JSON.stringify(user)).not.toContain(goodPassword)

  // The raw password never reaches the database, and never appears in a query.
  for (const statement of statements) expect(JSON.stringify(statement.params)).not.toContain(goodPassword)

  // The cookie holds the token; the row holds only its hash.
  const token = cookie.match(/acreline_session=([^;]+)/)?.[1] ?? ''
  const session = raw.query('SELECT * FROM sessions').get() as Record<string, unknown>
  expect(session.token_hash).not.toBe(token)
  expect(session.token_hash).toBe(await sha256Hex(token))

  const me = await buyer.get('/api/auth/me')
  expect(await me.json()).toEqual({ user: { id: 1, email: 'buyer@example.com' } })
})

test('a second signup for the same address is refused and sign-in checks the hash', async () => {
  const { db } = sqliteDb()
  const buyer = client(db)
  await buyer.post('/api/auth/signup', { email: 'buyer@example.com', password: goodPassword })

  const again = await client(db, '198.51.100.4').post('/api/auth/signup', {
    email: 'buyer@example.com',
    password: goodPassword,
  })
  expect(again.status).toBe(409)
  expect((await again.json()).error).toContain('already exists')

  const wrong = await client(db, '198.51.100.5').post('/api/auth/signin', {
    email: 'buyer@example.com',
    password: 'not-the-password',
  })
  expect(wrong.status).toBe(401)
  expect(await wrong.json()).toEqual({ error: 'Email or password is not correct.' })

  // An address with no account answers exactly the same way.
  const missing = await client(db, '198.51.100.6').post('/api/auth/signin', {
    email: 'nobody@example.com',
    password: 'not-the-password',
  })
  expect(missing.status).toBe(401)
  expect(await missing.json()).toEqual({ error: 'Email or password is not correct.' })

  const right = await client(db, '198.51.100.7').post('/api/auth/signin', {
    email: 'BUYER@example.com',
    password: goodPassword,
  })
  expect(right.status).toBe(200)
  expect(right.headers.get('set-cookie')).toContain('acreline_session=')
})

test('an expired session is refused and its row is deleted', async () => {
  const { db, raw } = sqliteDb()
  const buyer = client(db)
  await buyer.post('/api/auth/signup', { email: 'buyer@example.com', password: goodPassword })
  expect(await (await buyer.get('/api/auth/me')).json()).toMatchObject({ user: { email: 'buyer@example.com' } })

  raw.query("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z'").run()

  const me = await buyer.get('/api/auth/me')
  expect(me.status).toBe(200)
  expect(await me.json()).toEqual({ user: null })
  expect((raw.query('SELECT COUNT(*) AS rows FROM sessions').get() as { rows: number }).rows).toBe(0)
})

test('signing out clears the cookie and deletes the session row', async () => {
  const { db, raw } = sqliteDb()
  const buyer = client(db)
  const signup = await buyer.post('/api/auth/signup', { email: 'buyer@example.com', password: goodPassword })
  expect(signup.status).toBe(201)

  const out = await buyer.post('/api/auth/signout')
  expect(out.status).toBe(200)
  expect(await out.json()).toEqual({ ok: true })
  expect(out.headers.get('set-cookie')).toContain('Max-Age=0')
  expect((raw.query('SELECT COUNT(*) AS rows FROM sessions').get() as { rows: number }).rows).toBe(0)
  expect(await (await buyer.get('/api/auth/me')).json()).toEqual({ user: null })
})

test('a saved deal is listed newest first, saved once, and can be removed', async () => {
  const { db } = sqliteDb()
  const buyer = client(db)
  await buyer.post('/api/auth/signup', { email: 'buyer@example.com', password: goodPassword })

  const first = await buyer.post('/api/deals', deal())
  expect(first.status).toBe(201)
  const saved = (await first.json()).deal
  expect(saved.numbers).toEqual(deal().numbers)
  expect(saved.kind).toBe('preview')

  // The same key saved again updates the row instead of adding one.
  const second = await buyer.post('/api/deals', { ...deal(), subtitle: 'Cleveland, OH · Tax deed' })
  expect(second.status).toBe(201)
  expect((await second.json()).deal.id).toBe(saved.id)

  await buyer.post('/api/deals', {
    key: 'calc:dscr:1,2,3',
    kind: 'calculator',
    title: 'Saved calculation',
    numbers: [{ label: 'Cap rate', value: 7.5, format: 'pct' }],
  })

  const list = await buyer.get('/api/deals')
  expect(list.status).toBe(200)
  const { deals } = await list.json()
  expect(deals).toHaveLength(2)
  // Newest first: the calculator result was saved last.
  expect(deals[0].key).toBe('calc:dscr:1,2,3')
  expect(deals[1].id).toBe(saved.id)

  const removed = await buyer.del(`/api/deals/${saved.id}`)
  expect(removed.status).toBe(200)
  expect(await removed.json()).toEqual({ ok: true })
  expect((await (await buyer.get('/api/deals')).json()).deals).toHaveLength(1)
})

test('one account cannot see or delete another account deals', async () => {
  const { db, raw } = sqliteDb()
  const owner = client(db, '203.0.113.20')
  const other = client(db, '203.0.113.21')

  await owner.post('/api/auth/signup', { email: 'owner@example.com', password: goodPassword })
  await other.post('/api/auth/signup', { email: 'other@example.com', password: goodPassword })

  const saved = (await (await owner.post('/api/deals', deal())).json()).deal

  expect((await (await other.get('/api/deals')).json()).deals).toEqual([])

  const denied = await other.del(`/api/deals/${saved.id}`)
  expect(denied.status).toBe(404)
  expect((raw.query('SELECT COUNT(*) AS rows FROM saved_deals').get() as { rows: number }).rows).toBe(1)

  expect((await (await owner.get('/api/deals')).json()).deals).toHaveLength(1)
  expect((await owner.del(`/api/deals/${saved.id}`)).status).toBe(200)
})

test('saving needs a signed-in account and a well-formed deal', async () => {
  const { db } = sqliteDb()
  const stranger = client(db)

  expect((await stranger.get('/api/deals')).status).toBe(401)
  expect((await stranger.post('/api/deals', deal())).status).toBe(401)
  expect((await stranger.del('/api/deals/1')).status).toBe(401)
  expect(await (await stranger.get('/api/deals')).json()).toMatchObject({ error: expect.any(String) })

  const buyer = client(db, '203.0.113.30')
  await buyer.post('/api/auth/signup', { email: 'buyer@example.com', password: goodPassword })

  expect((await buyer.post('/api/deals', { ...deal(), key: '' })).status).toBe(400)
  expect((await buyer.post('/api/deals', { ...deal(), kind: 'admin' })).status).toBe(400)
  expect((await buyer.post('/api/deals', { ...deal(), numbers: [] })).status).toBe(400)
  expect((await buyer.post('/api/deals', { ...deal(), numbers: [{ label: 'x', value: 'NaN', format: 'usd' }] })).status).toBe(400)
  expect((await buyer.del('/api/deals/not-a-number')).status).toBe(404)
  expect((await buyer.del('/api/deals/9999')).status).toBe(404)
})

test('a reset link is emailed once, works once, and expires', async () => {
  const resend = stubResend()
  const { db, raw } = sqliteDb()
  try {
    const buyer = client(db, '203.0.113.10', mailEnv)
    await buyer.post('/api/auth/signup', { email: 'buyer@example.com', password: goodPassword })

    const known = await buyer.post('/api/auth/forgot', { email: 'BUYER@example.com' })
    const unknown = await buyer.post('/api/auth/forgot', { email: 'nobody@example.com' })
    expect(known.status).toBe(200)
    expect(unknown.status).toBe(200)
    // The two answers are identical, so the page cannot be used to probe.
    expect(await known.json()).toEqual(await unknown.json())

    await settle()
    expect(resend.calls).toHaveLength(1)
    expect(resend.calls[0].body.to).toEqual(['buyer@example.com'])
    expect(resend.calls[0].body.subject).toBe('Reset your Acreline password')
    expect(resend.calls[0].body.html).toContain('/reset?token=')

    const link = resend.calls[0].body.text.match(/https:\/\/example\.test\/reset\?token=([A-Za-z0-9_-]+)/)
    const token = link?.[1] ?? ''
    expect(token.length).toBeGreaterThan(20)

    // The row holds a hash of the token, not the token.
    const reset = raw.query('SELECT * FROM password_resets').get() as Record<string, unknown>
    expect(reset.token_hash).toBe(await sha256Hex(token))
    expect(reset.token_hash).not.toBe(token)
    expect(reset.used_at).toBeNull()
    // One slot of the shared daily email cap was taken.
    expect((raw.query('SELECT sent FROM mail_quota').get() as { sent: number }).sent).toBe(1)

    const changed = await client(db, '203.0.113.40').post('/api/auth/reset', { token, password: 'new-password-99' })
    expect(changed.status).toBe(200)
    expect(await changed.json()).toEqual({ ok: true })
    expect(changed.headers.get('set-cookie')).toContain('Max-Age=0')

    // Every session of that account is gone, so the old cookie is dead.
    expect(await (await buyer.get('/api/auth/me')).json()).toEqual({ user: null })
    expect((raw.query('SELECT COUNT(*) AS rows FROM sessions').get() as { rows: number }).rows).toBe(0)

    // The old password no longer works; the new one does.
    const old = await client(db, '203.0.113.41').post('/api/auth/signin', {
      email: 'buyer@example.com',
      password: goodPassword,
    })
    expect(old.status).toBe(401)
    const fresh = await client(db, '203.0.113.42').post('/api/auth/signin', {
      email: 'buyer@example.com',
      password: 'new-password-99',
    })
    expect(fresh.status).toBe(200)

    // The same link cannot be used twice.
    const again = await client(db, '203.0.113.43').post('/api/auth/reset', { token, password: 'third-password-1' })
    expect(again.status).toBe(400)

    // An expired link is refused too.
    const expiredToken = 'expired-token-for-the-test'
    raw
      .query(
        "INSERT INTO password_resets (user_id, token_hash, created_at, expires_at) VALUES (1, ?, '2026-01-01T00:00:00.000Z', '2026-01-01T01:00:00.000Z')",
      )
      .run(await sha256Hex(expiredToken))
    const expired = await client(db, '203.0.113.44').post('/api/auth/reset', {
      token: expiredToken,
      password: 'another-password-1',
    })
    expect(expired.status).toBe(400)
  } finally {
    resend.restore()
  }
})

test('a failed reset email gives its daily slot back and never fails the request', async () => {
  const resend = stubResend(500)
  const quiet = spyOn(console, 'error').mockImplementation(() => {})
  const { db, raw } = sqliteDb()
  try {
    const buyer = client(db, '203.0.113.10', mailEnv)
    await buyer.post('/api/auth/signup', { email: 'buyer@example.com', password: goodPassword })
    const response = await buyer.post('/api/auth/forgot', { email: 'buyer@example.com' })
    expect(response.status).toBe(200)
    await settle()
    expect(resend.calls).toHaveLength(1)
    expect((raw.query('SELECT sent FROM mail_quota').get() as { sent: number } | null)?.sent ?? 0).toBe(0)
    expect(quiet).toHaveBeenCalled()
  } finally {
    quiet.mockRestore()
    resend.restore()
  }
})

test('signup, sign-in and reset requests are rate limited per connection', async () => {
  const { db } = sqliteDb()
  const busy = client(db, '203.0.113.50')

  for (let i = 0; i < 5; i += 1) {
    const response = await busy.post('/api/auth/signup', { email: `buyer${i}@example.com`, password: goodPassword })
    expect(response.status).toBe(201)
  }
  const blocked = await busy.post('/api/auth/signup', { email: 'buyer9@example.com', password: goodPassword })
  expect(blocked.status).toBe(429)
  expect(blocked.headers.get('retry-after')).toBe('3600')
  expect((await blocked.json()).error).toContain('Too many')

  // A different connection is unaffected.
  expect(
    (await client(db, '203.0.113.51').post('/api/auth/signup', { email: 'buyer9@example.com', password: goodPassword }))
      .status,
  ).toBe(201)

  // The forgot bucket has its own, smaller allowance.
  const forgetful = client(db, '203.0.113.52')
  for (let i = 0; i < 3; i += 1) {
    expect((await forgetful.post('/api/auth/forgot', { email: 'buyer9@example.com' })).status).toBe(200)
  }
  expect((await forgetful.post('/api/auth/forgot', { email: 'buyer9@example.com' })).status).toBe(429)
})

test('deleting your own account removes your rows, and only yours', async () => {
  const { db, raw } = sqliteDb()
  const owner = client(db, '203.0.113.60')
  const other = client(db, '203.0.113.61')

  await owner.post('/api/auth/signup', { email: 'owner@example.com', password: goodPassword })
  await other.post('/api/auth/signup', { email: 'other@example.com', password: goodPassword })
  await owner.post('/api/deals', deal())
  await other.post('/api/deals', { ...deal(), key: 'preview:905-kestrel-ave', title: '905 Kestrel Ave' })

  // A reset link for the owner, and a waitlist row that must survive both.
  raw
    .query(
      "INSERT INTO password_resets (user_id, token_hash, created_at, expires_at) VALUES (1, 'a-hashed-reset-token', '2026-12-13T10:00:00.000Z', '2026-12-13T11:00:00.000Z')",
    )
    .run()
  raw
    .query("INSERT INTO subscribers (email, source, created_at) VALUES ('list@example.com', 'landing', '2026-12-01T00:00:00.000Z')")
    .run()

  const count = (sql: string) => (raw.query(sql).get() as { rows: number }).rows
  expect(count('SELECT COUNT(*) AS rows FROM users')).toBe(2)

  const removed = await owner.del('/api/auth/user')
  expect(removed.status).toBe(200)
  expect(await removed.json()).toEqual({ ok: true })
  expect(removed.headers.get('set-cookie')).toContain('Max-Age=0')

  // Every row of the deleted account is gone.
  expect(count("SELECT COUNT(*) AS rows FROM users WHERE email = 'owner@example.com'")).toBe(0)
  expect(count('SELECT COUNT(*) AS rows FROM saved_deals WHERE user_id = 1')).toBe(0)
  expect(count('SELECT COUNT(*) AS rows FROM sessions WHERE user_id = 1')).toBe(0)
  expect(count('SELECT COUNT(*) AS rows FROM password_resets WHERE user_id = 1')).toBe(0)

  // The waitlist is not touched.
  expect(count('SELECT COUNT(*) AS rows FROM subscribers')).toBe(1)

  // The other account keeps its rows and still works.
  expect(count('SELECT COUNT(*) AS rows FROM users')).toBe(1)
  expect(count('SELECT COUNT(*) AS rows FROM saved_deals WHERE user_id = 2')).toBe(1)
  expect((await (await other.get('/api/deals')).json()).deals).toHaveLength(1)

  // The old cookie is dead, and so is the account.
  expect(await (await owner.get('/api/auth/me')).json()).toEqual({ user: null })
  const gone = await client(db, '203.0.113.63').post('/api/auth/signin', {
    email: 'owner@example.com',
    password: goodPassword,
  })
  expect(gone.status).toBe(401)
})

test('deleting an account needs a signed-in session', async () => {
  const { db, raw } = sqliteDb()
  const owner = client(db)
  await owner.post('/api/auth/signup', { email: 'owner@example.com', password: goodPassword })

  const denied = await client(db, '203.0.113.64').del('/api/auth/user')
  expect(denied.status).toBe(401)
  expect((await denied.json()).error).toBeString()
  expect((raw.query('SELECT COUNT(*) AS rows FROM users').get() as { rows: number }).rows).toBe(1)
})

test('the reset pages stay generic and cannot be injected through the token', async () => {
  const { db } = sqliteDb()

  const forgot = await app.request(`${base}/forgot`, {}, { DB: db } as never)
  expect(forgot.status).toBe(200)
  expect(forgot.headers.get('content-type')).toStartWith('text/html')
  const forgotHtml = await forgot.text()
  expect(forgotHtml).toContain('<form id="forgot-form">')
  expect(forgotHtml).toContain('name="robots" content="noindex"')
  expect(forgotHtml).toContain('If that address has an account')

  // No token: an incomplete link, not a different answer.
  const bare = await app.request(`${base}/reset`, {}, { DB: db } as never)
  expect(bare.status).toBe(200)
  expect(await bare.text()).toContain('This link is incomplete')

  const form = await app.request(`${base}/reset?token=abcdefghijklmnop`, {}, { DB: db } as never)
  expect(await form.text()).toContain('<form id="reset-form">')

  // A crafted token is treated as missing rather than echoed into the page.
  const injected = await app.request(
    `${base}/reset?token=${encodeURIComponent('"><script>alert(1)</script>')}`,
    {},
    { DB: db } as never,
  )
  const injectedHtml = await injected.text()
  expect(injectedHtml).not.toContain('alert(1)')
  expect(injectedHtml).toContain('This link is incomplete')
})

test('the health check still reports the database and email', async () => {
  const { db } = sqliteDb()
  const on = await app.request(
    `${base}/api/health`,
    {},
    { DB: db, RESEND_API_KEY: 're_test_key', MAIL_FROM: 'A <a@example.test>' } as never,
  )
  expect(await on.json()).toEqual({ ok: true, database: true, email: true })
})
