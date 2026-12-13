// Sessions, tokens and the cookie that carries them. The browser holds the only
// copy of the token; the database holds a SHA-256 digest of it, so a copy of the
// database cannot be replayed as a signed-in user. A reset token works the same
// way, with one use and an hour to use it.

export const SESSION_COOKIE = 'acreline_session'
export const SESSION_MS = 30 * 24 * 60 * 60 * 1000
export const RESET_MS = 60 * 60 * 1000

const TOKEN_BYTES = 32

export type SessionUser = { id: number; email: string }

export async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

// 256 bits from the platform's random source, URL-safe so it fits in a cookie
// and a query string without escaping.
export function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(TOKEN_BYTES))
  const base64 = btoa(String.fromCharCode(...bytes))
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

// The cookie is httpOnly (unreadable from page scripts), Secure (never sent over
// plain http) and SameSite=Lax. Lax, plus JSON-only POST bodies, means another
// site cannot make a signed-in browser save or delete anything.
function cookieToken(headers: Headers) {
  const header = headers.get('cookie') ?? ''
  for (const part of header.split(';')) {
    const trimmed = part.trim()
    if (trimmed.startsWith(`${SESSION_COOKIE}=`)) {
      const value = trimmed.slice(SESSION_COOKIE.length + 1)
      return value ? decodeURIComponent(value) : ''
    }
  }
  return ''
}

export async function createSession(db: D1Database, userId: number, now = Date.now()) {
  const token = randomToken()
  const createdAt = new Date(now).toISOString()
  const expiresAt = new Date(now + SESSION_MS).toISOString()
  await db
    .prepare('INSERT INTO sessions (user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(userId, await sha256Hex(token), createdAt, expiresAt)
    .run()
  return { token, expiresAt }
}

// The signed-in person for this request, or null. An expired row is deleted on
// sight so the table does not fill with dead sessions.
export async function sessionUser(db: D1Database, headers: Headers, now = Date.now()): Promise<SessionUser | null> {
  const token = cookieToken(headers)
  if (!token) return null
  const tokenHash = await sha256Hex(token)
  const { results } = await db
    .prepare(
      `SELECT s.user_id AS id, u.email AS email, s.expires_at AS expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
    )
    .bind(tokenHash)
    .all<{ id: number; email: string; expires_at: string }>()
  const row = results[0]
  if (!row) return null
  if (Date.parse(row.expires_at) <= now) {
    await db
      .prepare('DELETE FROM sessions WHERE token_hash = ?')
      .bind(tokenHash)
      .run()
      .catch(() => {})
    return null
  }
  return { id: row.id, email: row.email }
}

export async function endSession(db: D1Database, headers: Headers) {
  const token = cookieToken(headers)
  if (!token) return
  await db
    .prepare('DELETE FROM sessions WHERE token_hash = ?')
    .bind(await sha256Hex(token))
    .run()
}

export async function endAllSessions(db: D1Database, userId: number) {
  await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run()
}
