import { ChevronDown, RotateCcw } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '../components/Button'
import { Container } from '../components/Container'
import { SaveDealButton } from '../components/SaveDealButton'
import { SectionHeading } from '../components/SectionHeading'
import { auth, calculator } from '../content'
import {
  calculate,
  DEFAULT_INPUTS,
  NUMERIC_FIELDS,
  readInputs,
  type LoanType,
  type NumericField,
} from '../lib/calc'
import { cx } from '../lib/cx'
import { calculatorDealKey } from '../lib/deals'
import { Footer } from './Footer'
import { Nav } from './Nav'

const usd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
})

const usdCents = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

const percent = (value: number | null) => (value === null ? 'n/a' : `${value.toFixed(2)}%`)
const ratio = (value: number | null) => (value === null ? 'n/a' : value.toFixed(2))

function initialValues(): Record<NumericField, string> {
  return Object.fromEntries(NUMERIC_FIELDS.map((key) => [key, String(DEFAULT_INPUTS[key])])) as Record<
    NumericField,
    string
  >
}

function InputField({
  field,
  value,
  onChange,
}: {
  field: NumericField
  value: string
  onChange: (value: string) => void
}) {
  const { label, unit } = calculator.fields[field]
  const id = `calc-${field}`
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-[13px] text-muted">
          {label}
        </label>
        <span className="text-[11px] text-faint">{unit}</span>
      </div>
      <div className="depth relative mt-1.5 flex h-11 items-center rounded-control bg-bg/50 px-3 focus-within:[--depth-edge:rgb(255_122_69/0.7)]">
        <input
          id={id}
          type="number"
          inputMode="decimal"
          min={0}
          step={field === 'termYears' ? 1 : 'any'}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="h-full w-full min-w-0 bg-transparent text-[15px] tabular-nums outline-none"
        />
      </div>
    </div>
  )
}

function LoanTypeField({
  value,
  onChange,
}: {
  value: LoanType
  onChange: (value: LoanType) => void
}) {
  return (
    <div className="sm:col-span-2">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor="calc-loanType" className="text-[13px] text-muted">
          {calculator.loanTypeLabel}
        </label>
        <span className="text-[11px] text-faint">{calculator.loanTypeHint}</span>
      </div>
      <div className="depth relative mt-1.5 flex h-11 items-center rounded-control bg-bg/50 px-3 focus-within:[--depth-edge:rgb(255_122_69/0.7)]">
        <select
          id="calc-loanType"
          value={value}
          onChange={(event) => onChange(event.target.value as LoanType)}
          className="h-full w-full appearance-none bg-transparent pr-6 text-[15px] outline-none"
        >
          {calculator.loanTypes.map((option) => (
            <option key={option.value} value={option.value} className="bg-surface text-fg">
              {option.label}
            </option>
          ))}
        </select>
        <ChevronDown aria-hidden className="pointer-events-none absolute right-3 size-4 text-faint" />
      </div>
    </div>
  )
}

function ResultRow({
  label,
  value,
  formula,
  note,
}: {
  label: string
  value: string
  formula: string
  note?: string
}) {
  return (
    <div className="py-4">
      <div className="flex items-baseline justify-between gap-4">
        <dt className="text-[14px] text-fg">{label}</dt>
        <dd className="text-right text-[16px] font-medium tabular-nums">{value}</dd>
      </div>
      <p className="mt-1 text-[12px] leading-snug text-faint">{formula}</p>
      {note && <p className="mt-1 text-[12px] leading-snug text-accent-2">{note}</p>}
    </div>
  )
}

export function CalculatorPage() {
  const [values, setValues] = useState(initialValues)
  const [loanType, setLoanType] = useState<LoanType>(DEFAULT_INPUTS.loanType)

  useEffect(() => {
    document.title = calculator.metaTitle
  }, [])

  const inputs = readInputs(values, loanType)
  const results = calculate(inputs)
  const monthlyCashFlow = results.monthlyCashFlow

  // What "Save" keeps: the figures on screen, with their own labels and units.
  // A ratio with no denominator (no loan, or nothing invested) is left out
  // rather than saved as a puzzle zero.
  const savedNumbers = [
    { label: calculator.results.monthlyCashFlow.label, value: monthlyCashFlow, format: 'usd2' as const },
    { label: calculator.results.cashInvested.label, value: results.cashInvested, format: 'usd' as const },
    ...(results.capRatePct === null
      ? []
      : [{ label: calculator.results.capRate.label, value: results.capRatePct, format: 'pct' as const }]),
    ...(results.cashOnCashPct === null
      ? []
      : [{ label: calculator.results.cashOnCash.label, value: results.cashOnCashPct, format: 'pct' as const }]),
    ...(results.dscr === null
      ? []
      : [{ label: calculator.results.dscr.label, value: results.dscr, format: 'ratio' as const }]),
  ]

  const reset = () => {
    setValues(initialValues())
    setLoanType(DEFAULT_INPUTS.loanType)
  }

  return (
    <>
      <Nav />
      <main className="relative overflow-hidden pb-24 pt-32 sm:pt-36">
        <div aria-hidden className="grid-lines absolute inset-x-0 top-0 h-[520px]" />
        <Container className="relative">
          <SectionHeading eyebrow={calculator.eyebrow} title={calculator.title} description={calculator.description} />

          <p className="depth relative mx-auto mt-7 max-w-2xl rounded-control bg-white/[0.03] px-4 py-3 text-center text-[12.5px] leading-relaxed text-muted">
            {calculator.disclaimer}
          </p>

          <div className="mt-10 grid gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:items-start">
            <form
              onSubmit={(event) => event.preventDefault()}
              className="depth relative rounded-card bg-surface p-6 shadow-glow sm:p-7"
            >
              <h2 className="text-[18px] font-semibold tracking-[-0.01em]">{calculator.inputsHeading}</h2>

              <div className="mt-6 flex flex-col gap-6">
                {calculator.groups.map((group) => (
                  <div key={group.title} className="border-t border-line pt-6 first:border-t-0 first:pt-0">
                    <h3 className="text-[15px] font-semibold">{group.title}</h3>
                    <p className="mt-1 text-[12px] leading-relaxed text-faint">{group.note}</p>
                    <div className="mt-4 grid gap-4 sm:grid-cols-2">
                      {group.fields.map((key) =>
                        key === 'loanType' ? (
                          <LoanTypeField key={key} value={loanType} onChange={setLoanType} />
                        ) : (
                          <InputField
                            key={key}
                            field={key}
                            value={values[key]}
                            onChange={(next) => setValues((current) => ({ ...current, [key]: next }))}
                          />
                        ),
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-7 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
                <p className="text-[12px] text-faint">{calculator.exampleNote}</p>
                <Button variant="secondary" onClick={reset}>
                  <RotateCcw />
                  {calculator.reset}
                </Button>
              </div>
            </form>

            <div className="flex flex-col gap-5">
              <div className="depth relative overflow-hidden rounded-card bg-surface p-6 shadow-glow sm:p-7">
                <p className="text-[12px] font-medium uppercase tracking-[0.08em] text-faint">
                  {calculator.results.monthlyCashFlow.label}
                </p>
                <p
                  className={cx(
                    'mt-2 text-[42px] font-semibold leading-none tracking-[-0.035em] tabular-nums sm:text-[48px]',
                    monthlyCashFlow < 0 ? 'text-accent-3' : 'text-fg',
                  )}
                >
                  {usdCents.format(monthlyCashFlow)}
                </p>
                <p className="mt-2 text-[14px] text-muted">
                  {usd.format(results.annualCashFlow)} {calculator.perYear}
                </p>
                <p className="mt-1 text-[12px] text-faint">{calculator.results.monthlyCashFlow.formula}</p>
                <p className="text-[12px] text-faint">{calculator.results.annualCashFlow.formula}</p>

                <SaveDealButton
                  className="mt-5"
                  deal={{
                    key: calculatorDealKey(inputs),
                    kind: 'calculator',
                    title: auth.save.calculatorTitle,
                    subtitle: `${usd.format(inputs.purchasePrice)} purchase · ${usd.format(inputs.monthlyRent)}/mo rent`,
                    numbers: savedNumbers,
                  }}
                />
              </div>

              <div className="depth relative rounded-card bg-surface p-6">
                <h2 className="text-[15px] font-semibold">{calculator.resultsHeading}</h2>
                <dl className="mt-2 divide-y divide-line">
                  <ResultRow
                    label={calculator.results.monthlyPayment.label}
                    value={usdCents.format(results.monthlyPayment)}
                    formula={calculator.results.monthlyPayment.formula}
                  />
                  <ResultRow
                    label={calculator.results.cashInvested.label}
                    value={usd.format(results.cashInvested)}
                    formula={calculator.results.cashInvested.formula}
                  />
                  <ResultRow
                    label={calculator.results.capRate.label}
                    value={percent(results.capRatePct)}
                    formula={calculator.results.capRate.formula}
                  />
                  <ResultRow
                    label={calculator.results.cashOnCash.label}
                    value={percent(results.cashOnCashPct)}
                    formula={calculator.results.cashOnCash.formula}
                  />
                  <ResultRow
                    label={calculator.results.dscr.label}
                    value={ratio(results.dscr)}
                    formula={calculator.results.dscr.formula}
                    note={results.dscr === null ? calculator.dscrNoLoan : undefined}
                  />
                  <ResultRow
                    label={calculator.results.fiftyRule.label}
                    value={`${usdCents.format(results.fiftyRuleMonthly)}${calculator.perMonth}`}
                    formula={calculator.results.fiftyRule.formula}
                  />
                  <ResultRow
                    label={calculator.results.equity.label}
                    value={usd.format(results.equityAtArv)}
                    formula={calculator.results.equity.formula}
                  />
                </dl>
              </div>

              <div className="depth relative rounded-card bg-surface p-6">
                <h2 className="text-[15px] font-semibold">{calculator.breakdown.title}</h2>
                <dl className="mt-3 flex flex-col gap-2 text-[13.5px]">
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted">{calculator.breakdown.rent}</dt>
                    <dd className="tabular-nums">{usdCents.format(inputs.monthlyRent)}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted">{calculator.breakdown.vacancy}</dt>
                    <dd className="tabular-nums text-accent-3">−{usdCents.format(results.vacancyLossMonthly)}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted">{calculator.breakdown.operating}</dt>
                    <dd className="tabular-nums text-accent-3">−{usdCents.format(results.operatingExpensesMonthly)}</dd>
                  </div>
                  <div className="mt-1 flex justify-between gap-4 border-t border-line pt-3 font-medium">
                    <dt>{calculator.breakdown.noi}</dt>
                    <dd className="tabular-nums">{usdCents.format(results.noiMonthly)}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted">{calculator.breakdown.payment}</dt>
                    <dd className="tabular-nums text-accent-3">−{usdCents.format(results.monthlyPayment)}</dd>
                  </div>
                  <div className="mt-1 flex justify-between gap-4 border-t border-line pt-3 font-medium">
                    <dt>{calculator.breakdown.cashFlow}</dt>
                    <dd
                      className={cx(
                        'tabular-nums',
                        monthlyCashFlow < 0 ? 'text-accent-3' : 'text-accent-2',
                      )}
                    >
                      {usdCents.format(monthlyCashFlow)}
                    </dd>
                  </div>
                </dl>
                <p className="mt-4 border-t border-line pt-4 text-[12px] leading-relaxed text-faint">
                  {calculator.breakdown.note}
                </p>
              </div>

              <div className="depth relative rounded-card bg-surface p-6">
                <h2 className="text-[15px] font-semibold">{calculator.assumptions.title}</h2>
                <ul className="mt-3 flex flex-col gap-2.5">
                  {calculator.assumptions.items.map((item) => (
                    <li key={item} className="flex gap-2 text-[13px] leading-relaxed text-muted">
                      <span aria-hidden className="mt-1.5 size-1 shrink-0 rounded-full bg-accent" />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </Container>
      </main>
      <Footer />
    </>
  )
}
