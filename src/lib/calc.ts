// The arithmetic behind /calculator, kept free of React so the tests can check
// it directly. Nothing here knows a market: every figure is derived from the
// numbers the visitor types in.

export const NUMERIC_FIELDS = [
  'purchasePrice',
  'marketValue',
  'rehabCost',
  'closingCosts',
  'monthlyRent',
  'vacancyPct',
  'taxesMonthly',
  'insuranceMonthly',
  'maintenancePct',
  'managementPct',
  'hoaMonthly',
  'downPaymentPct',
  'interestRatePct',
  'termYears',
] as const

export type NumericField = (typeof NUMERIC_FIELDS)[number]

export type LoanType = 'cash' | 'dscr' | 'hard-money' | 'seller-finance'

export type CalculatorInputs = Record<NumericField, number> & { loanType: LoanType }

// An example deal, not a market estimate. Chosen so the defaults are a
// plausible rental from day one; every value stays editable.
export const DEFAULT_INPUTS: CalculatorInputs = {
  purchasePrice: 185_000,
  marketValue: 245_000,
  rehabCost: 18_000,
  closingCosts: 5_500,
  monthlyRent: 1_900,
  vacancyPct: 5,
  taxesMonthly: 210,
  insuranceMonthly: 85,
  maintenancePct: 8,
  managementPct: 8,
  hoaMonthly: 0,
  loanType: 'dscr',
  downPaymentPct: 20,
  interestRatePct: 7.25,
  termYears: 30,
}

export type CalculatorResults = {
  downPayment: number
  loanAmount: number
  cashInvested: number
  monthlyPayment: number
  vacancyLossMonthly: number
  effectiveIncomeMonthly: number
  operatingExpensesMonthly: number
  noiMonthly: number
  noiAnnual: number
  monthlyCashFlow: number
  annualCashFlow: number
  capRatePct: number | null
  cashOnCashPct: number | null
  dscr: number | null
  fiftyRuleMonthly: number
  equityAtArv: number
  allInBasis: number
}

const clamp = (value: number) => (Number.isFinite(value) ? Math.max(0, value) : 0)

// Standard amortisation: P × i ÷ (1 − (1 + i)^−n), with i the monthly rate and
// n the number of months. A zero rate is a straight division of the principal.
export function monthlyPayment(principal: number, annualRatePct: number, termYears: number): number {
  const amount = clamp(principal)
  if (amount === 0) return 0
  const months = Math.round(clamp(termYears) * 12)
  if (months === 0) return amount
  const rate = clamp(annualRatePct) / 100 / 12
  if (rate === 0) return amount / months
  return (amount * rate) / (1 - Math.pow(1 + rate, -months))
}

export function calculate(inputs: CalculatorInputs): CalculatorResults {
  const purchasePrice = clamp(inputs.purchasePrice)
  const marketValue = clamp(inputs.marketValue)
  const rehabCost = clamp(inputs.rehabCost)
  const closingCosts = clamp(inputs.closingCosts)
  const monthlyRent = clamp(inputs.monthlyRent)
  const vacancyPct = Math.min(clamp(inputs.vacancyPct), 100)
  const maintenancePct = clamp(inputs.maintenancePct)
  const managementPct = clamp(inputs.managementPct)
  const taxesMonthly = clamp(inputs.taxesMonthly)
  const insuranceMonthly = clamp(inputs.insuranceMonthly)
  const hoaMonthly = clamp(inputs.hoaMonthly)

  // All cash means no loan, whatever the down payment field says.
  const downPaymentPct = inputs.loanType === 'cash' ? 100 : Math.min(clamp(inputs.downPaymentPct), 100)
  const downPayment = (purchasePrice * downPaymentPct) / 100
  const loanAmount = purchasePrice - downPayment
  const cashInvested = downPayment + rehabCost + closingCosts

  const payment = monthlyPayment(loanAmount, inputs.interestRatePct, inputs.termYears)

  const vacancyLossMonthly = (monthlyRent * vacancyPct) / 100
  const effectiveIncomeMonthly = monthlyRent - vacancyLossMonthly
  const maintenanceMonthly = (monthlyRent * maintenancePct) / 100
  const managementMonthly = (monthlyRent * managementPct) / 100
  const operatingExpensesMonthly =
    taxesMonthly + insuranceMonthly + hoaMonthly + maintenanceMonthly + managementMonthly

  const noiMonthly = effectiveIncomeMonthly - operatingExpensesMonthly
  const monthlyCashFlow = noiMonthly - payment
  const allInBasis = purchasePrice + rehabCost

  return {
    downPayment,
    loanAmount,
    cashInvested,
    monthlyPayment: payment,
    vacancyLossMonthly,
    effectiveIncomeMonthly,
    operatingExpensesMonthly,
    noiMonthly,
    noiAnnual: noiMonthly * 12,
    monthlyCashFlow,
    annualCashFlow: monthlyCashFlow * 12,
    // A ratio with no denominator is not a number; the page shows "n/a".
    capRatePct: allInBasis > 0 ? ((noiMonthly * 12) / allInBasis) * 100 : null,
    cashOnCashPct: cashInvested > 0 ? ((monthlyCashFlow * 12) / cashInvested) * 100 : null,
    dscr: payment > 0 ? noiMonthly / payment : null,
    // The 50% rule: half the gross rent covers every operating cost, the rest
    // has to carry the debt. Shown only for comparison with the itemised line.
    fiftyRuleMonthly: monthlyRent * 0.5 - payment,
    equityAtArv: marketValue - purchasePrice - rehabCost,
    allInBasis,
  }
}

// Inputs live in the form as strings so a field can be cleared while typing.
// Empty or unreadable values become 0; negatives are clamped by calculate().
export function readInputs(
  values: Partial<Record<NumericField, string>>,
  loanType: LoanType,
): CalculatorInputs {
  const read = (key: NumericField) => {
    const parsed = Number.parseFloat(values[key] ?? '')
    return Number.isFinite(parsed) ? parsed : 0
  }

  return {
    purchasePrice: read('purchasePrice'),
    marketValue: read('marketValue'),
    rehabCost: read('rehabCost'),
    closingCosts: read('closingCosts'),
    monthlyRent: read('monthlyRent'),
    vacancyPct: read('vacancyPct'),
    taxesMonthly: read('taxesMonthly'),
    insuranceMonthly: read('insuranceMonthly'),
    maintenancePct: read('maintenancePct'),
    managementPct: read('managementPct'),
    hoaMonthly: read('hoaMonthly'),
    downPaymentPct: read('downPaymentPct'),
    interestRatePct: read('interestRatePct'),
    termYears: read('termYears'),
    loanType,
  }
}

// Rounding for display and for tests: two decimal places, no float dust.
export function round(value: number, decimals = 2): number {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}
