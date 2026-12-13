// The scheduled job: read the county layer, normalise it, upsert it.
//
// The county publishes the layer monthly, so one run a day is already more than
// the source changes. Each run asks only for records at or after our newest one
// (less an overlap), pages at most three times, waits a second between pages
// and sends a user agent that says who we are. A second run of the same page
// updates rows instead of adding them: the upsert is keyed by the county's own
// parcel, sale date and amount.
//
// Nothing here guesses: a feature without an address or a sale date is dropped,
// and a missing amount stays null.

import { OUT_FIELDS, SOURCE, normaliseSales, type CountyDeal } from './cuyahoga'
import { ensureSchema } from './db'

export const PAGE_SIZE = 2000
export const MAX_PAGES = 3
// The county publishes monthly and lags a few months behind the calendar: on
// 13 December 2026 its newest Cleveland row was a sale on 31 August 2026. A
// short window therefore finds nothing on a fresh deployment, so the first run
// asks for a year and the page cap keeps the newest pages.
export const BACKFILL_DAYS = 400
export const OVERLAP_DAYS = 14
// Freebuff Sites' free plan allows 20,000 database row writes a day, and pauses
// the whole site for the rest of the day when a site passes it. One county row
// costs about four writes: the row itself, its unique key index, the feed index
// and the table's counter. A first run therefore stops at 3,000 rows — about
// 12,000 writes — so the day still has room for accounts, saved deals and the
// next refresh. On 13 December 2026 the first run took 5,882 rows, which came to
// about 24,000 writes and paused the site. Later runs read only the last two
// weeks (a few hundred rows), so they stay far below the cap.
export const FIRST_RUN_ROWS = 3000
export const PAGE_DELAY_MS = 1000
export const RUN_BUDGET_MS = 20_000
export const USER_AGENT = 'AcrelineAI/1.0 (+https://www.acreline-ai.com; Cuyahoga County public data ingest)'

const WRITE_BATCH = 50
const REQUEST_TIMEOUT_MS = 20_000

export type IngestEnv = { DB?: D1Database }

export type IngestOptions = {
  // Injected by the tests; the Worker uses the real fetch, clock and timer.
  fetchImpl?: typeof fetch
  now?: () => number
  wait?: (ms: number) => Promise<void>
}

export type IngestResult = {
  source: string
  runId: number | null
  pages: number
  fetched: number
  written: number
  error?: string
}

const INSERT_SQL = `INSERT INTO county_deals (
    deal_key, source, source_record_id, source_url, fetched_at,
    parcel_number, address, city, state, zip,
    sale_amount, sale_date, deed_type, property_type, beds, baths, living_area, certified_tax_total
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(deal_key) DO UPDATE SET
    source_record_id = excluded.source_record_id,
    source_url = excluded.source_url,
    fetched_at = excluded.fetched_at,
    address = excluded.address,
    city = excluded.city,
    state = excluded.state,
    zip = excluded.zip,
    sale_amount = excluded.sale_amount,
    sale_date = excluded.sale_date,
    deed_type = excluded.deed_type,
    property_type = excluded.property_type,
    beds = excluded.beds,
    baths = excluded.baths,
    living_area = excluded.living_area,
    certified_tax_total = excluded.certified_tax_total`

export function dayString(ms: number) {
  return new Date(ms).toISOString().slice(0, 10)
}

export function queryUrl(since: string, offset: number, count = PAGE_SIZE) {
  const where = `PAR_CITY='${SOURCE.city}' AND SALE_DATE >= DATE '${since}'`
  const parts = [
    `where=${encodeURIComponent(where)}`,
    `outFields=${encodeURIComponent(OUT_FIELDS)}`,
    'returnGeometry=false',
    `orderByFields=${encodeURIComponent('SALE_DATE DESC,OBJECTID ASC')}`,
    `resultOffset=${offset}`,
    `resultRecordCount=${count}`,
    'f=json',
  ]
  return `${SOURCE.layerUrl}/query?${parts.join('&')}`
}

async function newestSaleDate(db: D1Database) {
  const found = await db
    .prepare('SELECT MAX(sale_date) AS newest FROM county_deals WHERE source = ?')
    .bind(SOURCE.id)
    .all<{ newest: string | null }>()
  return found.results[0]?.newest ?? null
}

async function sinceDate(db: D1Database, now: number) {
  const newest = await newestSaleDate(db)
  const start = newest
    ? Date.parse(`${newest}T00:00:00Z`) - OVERLAP_DAYS * 86_400_000
    : now - BACKFILL_DAYS * 86_400_000
  return { since: dayString(Number.isFinite(start) ? start : now - BACKFILL_DAYS * 86_400_000), firstRun: !newest }
}

async function writeDeals(db: D1Database, deals: CountyDeal[], fetchedAt: string) {
  for (let index = 0; index < deals.length; index += WRITE_BATCH) {
    const chunk = deals.slice(index, index + WRITE_BATCH)
    await db.batch(
      chunk.map((deal) =>
        db
          .prepare(INSERT_SQL)
          .bind(
            deal.key,
            SOURCE.id,
            deal.sourceRecordId,
            deal.sourceUrl,
            fetchedAt,
            deal.parcelNumber,
            deal.address,
            deal.city,
            deal.state,
            deal.zip,
            deal.saleAmount,
            deal.saleDate,
            deal.deedType,
            deal.propertyType,
            deal.beds,
            deal.baths,
            deal.livingArea,
            deal.certifiedTaxTotal,
          ),
      ),
    )
  }
  return deals.length
}

const defaultWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export async function runIngest(env: IngestEnv, options: IngestOptions = {}): Promise<IngestResult> {
  const db = env?.DB
  if (!db) return { source: SOURCE.id, runId: null, pages: 0, fetched: 0, written: 0, error: 'No database binding.' }

  const fetchImpl = options.fetchImpl ?? fetch
  const now = options.now ?? Date.now
  const wait = options.wait ?? defaultWait

  await ensureSchema(db)

  const startedAt = now()
  const run = await db
    .prepare('INSERT INTO ingest_runs (source, started_at) VALUES (?, ?)')
    .bind(SOURCE.id, new Date(startedAt).toISOString())
    .run()
  const runId = Number((run.meta as { last_row_id?: number } | undefined)?.last_row_id ?? 0) || null

  const result: IngestResult = { source: SOURCE.id, runId, pages: 0, fetched: 0, written: 0 }

  try {
    const { since, firstRun } = await sinceDate(db, startedAt)
    // A first run has no rows to bound it, so it takes the newest rows up to the
    // write budget. A later run has a two-week window and is small anyway.
    const budget = firstRun ? FIRST_RUN_ROWS : Number.POSITIVE_INFINITY
    let offset = 0

    for (let page = 0; page < MAX_PAGES; page += 1) {
      if (page > 0) await wait(PAGE_DELAY_MS)
      if (now() - startedAt > RUN_BUDGET_MS) break
      const remaining = budget - result.fetched
      if (remaining <= 0) break
      const count = Math.min(PAGE_SIZE, remaining)

      const response = await fetchImpl(queryUrl(since, offset, count), {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      if (!response.ok) throw new Error(`The county layer answered HTTP ${response.status}.`)

      const body = (await response.json()) as { features?: unknown[]; error?: { message?: string } }
      if (body.error) throw new Error(`The county layer returned an error: ${body.error.message ?? 'unknown'}.`)

      const features = Array.isArray(body.features) ? body.features : []
      // The county honours the count we ask for. Slice anyway: the row budget is
      // a hard cap on writes, not a request the source can overrun.
      const rows = features.slice(0, count)
      result.pages += 1
      result.fetched += rows.length
      result.written += await writeDeals(db, normaliseSales(rows), new Date(now()).toISOString())

      if (features.length < count) break
      offset += features.length
    }
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error)
  }

  if (runId !== null) {
    await db
      .prepare('UPDATE ingest_runs SET finished_at = ?, pages = ?, fetched = ?, written = ?, error = ? WHERE id = ?')
      .bind(new Date(now()).toISOString(), result.pages, result.fetched, result.written, result.error ?? null, runId)
      .run()
      .catch(() => undefined)
  }

  return result
}
