import { sha256Hex } from './auth'

// Cheap guards on the public forms. A script posting many addresses would
// otherwise mail strangers from our domain and eat the Resend quota. The same
// shape limits sign-up, sign-in and password reset.
//
// The limit is a fixed hourly window per connection. The connection is held as
// a one-way digest of its address, never the address itself, so the privacy
// page can promise the counter is not an IP. The digest is stable, which is all
// the counter needs. This is not a security boundary — an attacker with many
// IPs still gets through — it just makes a single script uneconomic. The
// counter lives in D1 so it survives isolates.
export const SIGNUP_LIMIT = 5
export const SIGNUP_WINDOW_MS = 60 * 60 * 1000

// Cloudflare sets CF-Connecting-IP on every request. The forwarded header is a
// development fallback; 'unknown' shares one bucket, which is fine for local
// work and never happens behind Cloudflare.
function clientIp(headers: Headers) {
  const direct = headers.get('cf-connecting-ip')?.trim()
  if (direct) return direct
  const forwarded = headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  return forwarded || 'unknown'
}

// Hex SHA-256 of the connection's address. The address is hashed here, in
// memory: only the digest reaches the database, and one digest can only be
// counted, never read back as an address.
export async function connectionKey(headers: Headers) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(clientIp(headers)))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function windowStart(now = Date.now()) {
  return new Date(Math.floor(now / SIGNUP_WINDOW_MS) * SIGNUP_WINDOW_MS).toISOString()
}

// `ip` is the column's old name; it holds the digest from connectionKey.
export async function takeSignupSlot(db: D1Database, key: string) {
  const window = windowStart()
  // Two statements rather than one UPSERT ... RETURNING: the read is what the
  // limit decision needs, and a lost race only ever admits a stray extra.
  const { results } = await db
    .prepare('SELECT window_start, count FROM signup_attempts WHERE ip = ?')
    .bind(key)
    .all<{ window_start: string; count: number }>()

  const current = results[0]
  const used = current && current.window_start === window ? current.count : 0
  if (used >= SIGNUP_LIMIT) {
    return { allowed: false, remaining: 0 }
  }

  await db
    .prepare(
      `INSERT INTO signup_attempts (ip, window_start, count) VALUES (?, ?, ?)
       ON CONFLICT(ip) DO UPDATE SET window_start = excluded.window_start, count = excluded.count`,
    )
    .bind(key, window, used + 1)
    .run()

  return { allowed: true, remaining: SIGNUP_LIMIT - used - 1 }
}

// One hourly allowance per purpose and connection. Each purpose has its own
// bucket, so a script that burns its sign-in attempts does not also lock the
// password reset a locked-out person may need, and vice versa.
export const AUTH_LIMITS = { signup: 5, signin: 10, forgot: 3, reset: 10 } as const

export type AuthBucket = keyof typeof AUTH_LIMITS

export async function takeAuthSlot(db: D1Database, connection: string, bucket: AuthBucket) {
  // The purpose goes into the digest too, which is what separates the buckets.
  const key = await sha256Hex(`${bucket}:${connection}`)
  const window = windowStart()
  const limit = AUTH_LIMITS[bucket]

  const { results } = await db
    .prepare('SELECT window_start, count FROM auth_attempts WHERE key = ?')
    .bind(key)
    .all<{ window_start: string; count: number }>()

  const current = results[0]
  const used = current && current.window_start === window ? current.count : 0
  if (used >= limit) {
    return { allowed: false, remaining: 0 }
  }

  await db
    .prepare(
      `INSERT INTO auth_attempts (key, window_start, count) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = excluded.count`,
    )
    .bind(key, window, used + 1)
    .run()

  return { allowed: true, remaining: limit - used - 1 }
}
