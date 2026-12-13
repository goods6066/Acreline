import { ArrowLeft, ArrowUpRight } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Container } from '../components/Container'
import { SaveDealButton } from '../components/SaveDealButton'
import { deals } from '../content'
import { getLiveDeal, type LiveDeal } from '../lib/api'
import { calendarDate, formatDealNumber } from '../lib/deals'
import { Footer } from './Footer'
import { Nav } from './Nav'

// One county record, with the link back to the county's own data. The page adds
// nothing the record does not hold: where the county has no amount there is no
// amount row at all.
export function DealDetailPage({ id }: { id: number }) {
  const [deal, setDeal] = useState<LiveDeal | null>(null)
  const [missing, setMissing] = useState(false)

  useEffect(() => {
    let mounted = true
    getLiveDeal(id)
      .then((found) => {
        if (!mounted) return
        setDeal(found)
        document.title = `${found.title} — Acreline AI`
      })
      .catch(() => {
        if (mounted) setMissing(true)
      })
    return () => {
      mounted = false
    }
  }, [id])

  const rows: [string, string][] = []
  if (deal) {
    rows.push([deals.live.parcel, deal.parcel])
    if (deal.propertyType) rows.push([deals.live.propertyType, deal.propertyType])
    if (deal.deedType) rows.push([deals.live.deedType, deal.deedType])
    rows.push([deals.live.saleDate, calendarDate(deal.saleDate)])
    if (deal.zip) rows.push([deals.live.zip, deal.zip])
    rows.push([deals.live.sourceLabel, 'Cuyahoga County parcel sales'])
    rows.push([deals.live.readOn, calendarDate(deal.readOn)])
  }

  return (
    <>
      <Nav />
      <main className="relative overflow-hidden pb-24 pt-32 sm:pt-36">
        <div aria-hidden className="grid-lines absolute inset-x-0 top-0 h-[420px]" />
        <Container className="relative">
          <a href="/#deals" className="inline-flex items-center gap-2 text-[13px] text-muted hover:text-fg">
            <ArrowLeft className="size-3.5" />
            {deals.live.back}
          </a>

          {missing && <p className="mt-8 text-[14px] text-muted">That county record could not be found.</p>}

          {!deal && !missing && <p className="mt-8 text-[14px] text-muted">{deals.loading}</p>}

          {deal && (
            <>
              <p className="mt-8 text-[13px] font-medium uppercase tracking-wide text-accent">
                {deal.propertyType ?? 'County record'}
              </p>
              <h1 className="mt-2 text-[32px] font-semibold leading-[1.1] tracking-[-0.025em] sm:text-[40px]">
                {deal.title}
              </h1>
              <p className="mt-2 text-[15px] text-muted">{deal.cityLine}</p>

              <div className="mt-6 flex flex-wrap items-end gap-x-8 gap-y-3">
                {deal.saleAmount !== null ? (
                  <div>
                    <p className="text-[30px] font-semibold leading-none tracking-[-0.02em] tabular-nums">
                      ${deal.saleAmount.toLocaleString()}
                    </p>
                    <p className="mt-1 text-[12px] text-faint">
                      {deals.live.salePriceLabel} · {calendarDate(deal.saleDate)}
                    </p>
                  </div>
                ) : (
                  <p className="text-[14px] text-faint">{deals.live.noPrice}</p>
                )}
              </div>

              {deal.numbers.length > 0 && (
                <dl className="mt-8 grid gap-3 rounded-card bg-surface p-5 shadow-glow sm:grid-cols-3">
                  {deal.numbers.map((number) => (
                    <div key={number.label}>
                      <dt className="text-[11px] text-faint">{number.label}</dt>
                      <dd className="mt-0.5 text-[15px] font-medium tabular-nums">{formatDealNumber(number)}</dd>
                    </div>
                  ))}
                </dl>
              )}

              <dl className="mt-6 grid gap-x-8 gap-y-3 rounded-card border border-line p-5 text-[13px] sm:grid-cols-2">
                {rows.map(([label, value]) => (
                  <div key={label} className="flex items-baseline justify-between gap-4 border-b border-line/60 pb-2">
                    <dt className="text-faint">{label}</dt>
                    <dd className="text-right font-medium">{value}</dd>
                  </div>
                ))}
              </dl>

              <div className="mt-6 flex flex-wrap items-center gap-4">
                <a
                  href={deal.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[13px] font-medium text-fg underline decoration-accent/50 underline-offset-4"
                >
                  {deals.live.countyRecord}
                  <ArrowUpRight className="size-3.5" />
                </a>
                <a
                  href="https://geospatial.gis.cuyahogacounty.gov/datasets/cuyahoga::cuyahoga-parcel-sales-2021-to-present/explore"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[13px] text-muted underline decoration-line underline-offset-4 hover:text-fg"
                >
                  {deals.live.dataset}
                </a>
              </div>

              <p className="mt-6 max-w-2xl text-[12.5px] leading-relaxed text-faint">{deals.live.disclaimer}</p>

              {deal.numbers.length > 0 ? (
                <div className="mt-6 max-w-xs">
                  <SaveDealButton
                    deal={{
                      key: deal.key,
                      kind: 'live',
                      title: deal.title,
                      subtitle: `${deal.cityLine} · ${deals.live.salePriceLabel}`,
                      numbers: deal.numbers,
                    }}
                  />
                </div>
              ) : (
                <p className="mt-6 text-[12px] text-faint">{deals.live.saveUnavailable}</p>
              )}
            </>
          )}
        </Container>
      </main>
      <Footer />
    </>
  )
}
