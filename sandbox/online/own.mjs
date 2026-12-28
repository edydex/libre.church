// A starting point comes with the image, sealed with the image's secret. Before a practice church uses
// it, it is sealed with that church's own secret, so nothing signed in one church is good in another.
import { createCipheriv, createDecipheriv, hkdfSync, pbkdf2, randomBytes } from 'node:crypto'
import { promisify } from 'node:util'
import { passwordFor } from '../lib/gateway.mjs'
import { PEOPLE } from '../lib/places.mjs'

/** The settings that server/src/lib/secretBox.ts seals, and what each is sealed for. */
const SEALED = { stripe_api_key: 'stripe-restricted-key', stripe_webhook_secret: 'stripe-webhook-secret' }
const keyFor = (secret, purpose) => Buffer.from(hkdfSync('sha256', secret, 'heritage-integration-secrets-v1', purpose, 32))
export function reseal(sealed, purpose, from, to) {
  const [version, iv, tag, body] = sealed.split('.')
  if (version !== 'v1') throw new Error('The church server seals its settings another way now: see server/src/lib/secretBox.ts.')
  const opening = createDecipheriv('aes-256-gcm', keyFor(from, purpose), Buffer.from(iv, 'base64url'))
  opening.setAAD(Buffer.from(purpose)); opening.setAuthTag(Buffer.from(tag, 'base64url'))
  const value = Buffer.concat([opening.update(Buffer.from(body, 'base64url')), opening.final()])
  const start = randomBytes(12), closing = createCipheriv('aes-256-gcm', keyFor(to, purpose), start)
  closing.setAAD(Buffer.from(purpose))
  const closed = Buffer.concat([closing.update(value), closing.final()])
  return ['v1', start.toString('base64url'), closing.getAuthTag().toString('base64url'), closed.toString('base64url')].join('.')
}

export async function makeOwn(client, { from, to }) {
  for (const { email } of Object.values(PEOPLE)) {
    if (!email) continue
    const salt = randomBytes(32).toString('hex'), made = await promisify(pbkdf2)(passwordFor(to, email), salt, 25_000, 512, 'sha256')
    await client.query('UPDATE users SET salt = $1, hash = $2 WHERE email = $3', [salt, made.toString('hex'), email])
  }
  for (const [column, purpose] of Object.entries(SEALED)) {
    for (const row of (await client.query(`SELECT id, ${column} AS sealed FROM communities WHERE ${column} IS NOT NULL AND ${column} <> ''`)).rows) {
      await client.query(`UPDATE communities SET ${column} = $1 WHERE id = $2`, [reseal(row.sealed, purpose, from, to), row.id])
    }
  }
}
