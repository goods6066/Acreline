import { expect, test } from 'bun:test'

import app, { refreshDue } from '../src/worker/index'
import { runIngest } from '../src/worker/ingest'
import fixture from './fixtures/cuyahoga-sales.json'
import { sqliteDb } from './helpers/d1'

const base = 'https://example.test'
const features = (fixture as { features: unknown[] }).features

async function seeded() {
  const { db, raw } = sqliteDb()
  const fetchImpl = (async () =>
    new Response(JSON.stringify({ features }), { status: 200 })) as unknown as typeof fetch
  await runIngest({ DB: db }, { fetchImpl, wait: async () => {} })
  return { db, raw }
}

function client(db: D1Database, env: Record<string, unknown> = {}) {
  let cookie = ''
  const send = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers ?? {})
    headers.set('cf-connecting-ip', '203.0.113.20')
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
    get: (path: string) => send(path).then(remember),
    post: (path: string, body?: unknown, headers?: Record<string, string>) =>
      send(path, {
        method: 'POST',
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }).then(remember),
  }
}

test('the feed answers with real records, their source and the date we read them', async () => {
  const { db } = await seeded()

  const response = await app.request(`${base}/api/live-deals`, {}, { DB: db } as never)
  const body = (await response.json()) as {
    source: { id: string; name: string; pageUrl: string; disclaimer: string }
    deals: { title: string; parcel: string; saleAmount: number | null; saleDate: string; sourceUrl: string; readOn: string }[]
    total: number
    latestSaleDate: string | null
    lastRun: { written: number; error: string | null } | null
  }

  expect(response.status).toBe(200)
  expect(body.total).toBe(3)
  expect(body.deals.length).toBe(3)
  expect(body.latestSaleDate).toBe('2026-08-31')
  expect(body.source.id).toBe('cuyahoga-sales')
  expect(body.source.pageUrl).toContain('cuyahogacounty.gov')
  expect(body.source.disclaimer).toContain('as is')
  expect(body.lastRun?.error).toBeNull()

  for (const deal of body.deals) {
    expect(deal.sourceUrl).toContain('services7.arcgis.com')
    expect(deal.readOn).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(deal.parcel).toMatch(/^\d+$/)
  }
})

test('the feed is empty, not wrong, when the database is missing', async () => {
  const response = await app.request(`${base}/api/live-deals`, {}, {} as never)
  const body = (await response.json()) as { deals: unknown[]; total: number; source: { id: string } }

  expect(response.status).toBe(200)
  expect(body.total).toBe(0)
  expect(body.deals.length).toBe(0)
  expect(body.source.id).toBe('cuyahoga-sales')
})

test('a record with no amount shows no amount, and has no price to save', async () => {
  const { db, raw } = await seeded()

  raw.run(
    `INSERT INTO county_deals (deal_key, source, source_record_id, source_url, fetched_at, parcel_number, address, city, state, zip, sale_amount, sale_date, deed_type, property_type)
     VALUES ('cuyahoga:99999999:2026-08-31:na', 'cuyahoga-sales', '300001', 'https://example.test/300001', '2026-12-13T06:17:00.000Z', '99999999', '9 NO AMOUNT AVE', 'CLEVELAND', 'OH', '44105', NULL, '2026-08-31', NULL, '1-FAMILY PLATTED LOT')`,
  )

  const response = await app.request(`${base}/api/live-deals?limit=60`, {}, { DB: db } as never)
  const body = (await response.json()) as {
    deals: { title: string; saleAmount: number | null; numbers: { label: string; value: number }[] }[]
  }

  const record = body.deals.find((deal) => deal.title === '9 NO AMOUNT AVE')
  expect(record).toBeDefined()
  expect(record?.saleAmount).toBeNull()
  expect(JSON.stringify(record)).not.toContain('Recorded sale')
  expect(JSON.stringify(record)).not.toContain('Sale $/sqft')
  // No zero sneaks in anywhere.
  expect(record?.numbers.some((number) => number.value === 0)).toBe(false)
})

test('a single record opens with its county link', async () => {
  const { db } = await seeded()
  const list = await app.request(`${base}/api/live-deals`, {}, { DB: db } as never)
  const { deals } = (await list.json()) as { deals: { id: number }[] }

  const response = await app.request(`${base}/api/live-deals/${deals[0].id}`, {}, { DB: db } as never)
  const body = (await response.json()) as { deal: { parcel: string; sourceUrl: string; readOn: string } }

  expect(response.status).toBe(200)
  expect(body.deal.parcel).toMatch(/^\d+$/)
  expect(body.deal.sourceUrl).toContain('/FeatureServer/0/')

  const missing = await app.request(`${base}/api/live-deals/999999`, {}, { DB: db } as never)
  expect(missing.status).toBe(404)
})

test('a saved county record survives sign-out and sign-in', async () => {
  const { db } = await seeded()
  const browser = client(db)

  await browser.post('/api/auth/signup', { email: 'saver@example.test', password: 'a-long-password-1' })
  const list = await browser.get('/api/live-deals')
  const { deals } = (await list.json()) as {
    deals: { key: string; title: string; cityLine: string; numbers: unknown[] }[]
  }
  const record = deals[0]

  const saved = await browser.post('/api/deals', {
    key: record.key,
    kind: 'live',
    title: record.title,
    subtitle: `${record.cityLine} · recorded sale`,
    numbers: record.numbers,
  })
  expect(saved.status).toBe(201)

  await browser.post('/api/auth/signout')
  await browser.post('/api/auth/signin', { email: 'saver@example.test', password: 'a-long-password-1' })

  const mine = await browser.get('/api/deals')
  const body = (await mine.json()) as { deals: { key: string; kind: string }[] }

  expect(body.deals.length).toBe(1)
  expect(body.deals[0].key).toBe(record.key)
  expect(body.deals[0].kind).toBe('live')
})

test('a manual ingest is owner-only and needs no new secret', async () => {
  const { db } = await seeded()

  const closed = await app.request(`${base}/api/ingest`, { method: 'POST' }, { DB: db } as never)
  expect(closed.status).toBe(503)

  const wrong = await app.request(
    `${base}/api/ingest`,
    { method: 'POST', headers: { authorization: 'Bearer nope' } },
    { DB: db, SUBSCRIBERS_TOKEN: 'test-token' } as never,
  )
  expect(wrong.status).toBe(401)
})

test('a read is due again only after a day, so a busy site cannot hammer the county', () => {
  const now = Date.parse('2026-12-13T12:00:00.000Z')

  // Never read: due.
  expect(refreshDue(null, now)).toBe(true)
  expect(refreshDue(undefined, now)).toBe(true)
  // Read a minute ago: not due.
  expect(refreshDue('2026-12-13T11:59:00.000Z', now)).toBe(false)
  // Read 23 hours ago: not due.
  expect(refreshDue('2026-12-12T13:00:00.000Z', now)).toBe(false)
  // Read a day ago: due.
  expect(refreshDue('2026-12-12T12:00:00.000Z', now)).toBe(true)
  // A broken timestamp is treated as due rather than as fresh forever.
  expect(refreshDue('not a date', now)).toBe(true)
})

test('the health check is unchanged', async () => {
  const response = await app.request(`${base}/api/health`, {}, { DB: {} as never } as never)
  expect(await response.json()).toEqual({ ok: true, database: true, email: false })
})
