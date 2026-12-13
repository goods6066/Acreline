import { ArrowUpRight, BedDouble, Bath, Ruler, Eye } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Container } from '../components/Container'
import { Reveal } from '../components/Reveal'
import { SaveDealButton } from '../components/SaveDealButton'
import { SectionHeading } from '../components/SectionHeading'
import { deals } from '../content'
import { listLiveDeals, type LiveDeal } from '../lib/api'
import { cx } from '../lib/cx'
import { calendarDate, previewDealKey } from '../lib/deals'

const toneClass: Record<string, string> = {
  accent: 'bg-accent/15 text-accent',
  violet: 'bg-accent-3/15 text-accent-3',
  teal: 'bg-accent-2/15 text-accent-2',
}

// The feed has two honest states. Real records from the county layer when we
// have them, and the example cards under a preview label when we do not. The
// example cards never appear next to live rows, and nothing on a live card is
// estimated: a record with no amount shows no amount.
export function Showcase() {
  const [rows, setRows] = useState<LiveDeal[] | null>(null)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let mounted = true
    listLiveDeals()
      .then((feed) => {
        if (mounted) setRows(feed.deals)
      })
      .catch(() => {
        if (!mounted) return
        setRows([])
        setNotice(deals.failed)
      })
    return () => {
      mounted = false
    }
  }, [])

  const live = rows ?? []
  const showingLive = live.length > 0

  return (
    <section id="deals" className="scroll-mt-24 border-t border-line py-24 sm:py-32">
      <Container>
        <SectionHeading eyebrow={deals.eyebrow} title={deals.title} description={deals.description} />

        <Reveal className="mt-6 flex justify-center">
          <p className="depth relative inline-flex items-center gap-2 rounded-control bg-accent/10 px-4 py-2 text-center text-[13px] text-accent [--depth-edge:rgb(255_122_69/0.3)]">
            <Eye className="size-3.5 shrink-0" />
            {showingLive ? deals.liveNote : deals.note}
          </p>
        </Reveal>

        {rows === null && <p className="mt-8 text-center text-[13px] text-muted">{deals.loading}</p>}

        {rows !== null && !showingLive && (
          <>
            {notice && <p className="mt-6 text-center text-[13px] text-muted">{notice}</p>}
            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {deals.items.map((deal, i) => (
                <PreviewCard key={deal.address} deal={deal} index={i} />
              ))}
            </div>
          </>
        )}

        {showingLive && (
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {live.map((deal, i) => (
              <LiveCard key={deal.key} deal={deal} index={i} />
            ))}
          </div>
        )}
      </Container>
    </section>
  )
}

type PreviewDeal = (typeof deals.items)[number]

function PreviewCard({ deal, index }: { deal: PreviewDeal; index: number }) {
  return (
    <Reveal delay={(index % 3) * 0.07} className="h-full">
      <article className="depth relative flex h-full flex-col rounded-card bg-surface p-5 shadow-glow transition-colors duration-300 hover:[--depth-edge:rgb(255_122_69/0.35)]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <span className={cx('inline-flex rounded-[7px] px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide', toneClass[deal.tone])}>
              {deal.tag}
            </span>
            <h3 className="mt-3 truncate text-[16px] font-semibold tracking-tight">{deal.address}</h3>
            <p className="truncate text-[13px] text-muted">{deal.city}</p>
          </div>
          <div className="text-right">
            <p className="text-[20px] font-semibold leading-none tracking-[-0.02em] tabular-nums">${deal.price.toLocaleString()}</p>
            <p className="mt-1 text-[11px] text-faint">asking</p>
          </div>
        </div>

        <div className="mt-4 flex items-center gap-4 border-y border-line py-3 text-[12px] text-muted">
          <span className="inline-flex items-center gap-1.5">
            <BedDouble className="size-3.5" />
            {deal.beds} bd
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Bath className="size-3.5" />
            {deal.baths} ba
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Ruler className="size-3.5" />
            {deal.sqft.toLocaleString()} sqft
          </span>
        </div>

        <dl className="mt-4 grid grid-cols-3 gap-2">
          {[
            ['Est. rent', `$${deal.rent.toLocaleString()}`],
            ['Cash flow', `$${deal.cashFlow.toLocaleString()}`],
            ['DSCR', deal.dscr.toFixed(2)],
          ].map(([label, value], index) => (
            <div key={label}>
              <dt className="text-[11px] text-faint">{label}</dt>
              <dd className={cx('mt-0.5 text-[14px] font-medium tabular-nums', index === 1 ? 'text-accent-2' : 'text-fg')}>
                {value}
              </dd>
            </div>
          ))}
        </dl>

        <div className="mt-4 flex items-center justify-between border-t border-line pt-3">
          <span className="text-[11px] text-faint">Est. value ${deal.value.toLocaleString()}</span>
          <span className="inline-flex items-center gap-1 text-[12px] font-medium text-fg">
            View deal
            <ArrowUpRight className="size-3.5" />
          </span>
        </div>

        {/* Saves the numbers shown on this card, as an example deal. */}
        <SaveDealButton
          className="mt-3"
          deal={{
            key: previewDealKey(deal.address),
            kind: 'preview',
            title: deal.address,
            subtitle: `${deal.city} · ${deal.tag}`,
            numbers: [
              { label: 'Asking', value: deal.price, format: 'usd' },
              { label: 'Est. value', value: deal.value, format: 'usd' },
              { label: 'Est. rent', value: deal.rent, format: 'usd' },
              { label: 'Cash flow', value: deal.cashFlow, format: 'usd' },
              { label: 'DSCR', value: deal.dscr, format: 'ratio' },
              { label: 'Sqft', value: deal.sqft, format: 'int' },
            ],
          }}
        />
      </article>
    </Reveal>
  )
}

function LiveCard({ deal, index }: { deal: LiveDeal; index: number }) {
  const facts: [string, string][] = []
  if (deal.saleAmount !== null) facts.push(['Recorded sale', `$${deal.saleAmount.toLocaleString()}`])
  if (deal.pricePerSqft !== null) facts.push(['Sale $/sqft', `$${deal.pricePerSqft.toLocaleString()}`])
  if (deal.certifiedTaxTotal !== null) facts.push(['County tax value', `$${deal.certifiedTaxTotal.toLocaleString()}`])

  return (
    <Reveal delay={(index % 3) * 0.07} className="h-full">
      <article className="depth relative flex h-full flex-col rounded-card bg-surface p-5 shadow-glow transition-colors duration-300 hover:[--depth-edge:rgb(255_122_69/0.35)]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {deal.propertyType && (
              <span className="inline-flex rounded-[7px] bg-accent/15 px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-accent">
                {deal.propertyType}
              </span>
            )}
            <h3 className="mt-3 truncate text-[16px] font-semibold tracking-tight">{deal.title}</h3>
            <p className="truncate text-[13px] text-muted">{deal.cityLine}</p>
          </div>
          <div className="shrink-0 text-right">
            {deal.saleAmount !== null ? (
              <>
                <p className="text-[20px] font-semibold leading-none tracking-[-0.02em] tabular-nums">
                  ${deal.saleAmount.toLocaleString()}
                </p>
                <p className="mt-1 text-[11px] text-faint">{deals.live.salePriceLabel}</p>
              </>
            ) : (
              <p className="max-w-[9rem] text-[12px] text-faint">{deals.live.noPrice}</p>
            )}
            <p className="mt-1 text-[11px] text-faint">{calendarDate(deal.saleDate)}</p>
          </div>
        </div>

        {(deal.beds !== null || deal.baths !== null || deal.livingArea !== null) && (
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-y border-line py-3 text-[12px] text-muted">
            {deal.beds !== null && (
              <span className="inline-flex items-center gap-1.5">
                <BedDouble className="size-3.5" />
                {deal.beds} bd
              </span>
            )}
            {deal.baths !== null && (
              <span className="inline-flex items-center gap-1.5">
                <Bath className="size-3.5" />
                {deal.baths} ba
              </span>
            )}
            {deal.livingArea !== null && (
              <span className="inline-flex items-center gap-1.5">
                <Ruler className="size-3.5" />
                {deal.livingArea.toLocaleString()} sqft
              </span>
            )}
          </div>
        )}

        {facts.length > 0 && (
          <dl className="mt-4 grid grid-cols-3 gap-2">
            {facts.slice(0, 3).map(([label, value]) => (
              <div key={label}>
                <dt className="text-[11px] text-faint">{label}</dt>
                <dd className="mt-0.5 text-[14px] font-medium tabular-nums text-fg">{value}</dd>
              </div>
            ))}
          </dl>
        )}

        <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-3">
          <span className="text-[11px] text-faint">
            {deals.live.sourceName} · {deals.live.read} {calendarDate(deal.readOn)}
          </span>
          <a href={`/deal/${deal.id}`} className="inline-flex items-center gap-1 text-[12px] font-medium text-fg">
            {deals.live.view}
            <ArrowUpRight className="size-3.5" />
          </a>
        </div>

        {deal.numbers.length > 0 ? (
          <SaveDealButton
            className="mt-3"
            deal={{
              key: deal.key,
              kind: 'live',
              title: deal.title,
              subtitle: `${deal.cityLine} · ${deals.live.salePriceLabel}`,
              numbers: deal.numbers,
            }}
          />
        ) : (
          <p className="mt-3 text-[11px] text-faint">{deals.live.saveUnavailable}</p>
        )}
      </article>
    </Reveal>
  )
}
