// The two account pages the Worker serves itself, in the same plain style as
// /unsubscribe: the site has no router, so these do not need the app shell.
//
// Neither page says whether an address has an account. The forgot page gives
// the same answer for every address; the reset page only reports that a link is
// invalid, never why.

const styles = `
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: #0b0908; color: #f5f2ef; font: 15px/1.55 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { width: 100%; max-width: 440px; border-radius: 24px; padding: 32px; background: #151210; box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.06); }
  h1 { margin: 0 0 8px; font-size: 24px; letter-spacing: -0.02em; }
  p { margin: 0 0 20px; color: #a9a29b; }
  form { display: flex; flex-direction: column; gap: 10px; }
  label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  input { width: 100%; height: 48px; padding: 0 16px; border: 0; border-radius: 14px; background: #0b0908; color: inherit; font: inherit; box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.12); }
  input:focus { outline: none; box-shadow: inset 0 0 0 1px rgb(255 122 69 / 0.7); }
  button { height: 48px; padding: 0 20px; border: 0; border-radius: 14px; background: #ff7a45; color: #170c06; font: inherit; font-weight: 600; cursor: pointer; }
  button:disabled { opacity: 0.6; cursor: default; }
  #status { margin: 16px 0 0; font-size: 14px; }
  #status.ok { color: #ffb547; }
  footer { margin: 24px 0 0; font-size: 13px; }
  a { color: #a9a29b; }
`

function document(title: string, body: string) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="dark" />
<meta name="robots" content="noindex" />
<title>${title} — Acreline AI</title>
<style>${styles}</style>
</head>
<body>
<main>
${body}
  <footer><a href="/">Back to Acreline AI</a></footer>
</main>
</body>
</html>`
}

// The form posts through fetch so the answer can replace the form in place. It
// keeps the same sentence for a known and an unknown address.
export const forgotPage = document(
  'Forgot password',
  `  <h1>Forgot password</h1>
  <p>Enter the address you signed up with. If it has an account, we will email a link that resets the password. The link works once, for one hour.</p>
  <form id="forgot-form">
    <label for="email">Email</label>
    <input id="email" name="email" type="email" required autocomplete="email" placeholder="you@example.com" />
    <button type="submit">Send reset link</button>
  </form>
  <p id="status" role="status" aria-live="polite"></p>
<script>
  const form = document.getElementById('forgot-form')
  const status = document.getElementById('status')
  const answer = 'If that address has an account, a reset link is on its way. Check your inbox and your spam folder.'
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const button = form.querySelector('button')
    button.disabled = true
    status.className = ''
    status.textContent = 'Sending…'
    try {
      const response = await fetch('/api/auth/forgot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: document.getElementById('email').value }),
      })
      const body = await response.json().catch(() => ({}))
      if (response.status === 429) throw new Error(body.error || 'Too many requests. Try again later.')
      if (response.status === 400) throw new Error(body.error || 'Enter a valid email address.')
      if (!response.ok) throw new Error('Something went wrong. Try again.')
      form.hidden = true
      status.className = 'ok'
      status.textContent = answer
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Something went wrong.'
      button.disabled = false
    }
  })
</script>`,
)

// The page the reset email links to. A missing or mangled token is reported as a
// bad link, never as "that account does not exist". The token is also checked
// against the exact shape this Worker issues before it is echoed into the page,
// so a crafted query string cannot inject anything.
export function resetPage(rawToken: string) {
  const token = /^[A-Za-z0-9_-]{1,200}$/.test(rawToken) ? rawToken : ''
  if (!token) {
    return document(
      'Reset password',
      `  <h1>Reset password</h1>
  <p>This link is incomplete, so it cannot be used. Request a new one and open it from the email.</p>
  <p><a href="/forgot">Request a new link</a></p>`,
    )
  }

  return document(
    'Reset password',
    `  <h1>Reset password</h1>
  <p>Choose a new password for your Acreline account. Use at least 10 characters. The link stops working after one hour, or once the password is changed.</p>
  <form id="reset-form">
    <label for="password">New password</label>
    <input id="password" name="password" type="password" required minlength="10" autocomplete="new-password" placeholder="At least 10 characters" />
    <button type="submit">Set new password</button>
  </form>
  <p id="status" role="status" aria-live="polite"></p>
<script>
  const form = document.getElementById('reset-form')
  const status = document.getElementById('status')
  const token = ${JSON.stringify(token)}
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const button = form.querySelector('button')
    button.disabled = true
    status.className = ''
    status.textContent = 'Saving…'
    try {
      const response = await fetch('/api/auth/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password: document.getElementById('password').value }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || 'Something went wrong.')
      form.hidden = true
      status.className = 'ok'
      status.innerHTML = 'Your password is changed. <a href="/signin">Sign in</a> with the new one.'
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Something went wrong.'
      button.disabled = false
    }
  })
</script>`,
  )
}
