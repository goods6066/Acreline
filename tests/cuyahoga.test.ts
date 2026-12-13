import { expect, test } from 'bun:test'

import fixture from './fixtures/cuyahoga-sales.json'
import { SOURCE, dealKey, normaliseFeature, normaliseSales } from '../src/worker/cuyahoga'

// The fixture is the county layer's own answer, saved as it came back, so these
// tests describe the real rows rather than a shape we wish the county used.
const features = (fixture as { features: unknown[] }).features

function attributes(overrides: Record<string, unknown>) {
  return {
    attributes: {
      OBJECTID: 1,
      PARCEL_ID: '14007038',
      SALE_AMOUNT: 135000,
      SALE_DATE: 1788134400000,
      DEED_TYPE: 'WD-',
      PCL_ADDR_FULL: '16316 WALDEN AVE CLEVELAND, OH 44128',
      PAR_CITY: 'CLEVELAND',
      TAX_LUC_DESCRIPTION: '1-FAMILY PLATTED LOT',
      RES_BEDROOMS: 3,
      RES_BATHS: 1,
      TOTAL_RES_LIV_AREA: 1489,
      CERTIFIED_TAX_TOTAL: 122000,
      ...overrides,
    },
  }
}

test('the source is named, linked and free of any key', () => {
  expect(SOURCE.id).toBe('cuyahoga-sales')
  expect(SOURCE.publisher).toContain('Cuyahoga County')
  expect(SOURCE.layerUrl.startsWith('https://services7.arcgis.com/')).toBe(true)
  expect(SOURCE.pageUrl).toContain('geospatial.gis.cuyahogacounty.gov')
  expect(SOURCE.disclaimer).toContain('as is')
  // A key or token in the URL would be a secret in the repo.
  expect(SOURCE.layerUrl).not.toContain('token')
})

test('a county page becomes records with the county figures unchanged', () => {
  const records = normaliseSales(features)

  expect(records.length).toBe(3)

  const nelson = records.find((record) => record.parcelNumber === '13604039')
  expect(nelson).toBeDefined()
  expect(nelson?.address).toBe('10409 NELSON AVE')
  expect(nelson?.city).toBe('CLEVELAND')
  expect(nelson?.state).toBe('OH')
  expect(nelson?.zip).toBe('44105')
  expect(nelson?.saleAmount).toBe(88_000)
  expect(nelson?.saleDate).toBe('2026-08-31')
  expect(nelson?.deedType).toBe('WD-')
  expect(nelson?.propertyType).toBe('1-FAMILY PLATTED LOT')
  expect(nelson?.beds).toBe(3)
  expect(nelson?.baths).toBe(1)
  expect(nelson?.livingArea).toBe(960)
  expect(nelson?.certifiedTaxTotal).toBe(78_000)
  expect(nelson?.sourceRecordId).toBe('163834')
  expect(nelson?.sourceUrl).toContain('/FeatureServer/0/163834')
})

test('the county duplicate rows collapse to one record', () => {
  const records = normaliseSales(features)
  const walden = records.filter((record) => record.address === '16316 WALDEN AVE')

  expect(walden.length).toBe(1)
  // The lowest OBJECTID wins, so the kept row is the same on every run.
  expect(walden[0].sourceRecordId).toBe('163993')
  expect(walden[0].key).toBe(dealKey('14007038', '2026-08-31', 135_000))
})

test('the key is the county parcel, sale date and amount', () => {
  expect(dealKey('13604039', '2026-08-31', 88_000)).toBe('cuyahoga:13604039:2026-08-31:88000')
  // A record with no amount keeps its own key rather than borrowing a price.
  expect(dealKey('13604039', '2026-08-31', null)).toBe('cuyahoga:13604039:2026-08-31:na')
})

test('a record with no amount never turns into a zero', () => {
  const record = normaliseFeature(
    attributes({
      // The layer's schema allows a missing amount. Today's Cleveland rows all
      // carry one, so this is the edge case the card has to survive.
      SALE_AMOUNT: null,
    }),
  )

  expect(record).not.toBeNull()
  expect(record?.saleAmount).toBeNull()
  expect(record?.key.endsWith(':na')).toBe(true)
})

test('a zero or negative amount is treated as no amount, not as free', () => {
  for (const amount of [0, -1, Number.NaN]) {
    expect(normaliseFeature(attributes({ SALE_AMOUNT: amount }))?.saleAmount).toBeNull()
  }
})

test('a record without an address or a sale date is dropped, not guessed', () => {
  expect(normaliseFeature(attributes({ PCL_ADDR_FULL: null }))).toBeNull()
  expect(normaliseFeature(attributes({ PCL_ADDR_FULL: 'CLEVELAND, OH 44128' }))).toBeNull()
  expect(normaliseFeature(attributes({ SALE_DATE: null }))).toBeNull()
  expect(normaliseFeature(attributes({ PARCEL_ID: null }))).toBeNull()
  expect(normaliseFeature({ attributes: null })).toBeNull()
  expect(normaliseFeature(null)).toBeNull()
})

test('a missing building figure stays null instead of becoming a number', () => {
  const record = normaliseFeature(attributes({ RES_BEDROOMS: null, RES_BATHS: null, TOTAL_RES_LIV_AREA: null }))

  expect(record?.beds).toBeNull()
  expect(record?.baths).toBeNull()
  expect(record?.livingArea).toBeNull()
})
