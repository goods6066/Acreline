// Cheap guards on the public signup form. A script posting many addresses would
// otherwise mail strangers from our domain and eat the Resend quota.
//
// The limit is a fixed hourly window per connection. It is not a security
// boundary — an attacker with many IPs still gets through — it just makes a
// single script uneconomic. The counter lives in D1 so it survives isolates.

export const SIGNUP_LIMIT = 5
export const SIGNUP_WINDOW_MS = 60 * 60 * 1000

// Cloudflare sets CF-Connecting-IP on every request. The forwarded header is a
// development fallback; 'unknown' shares one bucket, which is fine for local
// work and never happens behind Cloudflare.
export function clientIp(headers: Headers) {
  const direct = headers.get('cf-connecting-ip')?.trim()
  if (direct) return direct
  const forwarded = headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  return forwarded || 'unknown'
}

export function windowStart(now = Date.now()) {
  return new Date(Math.floor(now / SIGNUP_WINDOW_MS) * SIGNUP_WINDOW_MS).toISOString()
}

export async function takeSignupSlot(db: D1Database, ip: string) {
  const window = windowStart()
  // Two statements rather than one UPSERT ... RETURNING: the read is what the
  // limit decision needs, and a lost race only ever admits a stray extra.
  const { results } = await db
    .prepare('SELECT window_start, count FROM signup_attempts WHERE ip = ?')
    .bind(ip)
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
    .bind(ip, window, used + 1)
    .run()

  return { allowed: true, remaining: SIGNUP_LIMIT - used - 1 }
}
