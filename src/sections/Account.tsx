import { useEffect, useState } from 'react'

import { Button } from '../components/Button'
import { Container } from '../components/Container'
import { auth } from '../content'
import {
  deleteAccount,
  getSession,
  listSavedDeals,
  signOut,
  unsaveDeal,
  type SavedDeal,
  type SessionUser,
} from '../lib/api'
import { formatDealNumber, savedOn } from '../lib/deals'
import { Footer } from './Footer'
import { Nav } from './Nav'

// The signed-in page. It asks the server who is signed in rather than trusting
// anything in the page, so a stale tab cannot show one person another's deals.
export function AccountPage() {
  const [user, setUser] = useState<SessionUser | null>(null)
  const [deals, setDeals] = useState<SavedDeal[]>([])
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [message, setMessage] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    document.title = auth.account.title
    let live = true
    ;(async () => {
      try {
        const session = await getSession()
        if (!live) return
        if (!session) {
          window.location.replace(auth.signInHref)
          return
        }
        setUser(session)
        setDeals(await listSavedDeals())
        if (live) setState('ready')
      } catch {
        if (live) {
          setState('error')
          setMessage(auth.account.failed)
        }
      }
    })()
    return () => {
      live = false
    }
  }, [])

  async function remove(id: number) {
    try {
      await unsaveDeal(id)
      setDeals((current) => current.filter((deal) => deal.id !== id))
    } catch {
      setMessage(auth.account.failed)
    }
  }

  async function leave() {
    try {
      await signOut()
    } finally {
      window.location.assign('/')
    }
  }

  // The second press is the one that deletes: the first only opens the warning.
  async function removeAccount() {
    setDeleting(true)
    setMessage('')
    try {
      await deleteAccount()
      window.location.assign('/')
    } catch {
      setMessage(auth.account.deleteFailed)
      setDeleting(false)
    }
  }

  return (
    <>
      <Nav />
      <main className="relative overflow-hidden pb-24 pt-32 sm:pt-36">
        <div aria-hidden className="grid-lines absolute inset-x-0 top-0 h-[420px]" />
        <Container className="relative">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-[13px] font-medium text-accent">{auth.account.eyebrow}</p>
              <h1 className="mt-2 text-[32px] font-semibold leading-[1.1] tracking-[-0.025em] sm:text-[40px]">
                {auth.account.title}
              </h1>
              <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-muted">{auth.account.description}</p>
              {user && <p className="mt-2 text-[13px] text-faint">{user.email}</p>}
            </div>
            <Button variant="secondary" onClick={leave}>
              {auth.account.signOut}
            </Button>
          </div>

          <p className="mt-6 rounded-control bg-white/[0.03] px-4 py-3 text-[12.5px] leading-relaxed text-muted">
            {auth.account.note}
          </p>

          {state === 'loading' && <p className="mt-10 text-[14px] text-muted">{auth.account.loading}</p>}

          {state === 'ready' && deals.length === 0 && (
            <div className="depth relative mt-8 rounded-card bg-surface p-8 text-center">
              <p className="text-[16px] font-medium">{auth.account.empty}</p>
              <p className="mt-2 text-[14px] text-muted">{auth.account.emptyHint}</p>
              <div className="mt-5 flex flex-wrap justify-center gap-3">
                <Button href="/#deals" variant="secondary">
                  {auth.account.browse}
                </Button>
                <Button href="/calculator" variant="secondary">
                  {auth.account.calculator}
                </Button>
              </div>
            </div>
          )}

          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            {deals.map((deal) => (
              <article key={deal.id} className="depth relative flex flex-col rounded-card bg-surface p-5 shadow-glow">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <span className="inline-flex rounded-[7px] bg-accent/15 px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-accent">
                      {deal.kind === 'preview'
                        ? auth.account.previewChip
                        : deal.kind === 'live'
                          ? auth.account.liveChip
                          : auth.account.calculatorChip}
                    </span>
                    <h2 className="mt-3 text-[16px] font-semibold tracking-tight">{deal.title}</h2>
                    {deal.subtitle && <p className="text-[13px] text-muted">{deal.subtitle}</p>}
                  </div>
                  <Button variant="ghost" onClick={() => remove(deal.id)} className="px-3">
                    {auth.account.remove}
                  </Button>
                </div>

                <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-3 xs:grid-cols-3">
                  {deal.numbers.map((number) => (
                    <div key={number.label}>
                      <dt className="text-[11px] text-faint">{number.label}</dt>
                      <dd className="mt-0.5 text-[14px] font-medium tabular-nums">{formatDealNumber(number)}</dd>
                    </div>
                  ))}
                </dl>

                <p className="mt-3 text-[11px] text-faint">
                  {auth.account.savedOn} {savedOn(deal.savedAt)}
                </p>
              </article>
            ))}
          </div>

          <section className="depth relative mt-10 rounded-card bg-surface p-6">
            <h2 className="text-[16px] font-semibold">{auth.account.deleteTitle}</h2>
            <p className="mt-2 max-w-xl text-[13px] leading-relaxed text-muted">{auth.account.deleteWarning}</p>

            {confirming ? (
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <Button
                  variant="secondary"
                  onClick={removeAccount}
                  disabled={deleting}
                  className="text-accent-3 [--depth-edge:rgb(255_77_109/0.45)]"
                >
                  {auth.account.deleteConfirm}
                </Button>
                <Button variant="ghost" onClick={() => setConfirming(false)} disabled={deleting}>
                  {auth.account.deleteCancel}
                </Button>
              </div>
            ) : (
              <Button
                variant="secondary"
                onClick={() => setConfirming(true)}
                className="mt-4 text-accent-3 [--depth-edge:rgb(255_77_109/0.35)]"
              >
                {auth.account.deleteButton}
              </Button>
            )}
          </section>

          {message && <p className="mt-6 text-[13px] text-accent-3">{message}</p>}
        </Container>
      </main>
      <Footer />
    </>
  )
}
