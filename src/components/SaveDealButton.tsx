import { Bookmark, BookmarkCheck } from 'lucide-react'
import { useState } from 'react'

import { auth } from '../content'
import { ApiError, saveDeal, unsaveDeal, type DealDraft } from '../lib/api'
import { Button } from './Button'

// One button for both directions: the first press saves, the next removes. A
// visitor who is not signed in is sent to sign in, never shown an error.
export function SaveDealButton({ deal, className }: { deal: DealDraft; className?: string }) {
  const [savedId, setSavedId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function toggle() {
    setBusy(true)
    setError('')
    try {
      if (savedId === null) {
        const saved = await saveDeal(deal)
        setSavedId(saved.id)
      } else {
        await unsaveDeal(savedId)
        setSavedId(null)
      }
    } catch (problem) {
      if (problem instanceof ApiError && problem.status === 401) {
        window.location.assign(auth.signInHref)
        return
      }
      setError(problem instanceof Error ? problem.message : auth.save.failed)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={className}>
      <Button
        variant="secondary"
        onClick={toggle}
        disabled={busy}
        aria-pressed={savedId !== null}
        className="w-full"
      >
        {savedId === null ? <Bookmark /> : <BookmarkCheck />}
        {savedId === null ? auth.save.label : auth.save.saved}
      </Button>
      {error && <p className="mt-2 text-[12px] text-accent-3">{error}</p>}
    </div>
  )
}
