// Deal keys and number formatting, shared by the cards, the calculator and the
// account page, so all three show the same figure with the same units.
import type { DealNumber } from './api'
import { NUMERIC_FIELDS, type CalculatorInputs } from './calc'

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const usdCents = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

export function formatDealNumber({ value, format }: DealNumber) {
  switch (format) {
    case 'usd':
      return usd.format(value)
    case 'usd2':
      return usdCents.format(value)
    case 'pct':
      return `${value.toFixed(2)}%`
    case 'ratio':
      return value.toFixed(2)
    default:
      return String(Math.round(value))
  }
}

// A stable key per preview card, so saving the same example twice updates the
// one row instead of adding another.
export function previewDealKey(address: string) {
  const slug = address
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
  return `preview:${slug}`
}

// The calculator key is the numbers themselves: saving the same calculation
// twice updates the row, and saving different figures adds a new one.
export function calculatorDealKey(inputs: CalculatorInputs) {
  return `calc:${inputs.loanType}:${NUMERIC_FIELDS.map((field) => inputs[field]).join(',')}`
}

// A county sale date is a calendar day, not an instant. It is formatted from its
// own parts so a reader west of UTC never sees the day before.
export function calendarDate(iso: string) {
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number)
  if (!year || !month || !day) return iso
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

export function savedOn(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}
