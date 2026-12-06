// One ceiling on invite emails per UTC day. The per-IP limit stops a single
// script; this stops a distributed one, because every send — a signup or an
// owner backfill — has to take a slot from the same counter in D1 first. The cap
// is the free Resend plan's daily allowance, so a runaway form cannot spend the
// owner's quota before they get to it.
//
// A slot is reserved with one atomic statement: the UPSERT only applies while
// the new total stays inside the cap, so two isolates racing cannot overshoot.

export const INVITE_DAILY_CAP = 100

export function dayKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10)
}

// Seconds until the counter resets, for a Retry-After header.
export function secondsUntilReset(now = Date.now()) {
  const midnight = Date.parse(`${dayKey(now)}T00:00:00.000Z`)
  return Math.max(60, Math.ceil((midnight + 24 * 60 * 60 * 1000 - now) / 1000))
}

export async function remainingInvites(db: D1Database) {
  const { results } = await db
    .prepare('SELECT sent FROM mail_quota WHERE day = ?')
    .bind(dayKey())
    .all<{ sent: number }>()
  return Math.max(0, INVITE_DAILY_CAP - (results[0]?.sent ?? 0))
}

// Returns how many slots were taken: 0 when the day is full, or when another
// isolate took the last ones between the read and the write.
export async function reserveInvites(db: D1Database, count: number) {
  if (count <= 0) return 0
  const wanted = Math.min(count, await remainingInvites(db))
  if (wanted <= 0) return 0

  const result = await db
    .prepare(
      `INSERT INTO mail_quota (day, sent) VALUES (?, ?)
       ON CONFLICT(day) DO UPDATE SET sent = sent + excluded.sent
         WHERE sent + excluded.sent <= ?`,
    )
    .bind(dayKey(), wanted, INVITE_DAILY_CAP)
    .run()

  return (result.meta?.changes ?? 0) > 0 ? wanted : 0
}

// A failed send gives its slot back, so the cap counts deliveries rather than
// attempts and a provider outage does not cost the day's budget.
export async function releaseInvites(db: D1Database, count: number) {
  if (count <= 0) return
  await db
    .prepare('UPDATE mail_quota SET sent = sent - ? WHERE day = ? AND sent >= ?')
    .bind(count, dayKey(), count)
    .run()
}
