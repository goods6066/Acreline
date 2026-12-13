import { ArrowRight } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'

import { Button } from '../components/Button'
import { Container } from '../components/Container'
import { SectionHeading } from '../components/SectionHeading'
import { auth } from '../content'
import { ApiError, signIn, signUp } from '../lib/api'
import { Footer } from './Footer'
import { Nav } from './Nav'

type Mode = 'signin' | 'signup'

function Field({
  id,
  label,
  type,
  value,
  onChange,
  autoComplete,
  minLength,
  hint,
  placeholder,
}: {
  id: string
  label: string
  type: string
  value: string
  onChange: (value: string) => void
  autoComplete: string
  minLength?: number
  hint?: string
  placeholder?: string
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-[13px] text-muted">
          {label}
        </label>
        {hint && <span className="text-[11px] text-faint">{hint}</span>}
      </div>
      <div className="depth relative mt-1.5 flex h-11 items-center rounded-control bg-bg/50 px-3 focus-within:[--depth-edge:rgb(255_122_69/0.7)]">
        <input
          id={id}
          name={id}
          type={type}
          required
          minLength={minLength}
          autoComplete={autoComplete}
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="h-full w-full min-w-0 bg-transparent text-[15px] outline-none placeholder:text-faint"
        />
      </div>
    </div>
  )
}

export function AuthPage({ mode }: { mode: Mode }) {
  const copy = mode === 'signin' ? auth.signIn : auth.signUp
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [state, setState] = useState<'idle' | 'sending' | 'error'>('idle')
  const [message, setMessage] = useState('')

  useEffect(() => {
    document.title = copy.title
  }, [copy.title])

  async function submit(event: FormEvent) {
    event.preventDefault()
    setState('sending')
    setMessage('')
    try {
      if (mode === 'signin') await signIn(email, password)
      else await signUp(email, password)
      // A full navigation, so the next page reads the new session cookie.
      window.location.assign('/account')
    } catch (problem) {
      setState('error')
      setMessage(problem instanceof ApiError ? problem.message : auth.formFailed)
    }
  }

  return (
    <>
      <Nav />
      <main className="relative overflow-hidden pb-24 pt-32 sm:pt-36">
        <div aria-hidden className="grid-lines absolute inset-x-0 top-0 h-[420px]" />
        <Container className="relative">
          <SectionHeading eyebrow={copy.eyebrow} title={copy.title} description={copy.description} />

          <form
            onSubmit={submit}
            className="depth relative mx-auto mt-10 flex max-w-md flex-col gap-4 rounded-card bg-surface p-6 shadow-glow sm:p-7"
          >
            <Field
              id="email"
              label={auth.fields.email}
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={setEmail}
            />
            <Field
              id="password"
              label={auth.fields.password}
              type="password"
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              minLength={mode === 'signup' ? 10 : undefined}
              hint={mode === 'signup' ? auth.fields.passwordHint : undefined}
              value={password}
              onChange={setPassword}
            />

            <Button type="submit" size="lg" disabled={state === 'sending'} className="mt-1 w-full">
              {copy.submit}
              <ArrowRight />
            </Button>

            {state === 'error' && (
              <p role="alert" className="text-[13px] text-accent-3">
                {message}
              </p>
            )}

            <div className="mt-1 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4 text-[13px] text-muted">
              <p>
                {copy.switchText}{' '}
                <a href={copy.switchHref} className="text-fg underline underline-offset-2 hover:text-accent">
                  {copy.switchLabel}
                </a>
              </p>
              {mode === 'signin' && (
                <a href={auth.signIn.forgot.href} className="text-muted underline underline-offset-2 hover:text-fg">
                  {auth.signIn.forgot.label}
                </a>
              )}
            </div>
          </form>
        </Container>
      </main>
      <Footer />
    </>
  )
}
