// The one email the signup form promises. It goes out through Resend's HTTP
// API so the Worker needs no SDK, no SMTP and no Node runtime; the message
// itself lives here with the mail code because it is server-side copy.
//
// Sending is deliberately optional: with no API key or no sender configured the
// signup still saves the address, and a Resend outage never turns a saved
// signup into an error.

const RESEND_ENDPOINT = 'https://api.resend.com/emails'

export type MailEnv = {
  RESEND_API_KEY?: string
  MAIL_FROM?: string
  MAIL_REPLY_TO?: string
}

export type SendResult = { sent: boolean; id?: string; reason?: string }

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case '&':
        return '&amp;'
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case '"':
        return '&quot;'
      default:
        return '&#39;'
    }
  })
}

export function inviteEmail(email: string, origin: string) {
  const safeEmail = escapeHtml(email)
  const safeOrigin = escapeHtml(origin)
  const unsubscribe = `${safeOrigin}/unsubscribe`
  const subject = 'You are on the Acreline list'

  const text = `Thanks for asking for an Acreline invite.

You are on the list as ${email}. Your invite follows as soon as your market opens — one email, nothing before it.

Starter is free forever, and Pro is $39.99 a month when your invite lands: all 44 agents, every deal type and autopilot seller outreach.

${origin}

You are getting this because you asked for an invite at ${origin}. We store only this email address, and you can delete it at any time: ${origin}/unsubscribe
`

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="dark light" />
<title>${subject}</title>
</head>
<body style="margin:0;padding:24px;background:#0b0908;color:#f5f2ef;font:15px/1.6 ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif;">
  <div style="max-width:520px;margin:0 auto;padding:32px;border-radius:24px;background:#151210;box-shadow:inset 0 0 0 1px rgba(255,255,255,0.06);">
    <p style="margin:0 0 10px;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:#ff7a45;">Acreline AI</p>
    <h1 style="margin:0 0 16px;font-size:26px;line-height:1.2;letter-spacing:-0.02em;">You are on the list.</h1>
    <p style="margin:0 0 16px;color:#a9a29b;">Thanks for asking for an invite. <span style="color:#f5f2ef;">${safeEmail}</span> is on the list, and your invite follows as soon as your market opens — one email, nothing before it.</p>
    <p style="margin:0 0 24px;color:#a9a29b;">Starter is free forever, and Pro is $39.99 a month when your invite lands: all 44 agents, every deal type and autopilot seller outreach.</p>
    <p style="margin:0 0 24px;"><a href="${safeOrigin}" style="display:inline-block;padding:12px 20px;border-radius:14px;background:#ff7a45;color:#170c06;font-weight:600;text-decoration:none;">See what Pro includes</a></p>
    <p style="margin:0;font-size:13px;color:#7d766f;">You are getting this because you asked for an invite at ${safeOrigin}. We store only this email address, and you can <a href="${unsubscribe}" style="color:#a9a29b;">delete it at any time</a>.</p>
  </div>
</body>
</html>`

  return { subject, text, html }
}

// Both senders post to Resend's HTTP API through this one call, so the request
// shape, the reply check and the log line live in a single place.
async function sendMail(
  env: MailEnv,
  message: { to: string; subject: string; text: string; html: string },
): Promise<SendResult> {
  const apiKey = env.RESEND_API_KEY
  const from = env.MAIL_FROM
  if (!apiKey || !from) return { sent: false, reason: 'not-configured' }

  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        html: message.html,
        ...(env.MAIL_REPLY_TO ? { reply_to: env.MAIL_REPLY_TO } : {}),
      }),
    })

    if (!response.ok) {
      // Read a slice of the provider's reply for the log, and nothing else: the
      // reason is never sent to the visitor.
      const detail = (await response.text().catch(() => '')).slice(0, 200)
      return { sent: false, reason: `resend ${response.status}: ${detail}` }
    }

    const body = (await response.json().catch(() => ({}))) as { id?: string }
    return { sent: true, id: body.id }
  } catch (error) {
    return { sent: false, reason: error instanceof Error ? error.message : 'send failed' }
  }
}

export async function sendInviteEmail(env: MailEnv, email: string, origin: string): Promise<SendResult> {
  const { subject, text, html } = inviteEmail(email, origin)
  return sendMail(env, { to: email, subject, text, html })
}

// The password reset email. It carries no password and no account detail: one
// link, one hour, one use, and a line telling the reader to ignore it if they
// did not ask for it.
export function resetEmail(email: string, origin: string, token: string) {
  const safeEmail = escapeHtml(email)
  const link = `${origin}/reset?token=${encodeURIComponent(token)}`
  const safeLink = escapeHtml(link)
  const subject = 'Reset your Acreline password'

  const text = `Someone asked to reset the password for the Acreline account for ${email}.

If it was you, open this link and choose a new password. It works once and stops working after one hour:

${link}

If it was not you, ignore this email. Nothing has changed and your password still works.

You can ask for a new link at ${origin}/forgot
`

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="dark light" />
<title>${subject}</title>
</head>
<body style="margin:0;padding:24px;background:#0b0908;color:#f5f2ef;font:15px/1.6 ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif;">
  <div style="max-width:520px;margin:0 auto;padding:32px;border-radius:24px;background:#151210;box-shadow:inset 0 0 0 1px rgba(255,255,255,0.06);">
    <p style="margin:0 0 10px;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:#ff7a45;">Acreline AI</p>
    <h1 style="margin:0 0 16px;font-size:26px;line-height:1.2;letter-spacing:-0.02em;">Reset your password.</h1>
    <p style="margin:0 0 16px;color:#a9a29b;">Someone asked to reset the password for <span style="color:#f5f2ef;">${safeEmail}</span>. If it was you, choose a new one here.</p>
    <p style="margin:0 0 24px;"><a href="${safeLink}" style="display:inline-block;padding:12px 20px;border-radius:14px;background:#ff7a45;color:#170c06;font-weight:600;text-decoration:none;">Choose a new password</a></p>
    <p style="margin:0 0 16px;color:#a9a29b;">The link works once and stops working after one hour. If it was not you, ignore this email: nothing has changed and your password still works.</p>
    <p style="margin:0;font-size:13px;color:#7d766f;">You can ask for a new link at <a href="${escapeHtml(`${origin}/forgot`)}" style="color:#a9a29b;">${escapeHtml(`${origin}/forgot`)}</a>.</p>
  </div>
</body>
</html>`

  return { subject, text, html }
}

export async function sendResetEmail(env: MailEnv, email: string, origin: string, token: string): Promise<SendResult> {
  const { subject, text, html } = resetEmail(email, origin, token)
  return sendMail(env, { to: email, subject, text, html })
}
