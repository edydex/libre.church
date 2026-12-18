import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'

// Integration secrets (such as a church's Zeffy API key) are stored encrypted with a
// key derived from PAYLOAD_SECRET, so a database copy or backup alone does not reveal
// them. Each purpose gets its own key, and the purpose is bound into the ciphertext.

const VERSION = 'v1'

function key(purpose: string) {
  const secret = process.env.PAYLOAD_SECRET || ''
  if (secret.length < 32) throw new Error('PAYLOAD_SECRET must be at least 32 characters to store integration secrets.')
  return Buffer.from(hkdfSync('sha256', secret, 'heritage-integration-secrets-v1', purpose, 32))
}

export function sealSecret(value: string, purpose: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(purpose), iv)
  cipher.setAAD(Buffer.from(purpose))
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return [VERSION, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), body.toString('base64url')].join('.')
}

/** The stored value, or null when it is missing, damaged, or was sealed under a different PAYLOAD_SECRET. */
export function openSecret(sealed: unknown, purpose: string): string | null {
  if (typeof sealed !== 'string' || !sealed) return null
  const [version, iv, tag, body] = sealed.split('.')
  if (version !== VERSION || !iv || !tag || !body) return null
  try {
    const decipher = createDecipheriv('aes-256-gcm', key(purpose), Buffer.from(iv, 'base64url'))
    decipher.setAAD(Buffer.from(purpose))
    decipher.setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8')
  } catch { return null }
}

/** Enough of a secret to recognise it ("…f3a9"), never enough to use it. */
export function secretHint(value: string | null) {
  return value && value.length >= 12 ? `…${value.slice(-4)}` : null
}
