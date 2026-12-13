import { expect, test } from 'bun:test'

import fixture from './fixtures/cuyahoga-sales.json'
import { ensureSchema } from '../src/worker/db'
import { FIRST_RUN_ROWS, MAX_PAGES, PAGE_SIZE, runIngest } from '../src/worker/ingest'
import { sqliteDb } from './helpers/d1'

const features = (fixture as { features: unknown[] }).features

// A fetch that answers with the saved county page and counts the calls.
function stubCounty(body: unknown, status = 200) {
  const calls: string[] = []
  const fetchImpl = (async (input: RequestInfo | URL) => {
    calls.push(String(input))
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof fetch
  return { calls, fetchImpl }
}

function generatedPage(count: number, from = 0): unknown {
  return {
    features: Array.from({ length: count }, (_, index) => {
      const i = from + index
      return {
        attributes: {
          OBJECTID: i + 1,
          PARCEL_ID: `PARCEL${i}`,
          SALE_AMOUNT: 50_000 + i,
          SALE_DATE: 1788134400000,
          DEED_TYPE: 'WD-',
          PCL_ADDR_FULL: `${100 + i} TEST AVE CLEVELAND, OH 44105`,
          PAR_CITY: 'CLEVELAND',
          TAX_LUC_DESCRIPTION: '1-FAMILY PLATTED LOT',
          RES_BEDROOMS: 3,
          RES_BATHS: 1,
          TOTAL_RES_LIV_AREA: 1_000,
          CERTIFIED_TAX_TOTAL: 60_000,
        },
      }
    }),
  }
}

const counts = (raw: { query: (sql: string) => { get: () => unknown } }) => {
  const deals = raw.query('SELECT COUNT(*) AS n FROM county_deals').get() as { n: number }
  const runs = raw.query('SELECT COUNT(*) AS n FROM ingest_runs').get() as { n: number }
  return { deals: deals.n, runs: runs.n }
}

test('one run writes the county rows with their source and read date', async () => {
  const { db, raw } = sqliteDb()
  const { fetchImpl, calls } = stubCounty({ features })

  const result = await runIngest({ DB: db }, { fetchImpl, wait: async () => {} })

  expect(result.error).toBeUndefined()
  expect(result.pages).toBe(1)
  expect(result.fetched).toBe(5)
  expect(result.written).toBe(3)
  expect(calls.length).toBe(1)
  // Clean query string, paged, no key and a user agent that says who we are.
  expect(calls[0]).toContain('/query?where=')
  expect(calls[0]).toContain('resultRecordCount=2000')
  expect(calls[0]).not.toContain('token')

  expect(counts(raw).deals).toBe(3)

  const row = raw
    .query('SELECT source, source_record_id, source_url, fetched_at, sale_amount, sale_date, zip FROM county_deals WHERE parcel_number = ?')
    .get('13604039') as Record<string, unknown>
  expect(row.source).toBe('cuyahoga-sales')
  expect(row.source_record_id).toBe('163834')
  expect(String(row.source_url)).toContain('/FeatureServer/0/163834')
  expect(String(row.fetched_at)).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  expect(row.sale_amount).toBe(88_000)
  expect(row.sale_date).toBe('2026-08-31')
  expect(row.zip).toBe('44105')
})

test('a second identical run adds no rows and makes no duplicates', async () => {
  const { db, raw } = sqliteDb()
  const { fetchImpl } = stubCounty({ features })

  await runIngest({ DB: db }, { fetchImpl, wait: async () => {} })
  const afterFirst = counts(raw)

  const second = await runIngest({ DB: db }, { fetchImpl, wait: async () => {} })
  const afterSecond = counts(raw)

  expect(second.error).toBeUndefined()
  expect(afterFirst.deals).toBe(3)
  expect(afterSecond.deals).toBe(3)
  // Both runs are logged, so the page can say when the source was last read.
  expect(afterSecond.runs).toBe(2)

  const keys = raw.query('SELECT deal_key FROM county_deals').all() as { deal_key: string }[]
  expect(new Set(keys.map((key) => key.deal_key)).size).toBe(keys.length)
})

// Freebuff Sites' free plan pauses a site at 20,000 database row writes a day,
// and each county row costs about four. A first run must stay well below it.
test('a first run stops at the row budget, so one day cannot pass the write cap', async () => {
  const { db, raw } = sqliteDb()
  const calls: string[] = []
  const fetchImpl = (async (input: RequestInfo | URL) => {
    calls.push(String(input))
    // Always as many rows as were asked for, so only the budget can stop it.
    const count = Number(new URL(String(input)).searchParams.get('resultRecordCount') ?? PAGE_SIZE)
    return new Response(JSON.stringify(generatedPage(count, calls.length * PAGE_SIZE)), { status: 200 })
  }) as unknown as typeof fetch

  const result = await runIngest({ DB: db }, { fetchImpl, wait: async () => {} })

  expect(FIRST_RUN_ROWS).toBe(3_000)
  expect(result.error).toBeUndefined()
  expect(calls.length).toBe(2)
  expect(result.fetched).toBe(FIRST_RUN_ROWS)
  expect(counts(raw).deals).toBe(FIRST_RUN_ROWS)
  // The second ask is only for what the budget still allows.
  expect(decodeURIComponent(calls[1])).toContain('resultRecordCount=1000')
})

test('a later run still pages up to the page cap', async () => {
  const { db, raw } = sqliteDb()
  await ensureSchema(db)
  raw.run(
    `INSERT INTO county_deals (deal_key, source, source_record_id, source_url, fetched_at, parcel_number, address, city, state, sale_date)
     VALUES ('cuyahoga:old', 'cuyahoga-sales', '1', 'u', '2026-12-12T00:00:00.000Z', 'old', '1 OLD', 'CLEVELAND', 'OH', '2026-08-31')`,
  )

  const calls: string[] = []
  const fetchImpl = (async (input: RequestInfo | URL) => {
    calls.push(String(input))
    return new Response(JSON.stringify(generatedPage(PAGE_SIZE, calls.length * PAGE_SIZE)), { status: 200 })
  }) as unknown as typeof fetch

  const result = await runIngest({ DB: db }, { fetchImpl, wait: async () => {} })

  expect(calls.length).toBe(MAX_PAGES)
  expect(result.fetched).toBe(MAX_PAGES * PAGE_SIZE)
  expect(counts(raw).deals).toBe(MAX_PAGES * PAGE_SIZE + 1)
})

test('a failed fetch is recorded, writes nothing and leaves an error', async () => {
  const { db, raw } = sqliteDb()
  const { fetchImpl } = stubCounty({ message: 'unavailable' }, 503)

  const result = await runIngest({ DB: db }, { fetchImpl, wait: async () => {} })

  expect(result.error).toContain('HTTP 503')
  expect(result.written).toBe(0)
  expect(counts(raw).deals).toBe(0)

  const run = raw.query('SELECT finished_at, error FROM ingest_runs ORDER BY id DESC LIMIT 1').get() as Record<string, unknown>
  expect(String(run.error)).toContain('HTTP 503')
  expect(String(run.finished_at)).toMatch(/^\d{4}-\d{2}-\d{2}T/)
})

test('a layer error in the body is an error, not an empty feed', async () => {
  const { db, raw } = sqliteDb()
  const { fetchImpl } = stubCounty({ error: { message: "Invalid field: SALE_DATE" } })

  const result = await runIngest({ DB: db }, { fetchImpl, wait: async () => {} })

  expect(result.error).toContain('Invalid field')
  expect(counts(raw).deals).toBe(0)
})

test('a fresh table asks for a year of records, not just the last quarter', async () => {
  const { db } = sqliteDb()
  const calls: string[] = []
  const fetchImpl = (async (input: RequestInfo | URL) => {
    calls.push(String(input))
    return new Response(JSON.stringify({ features: [] }), { status: 200 })
  }) as unknown as typeof fetch

  // The county lags the calendar by months: a short window finds nothing on a
  // new deployment, which is how this test earns its place.
  await runIngest(
    { DB: db },
    { fetchImpl, wait: async () => {}, now: () => Date.parse('2026-12-13T06:17:00.000Z') },
  )

  const query = decodeURIComponent(calls[0])
  expect(query).toContain("SALE_DATE >= DATE '2025-11-08'")
  // Later than that date, so the newest county rows are inside the window.
  expect('2025-11-08' < '2026-08-31').toBe(true)
})

test('the run asks for records at or after our newest one', async () => {
  const { db, raw } = sqliteDb()
  const calls: string[] = []
  const fetchImpl = (async (input: RequestInfo | URL) => {
    calls.push(String(input))
    return new Response(JSON.stringify({ features: [] }), { status: 200 })
  }) as unknown as typeof fetch

  // The schema is applied by the job itself, so create it the same way first.
  await ensureSchema(db)
  raw.run(
    `INSERT INTO county_deals (deal_key, source, source_record_id, source_url, fetched_at, parcel_number, address, city, state, sale_date)
     VALUES ('cuyahoga:x', 'cuyahoga-sales', '1', 'u', '2026-12-13T00:00:00.000Z', 'x', '1 TEST', 'CLEVELAND', 'OH', '2026-08-31')`,
  )

  await runIngest({ DB: db }, { fetchImpl, wait: async () => {} })

  expect(decodeURIComponent(calls[0])).toContain("SALE_DATE >= DATE '2026-08-17'")
})
