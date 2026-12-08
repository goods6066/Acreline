import { ArrowRight, Check } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import { Aurora } from '../components/Aurora'
import { Button } from '../components/Button'
import { Container } from '../components/Container'
import { InlineText } from '../components/InlineText'
import { Reveal } from '../components/Reveal'
import { cta } from '../content'

export function Cta() {
  const [email, setEmail] = useState('')
  // Offscreen, out of the tab order and hidden from assistive tech. The name is
  // deliberately meaningless and the ignore attributes keep password managers
  // and address autofill out of it, so a real person's browser never fills it.
  const [trap, setTrap] = useState('')
  const [state, setState] = useState<'idle' | 'sending' | 'done' | 'error'>('idle')
  const [message, setMessage] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    setState('sending')
    try {
      const response = await fetch('/api/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, acrel_ref: trap }),
      })
      const body = (await response.json()) as { error?: string }
      if (!response.ok) throw new Error(body.error ?? 'Something went wrong.')
      setState('done')
      setMessage(cta.success)
    } catch (error) {
      setState('error')
      setMessage(error instanceof Error ? error.message : 'Something went wrong.')
    }
  }

  return (
    <section id="cta" className="scroll-mt-24 py-12">
      <Container>
        <Reveal>
          <div className="depth relative overflow-hidden rounded-[32px] bg-surface px-6 py-20 text-center shadow-glow sm:px-12 sm:py-28">
            <Aurora intensity={0.8} />
            <div aria-hidden className="grid-lines absolute inset-0" />
            <div aria-hidden className="noise pointer-events-none absolute inset-0" />
            <div className="relative mx-auto max-w-xl">
              <h2 className="text-balance text-[36px] font-semibold leading-[1.05] tracking-[-0.03em] sm:text-[52px]">{cta.title}</h2>
              <p className="mt-4 text-[16px] text-muted sm:text-[18px]">{cta.description}</p>

              {state === 'done' ? (
                <p className="depth relative mx-auto mt-8 inline-flex h-13 items-center gap-2 rounded-control-lg bg-accent-2/10 px-5 text-[15px] text-accent-2 [--depth-edge:rgb(255_181_71/0.35)]">
                  <Check className="size-4" />
                  {message}
                </p>
              ) : (
                <form onSubmit={submit} className="mx-auto mt-8 flex max-w-md flex-col gap-2 sm:flex-row">
                  <label className="sr-only" htmlFor="cta-email">
                    Email
                  </label>
                  <input
                    id="cta-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={cta.placeholder}
                    className="depth relative h-13 min-w-0 rounded-control-lg bg-bg/60 px-5 text-[15px] text-fg placeholder:text-faint backdrop-blur focus:outline-none focus:[--depth-edge:rgb(255_122_69/0.7)] sm:flex-1"
                  />
                  <input
                    type="text"
                    name="acrel_ref"
                    value={trap}
                    onChange={(e) => setTrap(e.target.value)}
                    tabIndex={-1}
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    data-1p-ignore
                    data-lpignore="true"
                    data-form-type="other"
                    aria-hidden="true"
                    className="absolute -left-[9999px] top-0 size-0 opacity-0"
                  />
                  <Button size="lg" type="submit" disabled={state === 'sending'}>
                    {cta.button}
                    <ArrowRight />
                  </Button>
                </form>
              )}
              <p className="mt-3 text-[13px] text-muted">
                <InlineText parts={cta.note} />
              </p>
              {state === 'error' && <p className="mt-3 text-[13px] text-accent-3">{message}</p>}
            </div>
          </div>
        </Reveal>
      </Container>
    </section>
  )
}
