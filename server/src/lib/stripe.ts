// Stripe, talked to directly from the church server with the church's own restricted key.
// Payments happen on Stripe's hosted Checkout page, so card and bank details never reach this
// server. The key and the webhook signing secret are stored sealed (see secretBox), per purpose.
import { verifyZeffySignature } from './zeffy'

export const STRIPE_API_KEY_PURPOSE = 'stripe-restricted-key'
export const STRIPE_WEBHOOK_SECRET_PURPOSE = 'stripe-webhook-secret'
export const STRIPE_WEBHOOK_PATH = '/api/community/stripe/webhook'
/** The Stripe events this server listens for: paid sign-ups and gifts, bank payments clearing or failing, refunds. */
export const STRIPE_EVENTS = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'charge.refunded',
  'invoice.paid',
  'invoice.payment_failed',
  'customer.subscription.deleted',
] as const

export class StripeApiError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) { super(message) }
}

/** Restricted keys (rk_) only: Stripe recommends them, and they can do only what the church allows. */
export function stripeKeyProblem(key: string) {
  if (/^sk_(test|live)_/.test(key)) return 'That is a full secret key. Create one with custom permissions instead (it starts with rk_), so this server can only do what it needs.'
  if (/^pk_(test|live)_/.test(key)) return 'That is the publishable key. Paste a restricted key instead (it starts with rk_).'
  if (!/^rk_(test|live)_[A-Za-z0-9]{10,250}$/.test(key)) return 'That does not look like a Stripe restricted key (it starts with rk_test_ or rk_live_).'
  return null
}

export const stripeMode = (key: string): 'test' | 'live' => (key.startsWith('rk_live_') ? 'live' : 'test')

/** Stripe's form encoding: nested objects and lists become name[key][0]=value. */
export function stripeForm(params: Record<string, unknown>) {
  const pairs: Array<[string, string]> = []
  const add = (name: string, value: unknown) => {
    if (value === undefined || value === null) return
    if (Array.isArray(value)) value.forEach((item, index) => add(`${name}[${index}]`, item))
    else if (typeof value === 'object') for (const [key, inner] of Object.entries(value as Record<string, unknown>)) add(`${name}[${key}]`, inner)
    else pairs.push([name, String(value)])
  }
  for (const [key, value] of Object.entries(params)) add(key, value)
  return new URLSearchParams(pairs).toString()
}

export async function stripeApi<T = Record<string, any>>(key: string, method: 'GET' | 'POST' | 'DELETE', path: string,
  params?: Record<string, unknown>, { fetch: fetchImpl = fetch, idempotencyKey }: { fetch?: typeof fetch; idempotencyKey?: string } = {}): Promise<T> {
  const query = method === 'GET' && params ? `?${stripeForm(params)}` : ''
  let response: Response
  try {
    response = await fetchImpl(`https://api.stripe.com/v1${path}${query}`, {
      method,
      headers: {
        Authorization: `Bearer ${key}`,
        ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: method === 'POST' && params ? stripeForm(params) : undefined,
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    throw new StripeApiError(503, 'Stripe did not answer. Try again in a few minutes.')
  }
  const body = await response.json().catch(() => ({})) as { error?: { message?: string; code?: string } } & T
  if (!response.ok) {
    const message = String(body.error?.message || 'Stripe refused the request.')
    throw new StripeApiError(response.status, message, body.error?.code)
  }
  return body
}

/** Stripe signs webhooks the same way Zeffy does: Stripe-Signature t=…,v1=… over "t.body", within five minutes. */
export function verifyStripeSignature(rawBody: string, header: string | null | undefined, secret: string, nowSeconds = Date.now() / 1000) {
  return verifyZeffySignature(rawBody, header, secret, nowSeconds)
}

/** "$12.34" style amounts for people; Stripe works in cents. */
export const centsText = (cents: number, currency = 'USD') =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(cents / 100)
