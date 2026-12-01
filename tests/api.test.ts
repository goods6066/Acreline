import { expect, test } from 'bun:test'
import app from '../src/worker/index'

const routes = ['/api/subscribe']

type Recorded = { sql: string; params: unknown[] }

// Minimal stand-in for a D1 binding: records statements so tests can check the
// SQL the Worker runs without needing workerd or a real database.
function fakeDb({ changes = 1, fail = false }: { changes?: number; fail?: boolean } = {}) {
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
          }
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

  const seeds = statements.filter((s) => s.sql.trimStart().startsWith('CREATE TABLE'))
  const inserts = statements.filter((s) => s.sql.trimStart().startsWith('INSERT INTO'))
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

test('a missing database binding reports unavailability instead of pretending to save', async () => {
  const response = await app.request(`https://example.test${routes[0]}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'reader@example.com' }),
  })
  expect(response.status).toBe(503)
  expect((await response.json()).error).toBeString()
})
