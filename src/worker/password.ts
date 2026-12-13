// Passwords, as a slow hash with a per-user random salt. PBKDF2-HMAC-SHA256
// through Web Crypto is the only slow hash the Workers runtime offers without a
// dependency, so it is what this site uses.
//
// 100,000 iterations is Cloudflare's ceiling: production Workers reject PBKDF2
// above that with a NotSupportedError, while local workerd does not enforce the
// cap. A larger count passes every local run and then fails on the first real
// signup. Do not raise it. The count is stored with each hash (and read back on
// sign-in) so a future platform change could be rolled out per account.

export const ITERATIONS = 100_000
const SALT_BYTES = 16
const KEY_BITS = 256

function toHex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

// 16 random bytes, kept as hex. The salt is public; it only has to be unique.
export function randomSalt() {
  return toHex(crypto.getRandomValues(new Uint8Array(SALT_BYTES)))
}

async function derive(password: string, salt: string, iterations: number) {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations },
    key,
    KEY_BITS,
  )
  return toHex(new Uint8Array(bits))
}

export type PasswordRecord = { hash: string; salt: string; iterations: number }

export async function hashPassword(password: string, iterations = ITERATIONS): Promise<PasswordRecord> {
  const salt = randomSalt()
  return { hash: await derive(password, salt, iterations), salt, iterations }
}

// Compare every character without stopping at the first difference, so the time
// a check takes does not say how much of the guess was right.
function equal(a: string, b: string) {
  if (a.length !== b.length) return false
  let difference = 0
  for (let i = 0; i < a.length; i += 1) difference |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return difference === 0
}

export async function verifyPassword(password: string, record: PasswordRecord): Promise<boolean> {
  const candidate = await derive(password, record.salt, record.iterations)
  return equal(candidate, record.hash)
}
