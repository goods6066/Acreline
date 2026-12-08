import { expect, test } from 'bun:test'

import {
  calculate,
  DEFAULT_INPUTS,
  monthlyPayment,
  readInputs,
  round,
  type CalculatorInputs,
} from '../src/lib/calc'

// The worked example, checked by hand:
//   200,000 purchase, 20,000 rehab, 5,000 closing, 25% down at 6% for 30 years
//   loan 150,000, payment 899.3258
//   rent 2,000 − 5% vacancy = 1,900; costs 200 tax + 100 insurance
//     + 200 maintenance (10%) + 160 management (8%) = 660
//   NOI 1,240; cash invested 50,000 + 20,000 + 5,000 = 75,000
const workedExample: CalculatorInputs = {
  ...DEFAULT_INPUTS,
  purchasePrice: 200_000,
  marketValue: 250_000,
  rehabCost: 20_000,
  closingCosts: 5_000,
  monthlyRent: 2_000,
  vacancyPct: 5,
  taxesMonthly: 200,
  insuranceMonthly: 100,
  maintenancePct: 10,
  managementPct: 8,
  hoaMonthly: 0,
  loanType: 'dscr',
  downPaymentPct: 25,
  interestRatePct: 6,
  termYears: 30,
}

test('the worked example matches the hand calculation', () => {
  const results = calculate(workedExample)

  expect(round(results.loanAmount)).toBe(150_000)
  expect(round(results.downPayment)).toBe(50_000)
  expect(round(results.cashInvested)).toBe(75_000)
  expect(round(results.monthlyPayment)).toBe(899.33)

  expect(round(results.noiMonthly)).toBe(1_240)
  expect(round(results.monthlyCashFlow)).toBe(340.67)
  expect(round(results.annualCashFlow)).toBe(4_088.09)

  expect(round(results.capRatePct!)).toBe(6.76)
  expect(round(results.cashOnCashPct!)).toBe(5.45)
  expect(round(results.dscr!)).toBe(1.38)
  expect(round(results.fiftyRuleMonthly)).toBe(100.67)
  expect(round(results.equityAtArv)).toBe(30_000)
})

test('a full cash purchase removes the loan payment and reports no DSCR', () => {
  const results = calculate({ ...workedExample, downPaymentPct: 100 })

  expect(round(results.loanAmount)).toBe(0)
  expect(round(results.monthlyPayment)).toBe(0)
  expect(results.dscr).toBeNull()
  expect(round(results.cashInvested)).toBe(225_000)
  // The whole NOI is now cash flow: 1,240 a month, 14,880 a year.
  expect(round(results.monthlyCashFlow)).toBe(1_240)
  expect(round(results.annualCashFlow)).toBe(14_880)
  expect(round(results.capRatePct!)).toBe(6.76)
  expect(round(results.cashOnCashPct!)).toBe(6.61)
})

test('all cash ignores the down payment field and carries no debt service', () => {
  const results = calculate({ ...workedExample, loanType: 'cash', downPaymentPct: 25 })

  expect(round(results.downPayment)).toBe(200_000)
  expect(round(results.loanAmount)).toBe(0)
  expect(round(results.monthlyPayment)).toBe(0)
  expect(results.dscr).toBeNull()
})

test('zero rent loses the operating costs and the whole payment', () => {
  const results = calculate({ ...workedExample, monthlyRent: 0 })

  // No rent means no vacancy, maintenance or management either.
  expect(round(results.vacancyLossMonthly)).toBe(0)
  expect(round(results.operatingExpensesMonthly)).toBe(300)
  expect(round(results.noiMonthly)).toBe(-300)
  expect(round(results.monthlyCashFlow)).toBe(-1_199.33)
  expect(round(results.annualCashFlow)).toBe(-14_391.91)
  expect(round(results.dscr!)).toBe(-0.33)
  expect(round(results.capRatePct!)).toBe(-1.64)
  // Cash-on-cash uses the annual cash flow after debt service, not the NOI:
  // −14,391.91 ÷ 75,000 = −19.19%.
  expect(round(results.cashOnCashPct!)).toBe(-19.19)
  expect(round(results.fiftyRuleMonthly)).toBe(-899.33)
})

test('a zero purchase price cannot divide by zero', () => {
  const results = calculate({
    ...DEFAULT_INPUTS,
    purchasePrice: 0,
    marketValue: 0,
    rehabCost: 0,
    closingCosts: 0,
    monthlyRent: 0,
    taxesMonthly: 0,
    insuranceMonthly: 0,
    hoaMonthly: 0,
    maintenancePct: 0,
    managementPct: 0,
    vacancyPct: 0,
    downPaymentPct: 20,
    interestRatePct: 7,
    termYears: 30,
  })

  expect(round(results.cashInvested)).toBe(0)
  expect(round(results.monthlyPayment)).toBe(0)
  expect(round(results.monthlyCashFlow)).toBe(0)
  expect(results.capRatePct).toBeNull()
  expect(results.cashOnCashPct).toBeNull()
  expect(results.dscr).toBeNull()
  for (const value of Object.values(results)) {
    if (typeof value === 'number') expect(Number.isFinite(value)).toBe(true)
  }
})

test('a zero interest rate divides the principal evenly', () => {
  expect(round(monthlyPayment(120_000, 0, 30))).toBe(333.33)
  expect(monthlyPayment(0, 7, 30)).toBe(0)
})

test('the form reads empty and unreadable fields as zero and keeps the loan type', () => {
  const inputs = readInputs({ purchasePrice: '', monthlyRent: 'not a number', termYears: '30' }, 'hard-money')
  expect(inputs.purchasePrice).toBe(0)
  expect(inputs.monthlyRent).toBe(0)
  expect(inputs.termYears).toBe(30)
  expect(inputs.loanType).toBe('hard-money')
})

test('negative inputs are clamped rather than producing nonsense', () => {
  const results = calculate({ ...workedExample, purchasePrice: -10, downPaymentPct: -20, monthlyRent: -50 })
  expect(round(results.loanAmount)).toBe(0)
  expect(round(results.cashInvested)).toBe(25_000)
  expect(Number.isFinite(results.monthlyCashFlow)).toBe(true)
})
