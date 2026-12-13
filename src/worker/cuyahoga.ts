// The one live source: Cuyahoga County's public parcel sales layer.
//
// It is an ArcGIS FeatureServer that answers a plain GET with JSON, needs no
// key, pages at 2,000 rows and costs nothing per request. The county publishes
// it as "Cuyahoga Parcel Sales 2021 to Present", updated monthly, on its own
// open data hub, under the county's standard "as is" disclaimer.
//
// Two things this file refuses to do, because the cards must stay true:
// - it never invents a number: a missing amount stays null, never zero;
// - it never turns a recorded sale into an asking price. A row here is a sale
//   that already closed and was recorded by the county.
//
// The normaliser is pure: it takes the features the county returned and returns
// records, or drops a feature it cannot describe honestly.

export const SOURCE = {
  id: 'cuyahoga-sales',
  name: 'Cuyahoga County parcel sales',
  publisher: 'Cuyahoga County, Ohio',
  // The layer itself, used for the query and for the per-record link.
  layerUrl: 'https://services7.arcgis.com/GXM8JipKyc0m6HBi/arcgis/rest/services/CuyahogaSalesData/FeatureServer/0',
  // The page a person can open to read the data for themselves.
  pageUrl:
    'https://geospatial.gis.cuyahogacounty.gov/datasets/cuyahoga::cuyahoga-parcel-sales-2021-to-present/explore',
  city: 'CLEVELAND',
  cityLabel: 'Cleveland, Ohio',
  update: 'monthly',
  disclaimer:
    'Public county data, provided "as is". Acreline AI is not Cuyahoga County and does not guarantee these records. Check the county record before you act on one.',
} as const

export const OUT_FIELDS = [
  'OBJECTID',
  'PARCEL_ID',
  'PCL_ADDR_FULL',
  'SALE_AMOUNT',
  'SALE_DATE',
  'DEED_TYPE',
  'PAR_CITY',
  'TAX_LUC_DESCRIPTION',
  'RES_BEDROOMS',
  'RES_BATHS',
  'TOTAL_RES_LIV_AREA',
  'CERTIFIED_TAX_TOTAL',
].join(',')

// A record as we store it. Everything except the two always-present strings can
// be null, and null means "the county record does not say".
export type CountyDeal = {
  key: string
  sourceRecordId: string
  sourceUrl: string
  parcelNumber: string
  address: string
  city: string
  state: string
  zip: string | null
  saleAmount: number | null
  saleDate: string
  deedType: string | null
  propertyType: string | null
  beds: number | null
  baths: number | null
  livingArea: number | null
  certifiedTaxTotal: number | null
}

function text(value: unknown) {
  if (typeof value !== 'string') return ''
  return value.trim()
}

function positive(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

export function dayFromEpoch(ms: number) {
  return new Date(ms).toISOString().slice(0, 10)
}

// The county's own identifiers make the key: parcel, sale date, amount. The
// layer returns a few exact duplicate rows (same parcel, same date, same
// amount, different OBJECTID), and this key is what collapses them.
export function dealKey(parcel: string, saleDate: string, saleAmount: number | null) {
  return `cuyahoga:${parcel}:${saleDate}:${saleAmount ?? 'na'}`
}

export function recordUrl(sourceRecordId: string) {
  return `${SOURCE.layerUrl}/${sourceRecordId}?f=pjson`
}

// "10409 NELSON AVE CLEVELAND, OH 44105" -> street, state and ZIP. The city is
// taken from the county's own PAR_CITY field, so the street is the address with
// that city trimmed off the end.
function splitAddress(full: string, city: string) {
  const comma = full.lastIndexOf(',')
  const head = (comma === -1 ? full : full.slice(0, comma)).trim()
  const tail = (comma === -1 ? '' : full.slice(comma + 1)).trim()
  const stateZip = /^([A-Z]{2})\s+(\d{5})(?:-\d{4})?$/.exec(tail.toUpperCase())
  const state = stateZip?.[1] ?? 'OH'
  const zip = stateZip?.[2] ?? null

  let street = head
  const suffix = city ? ` ${city.toUpperCase()}` : ''
  if (suffix && head.toUpperCase().endsWith(suffix)) {
    street = head.slice(0, head.length - suffix.length).trim()
  }
  // "CLEVELAND, OH 44128" is a city, not a property: it has no street to show.
  if (street && city && street.toUpperCase() === city.toUpperCase()) street = ''
  return { street, state, zip }
}

// One feature -> one record, or null when it cannot be described honestly.
export function normaliseFeature(feature: unknown): CountyDeal | null {
  if (!feature || typeof feature !== 'object') return null
  const attributes = (feature as { attributes?: unknown }).attributes
  if (!attributes || typeof attributes !== 'object') return null
  const row = attributes as Record<string, unknown>

  const parcelNumber = text(row.PARCEL_ID)
  const fullAddress = text(row.PCL_ADDR_FULL)
  const saleMs = row.SALE_DATE
  if (!parcelNumber || !fullAddress) return null
  if (typeof saleMs !== 'number' || !Number.isFinite(saleMs)) return null

  const city = text(row.PAR_CITY)
  const { street, state, zip } = splitAddress(fullAddress, city)
  if (!street) return null

  const saleDate = dayFromEpoch(saleMs)
  const saleAmount = positive(row.SALE_AMOUNT)
  const sourceRecordId = String(row.OBJECTID ?? '')
  if (!sourceRecordId) return null

  return {
    key: dealKey(parcelNumber, saleDate, saleAmount),
    sourceRecordId,
    sourceUrl: recordUrl(sourceRecordId),
    parcelNumber,
    address: street,
    city,
    state,
    zip,
    saleAmount,
    saleDate,
    deedType: text(row.DEED_TYPE) || null,
    propertyType: text(row.TAX_LUC_DESCRIPTION) || null,
    beds: positive(row.RES_BEDROOMS),
    baths: positive(row.RES_BATHS),
    livingArea: positive(row.TOTAL_RES_LIV_AREA),
    certifiedTaxTotal: positive(row.CERTIFIED_TAX_TOTAL),
  }
}

// A page of features -> records, de-duplicated on the county's identifiers. The
// lowest OBJECTID wins so the row we keep is the same one on every run.
export function normaliseSales(features: unknown[]): CountyDeal[] {
  const byKey = new Map<string, CountyDeal>()
  for (const feature of features) {
    const deal = normaliseFeature(feature)
    if (!deal) continue
    const seen = byKey.get(deal.key)
    if (!seen || Number(deal.sourceRecordId) < Number(seen.sourceRecordId)) byKey.set(deal.key, deal)
  }
  return [...byKey.values()]
}
