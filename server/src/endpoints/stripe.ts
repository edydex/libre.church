// Stripe for the church: connecting the church's restricted key and the webhook's signing secret,
// paying for an event sign-up on Stripe Checkout, giving (one-time or monthly), and the webhook that
// marks sign-ups paid and records gifts. Card and bank details stay on Stripe's pages.
import { createHash } from 'node:crypto'
import { headersWithCors, type Endpoint, type PayloadRequest } from 'payload'
import { sql } from '@payloadcms/db-postgres'
import { consumePersistentRateLimit } from '@/lib/authRateLimit'
import { communityRequestAccess } from '@/lib/communityMemberRequest'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { publicUrl } from '@/lib/publicConfig'
import { openSecret, sealSecret, secretHint } from '@/lib/secretBox'
import {
  STRIPE_API_KEY_PURPOSE, STRIPE_EVENTS, STRIPE_WEBHOOK_PATH, STRIPE_WEBHOOK_SECRET_PURPOSE, StripeApiError, stripeApi, stripeKeyProblem,
  stripeMode, verifyStripeSignature, centsText,
} from '@/lib/stripe'
import { personPrices } from '@/lib/eventRegistration'
import { transactionDatabase } from '@/lib/syncDatabase'

type Options = { fetch?: typeof fetch; now?: () => number }
type Doc = Record<string, any>
const MAX_WEBHOOK_BODY = 1024 * 1024
const HOUR = 60 * 60 * 1000
const FUND_LIMIT = 10
const FUND_NAME = 60
/** Gifts from $1 to $50,000. */
const GIFT_MIN_CENTS = 100
const GIFT_MAX_CENTS = 5_000_000

class StripeEndpointError extends Error { constructor(readonly status: number, message: string) { super(message) } }

function json(req: PayloadRequest, body: unknown, status = 200) {
  const headers = headersWithCors({ req, headers: new Headers({ 'Cache-Control': 'private, no-store', Vary: 'Authorization, Cookie',
    'X-Content-Type-Options': 'nosniff' }) })
  return Response.json(body, { status, headers })
}

function failure(req: PayloadRequest, error: unknown, what: string) {
  if (error instanceof StripeEndpointError) return json(req, { error: error.message }, error.status)
  // A key or request Stripe refuses is the church's to fix (400); Stripe being down is temporary (503).
  if (error instanceof StripeApiError) return json(req, { error: error.message }, error.status >= 500 || error.status === 503 ? 503 : 400)
  req.payload.logger.error({ err: error }, what)
  return json(req, { error: 'Something went wrong. Please try again.' }, 500)
}

async function church(req: PayloadRequest) {
  const id = await getConfiguredCommunityId(req.payload)
  if (!id) throw new StripeEndpointError(503, 'Church settings are unavailable.')
  const doc = await req.payload.findByID({ collection: 'communities', id, depth: 0, overrideAccess: true, showHiddenFields: true, req }) as Doc
  return { id: Number(id), doc }
}

/** Only the church's owners and administrators (and the server administrator) connect Stripe or change giving. */
async function administrator(req: PayloadRequest, communityId: number) {
  const access = await communityRequestAccess(req.payload, req.headers, communityId)
  if (!access.user) return json(req, { error: 'Sign in as a church administrator.' }, 401)
  return access.administrator ? null : json(req, { error: 'Only the church owner or an administrator can connect Stripe.' }, 403)
}

async function limited(req: PayloadRequest, key: string, maximum: number, windowMs: number) {
  const result = await consumePersistentRateLimit({ payload: req.payload, key: `stripe:${key}`, maximum, windowMs })
  return result.allowed ? null : json(req, { error: 'Too many tries. Please wait a little and try again.' }, 429)
}

function clientAddress(req: PayloadRequest) {
  return (req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for')?.split(',')[0] || 'unknown').trim()
}

async function readJson(req: PayloadRequest, limit = 16 * 1024) {
  const raw = await req.text?.()
  if (!raw || raw.length > limit) throw new StripeEndpointError(400, 'The request is empty or too large.')
  try { return JSON.parse(raw) as Record<string, unknown> } catch { throw new StripeEndpointError(400, 'The request could not be read.') }
}

/** The church's funds for giving: short names, at most ten. */
export function normalizeFunds(value: unknown) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new StripeEndpointError(400, 'Funds must be a list.')
  const funds = [...new Set(value.map(item => String(item ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean))]
  if (funds.length > FUND_LIMIT) throw new StripeEndpointError(400, `Use at most ${FUND_LIMIT} funds.`)
  if (funds.some(fund => fund.length > FUND_NAME)) throw new StripeEndpointError(400, `Fund names can be up to ${FUND_NAME} characters.`)
  return funds
}

/** What Church settings shows about Stripe. The key and secret never leave the server; only their last characters do. */
function connection(doc: Doc) {
  const key = openSecret(doc.stripeApiKey, STRIPE_API_KEY_PURPOSE)
  const secret = openSecret(doc.stripeWebhookSecret, STRIPE_WEBHOOK_SECRET_PURPOSE)
  return {
    key, secret,
    body: {
      connected: Boolean(key && secret), mode: key ? stripeMode(key) : null, key: secretHint(key),
      webhookUrl: `${publicUrl}${STRIPE_WEBHOOK_PATH}`,
      needsKeyAgain: Boolean(doc.stripeApiKey && !key),
      lastEventAt: doc.stripeLastEventAt || null, lastError: doc.stripeLastError || null,
      needsSecretAgain: Boolean(doc.stripeWebhookSecret && !secret), events: [...STRIPE_EVENTS],
      givingEnabled: Boolean(doc.givingEnabled), funds: Array.isArray(doc.givingFunds) ? doc.givingFunds : [],
      portalUrl: doc.givingPortalUrl || null, givingUrl: `${publicUrl}/give`,
    },
  }
}

/** The church's Stripe key, when Stripe is connected. */
export async function stripeKeyFor(req: PayloadRequest) {
  const { id, doc } = await church(req)
  const { key, secret } = connection(doc)
  return key && secret ? { communityId: id, church: doc, key, mode: stripeMode(key) } : null
}

const describe = (error: unknown) => {
  if (!(error instanceof StripeApiError)) return error
  if (error.status === 401) return new StripeEndpointError(400, 'Stripe refused this key. Create the restricted key again and paste it here.')
  if (error.status === 403) return new StripeEndpointError(400, `Stripe says this key needs another permission: ${error.message.replace(/rk_(test|live)_[A-Za-z0-9*]+/g, 'this key')}`)
  return new StripeEndpointError(400, `Stripe refused the test checkout: ${error.message}`)
}

/**
 * Proves the key can do what sign-ups and giving need, before anyone tries to pay: it opens a $1 monthly
 * Checkout page (the stricter kind) and expires it straight away. Nothing is charged.
 */
async function trialCheckout(key: string, options: Options) {
  const session = await stripeApi<{ id: string }>(key, 'POST', '/checkout/sessions', {
    mode: 'subscription', line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: 100, recurring: { interval: 'month' },
      product_data: { name: 'Connection check (expired automatically)' } } }],
    metadata: { kind: 'connection-check' }, success_url: `${publicUrl}/give`, cancel_url: `${publicUrl}/give`,
  }, options)
  await stripeApi(key, 'POST', `/checkout/sessions/${encodeURIComponent(session.id)}/expire`, {}, options).catch(() => null)
}

const PORTAL_LINK = /^https:\/\/billing\.stripe\.com\/p\/login\/[A-Za-z0-9_-]{6,100}$/

export async function stripeConnectionResponse(req: PayloadRequest, options: Options = {}) {
  try {
    const { id, doc } = await church(req)
    const denied = await administrator(req, id)
    if (denied) return denied
    const current = connection(doc)
    if (req.method === 'GET') return json(req, current.body)
    if (req.method === 'DELETE') {
      const cleared = await req.payload.update({ collection: 'communities', id, overrideAccess: true, showHiddenFields: true, req,
        data: { stripeApiKey: null, stripeWebhookSecret: null, stripeMode: null, stripeLastError: null, givingEnabled: false } as any }) as Doc
      return json(req, connection(cleared).body)
    }
    const body = await readJson(req)
    const data: Record<string, unknown> = {}
    let key = current.key
    if ('apiKey' in body) {
      key = typeof body.apiKey === 'string' ? body.apiKey.trim() : ''
      const problem = stripeKeyProblem(key)
      if (problem) throw new StripeEndpointError(400, problem)
      try { await trialCheckout(key, options) } catch (error) { throw describe(error) }
      // A new key may belong to the other mode (test or live); its webhook secret must come from the same mode.
      const modeChanged = Boolean(current.key && stripeMode(current.key) !== stripeMode(key))
      Object.assign(data, { stripeApiKey: sealSecret(key, STRIPE_API_KEY_PURPOSE), stripeMode: stripeMode(key), stripeLastError: null,
        ...(modeChanged && !('webhookSecret' in body) ? { stripeWebhookSecret: null, givingEnabled: false } : {}) })
    }
    if ('webhookSecret' in body) {
      const secret = typeof body.webhookSecret === 'string' ? body.webhookSecret.trim() : ''
      if (!/^whsec_[A-Za-z0-9]{20,200}$/.test(secret)) throw new StripeEndpointError(400, 'The signing secret starts with whsec_. Copy it from the webhook in Stripe.')
      data.stripeWebhookSecret = sealSecret(secret, STRIPE_WEBHOOK_SECRET_PURPOSE)
    }
    if ('givingEnabled' in body) {
      const secretReady = 'stripeWebhookSecret' in data ? Boolean(data.stripeWebhookSecret) : Boolean(current.secret)
      if (body.givingEnabled === true && (!key || !secretReady)) throw new StripeEndpointError(400, 'Finish connecting Stripe first (key and signing secret), then turn on giving.')
      data.givingEnabled = body.givingEnabled === true
    }
    if ('funds' in body) data.givingFunds = normalizeFunds(body.funds)
    if ('portalUrl' in body) {
      const url = typeof body.portalUrl === 'string' ? body.portalUrl.trim() : ''
      if (url && !PORTAL_LINK.test(url)) throw new StripeEndpointError(400, 'Paste the customer portal link from Stripe (it starts with https://billing.stripe.com/p/login/).')
      data.givingPortalUrl = url || null
    }
    if (!Object.keys(data).length) throw new StripeEndpointError(400, 'Paste the restricted key or the signing secret first.')
    const updated = await req.payload.update({ collection: 'communities', id, overrideAccess: true, showHiddenFields: true, req, data: data as any }) as Doc
    return json(req, connection(updated).body)
  } catch (error) { return failure(req, error, 'Stripe connection failed') }
}

/**
 * A payment page could not open. People paying see a plain message; the reason (often a key that was
 * revoked or lost a permission) goes to Church settings → Stripe for the administrators.
 */
export async function stripeUnavailable(req: PayloadRequest, communityId: number, error: unknown) {
  const reason = error instanceof StripeApiError
    ? (error.status === 401 ? 'Stripe refused the saved key. Paste a new restricted key.' : error.status === 503 ? '' : `Stripe refused a payment page: ${error.message.replace(/rk_(test|live)_[A-Za-z0-9*]+/g, 'the key')}`)
    : 'A payment page could not open.'
  if (!(error instanceof StripeApiError)) req.payload.logger.error({ err: error }, 'Stripe checkout failed')
  if (reason) await transactionDatabase(req).execute(sql`UPDATE "communities" SET "stripe_last_error" = ${reason.slice(0, 500)} WHERE "id" = ${communityId}`).catch(() => null)
}

/** The page of an earlier Checkout session, while it can still be paid. */
export async function openCheckoutUrl(stripe: { key: string }, sessionId: unknown, options: Options = {}) {
  if (typeof sessionId !== 'string' || !sessionId.startsWith('cs_')) return null
  const session = await stripeApi<{ status?: string; url?: string | null }>(stripe.key, 'GET', `/checkout/sessions/${encodeURIComponent(sessionId)}`, undefined, options).catch(() => null)
  return session?.status === 'open' && session.url ? session.url : null
}

/** A Stripe Checkout page for one sign-up: the price per person times the people signed up. */
export async function registrationCheckout(req: PayloadRequest, stripe: { key: string }, registration: Doc, event: Doc,
  settings: { priceCents: number | null; groupPricing: number[]; currency: string }, reference: string, options: Options = {}) {
  if (!settings.priceCents) throw new StripeEndpointError(409, 'This event is free.')
  const people = Math.max(1, Number(registration.partySize) || 1)
  const prices = personPrices(settings, people)
  const total = prices.reduce((sum, cents) => sum + cents, 0)
  const currency = String(settings.currency || 'USD')
  // Everyone at one price: "2 × $25". Family pricing: one line with the total and each person's price.
  const line = new Set(prices).size === 1
    ? { quantity: people, unit_amount: settings.priceCents, description: `Sign-up ${reference}` }
    : { quantity: 1, unit_amount: total, description: `Sign-up ${reference}: ${people} people (${prices.map(cents => centsText(cents, currency)).join(' + ')})` }
  const ids = { kind: 'registration', registrationId: String(registration.id), eventId: String(event.id), reference }
  const back = `${publicUrl}/events/${encodeURIComponent(String(event.id))}`
  const session = await stripeApi<{ id: string; url: string }>(stripe.key, 'POST', '/checkout/sessions', {
    mode: 'payment',
    customer_email: registration.email,
    client_reference_id: `registration-${registration.id}`,
    line_items: [{ quantity: line.quantity,
      price_data: { currency: currency.toLowerCase(), unit_amount: line.unit_amount,
        product_data: { name: String(event.title || 'Event').slice(0, 250), description: line.description.slice(0, 500) } } }],
    metadata: ids, payment_intent_data: { metadata: ids, description: `Sign-up ${reference}: ${String(event.title || '').slice(0, 200)}` },
    success_url: `${back}?payment=done`, cancel_url: `${back}?payment=cancelled`,
  }, { ...options, idempotencyKey: `registration-${registration.id}-${Math.floor((options.now?.() ?? Date.now()) / 60_000)}` })
  await req.payload.update({ collection: 'event-registrations', id: registration.id, overrideAccess: true, req, data: { stripeCheckoutId: session.id } as any })
  return session.url
}

/** The public giving page's settings: whether giving is open, and the funds. */
async function givingResponse(req: PayloadRequest) {
  try {
    const { doc } = await church(req)
    const { key, secret } = connection(doc)
    const open = Boolean(doc.givingEnabled && key && secret)
    return json(req, { enabled: open, church: doc.name || '', funds: open && Array.isArray(doc.givingFunds) ? doc.givingFunds : [],
      test: open && key ? stripeMode(key) === 'test' : false, portalUrl: open ? doc.givingPortalUrl || null : null })
  } catch (error) { return failure(req, error, 'Giving settings failed') }
}

/** Start a gift: one-time or monthly, to a fund, on Stripe Checkout. */
export async function givingCheckoutResponse(req: PayloadRequest, options: Options = {}) {
  try {
    const blocked = await limited(req, `give:${clientAddress(req)}`, 20, HOUR)
    if (blocked) return blocked
    const body = await readJson(req)
    const { doc } = await church(req)
    const { key, secret } = connection(doc)
    if (!doc.givingEnabled || !key || !secret) throw new StripeEndpointError(404, 'Online giving is not open.')
    const amountCents = Math.round(Number(body.amountCents))
    if (!Number.isSafeInteger(amountCents) || amountCents < GIFT_MIN_CENTS || amountCents > GIFT_MAX_CENTS) throw new StripeEndpointError(400, 'Choose an amount from $1 to $50,000.')
    const frequency = body.frequency === 'monthly' ? 'monthly' : 'one-time'
    const funds: string[] = Array.isArray(doc.givingFunds) ? doc.givingFunds : []
    const fund = typeof body.fund === 'string' && body.fund ? body.fund : ''
    if (fund && !funds.includes(fund)) throw new StripeEndpointError(400, 'Choose one of the church’s funds.')
    const email = typeof body.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim()) ? body.email.trim().slice(0, 254) : undefined
    const metadata = { kind: 'gift', fund, frequency }
    const name = `Gift to ${String(doc.name || 'the church').slice(0, 150)}${fund ? ` · ${fund}` : ''}`
    const price = { currency: 'usd', unit_amount: amountCents, product_data: { name }, ...(frequency === 'monthly' ? { recurring: { interval: 'month' } } : {}) }
    const session = await stripeApi<{ id: string; url: string }>(key, 'POST', '/checkout/sessions', {
      mode: frequency === 'monthly' ? 'subscription' : 'payment',
      ...(frequency === 'one-time' ? { submit_type: 'donate', payment_intent_data: { metadata, description: name } } : { subscription_data: { metadata, description: name } }),
      ...(email ? { customer_email: email } : {}),
      line_items: [{ quantity: 1, price_data: price }],
      metadata,
      success_url: `${publicUrl}/give?gift=thanks`, cancel_url: `${publicUrl}/give`,
    }, { ...options, idempotencyKey: `gift-${createHash('sha256').update(`${clientAddress(req)}|${amountCents}|${frequency}|${fund}|${email || ''}|${Math.floor((options.now?.() ?? Date.now()) / 30_000)}`).digest('hex').slice(0, 40)}` })
    return json(req, { url: session.url })
  } catch (error) {
    if (!(error instanceof StripeApiError)) return failure(req, error, 'Giving checkout failed')
    const id = await getConfiguredCommunityId(req.payload)
    if (id) await stripeUnavailable(req, Number(id), error)
    return json(req, { error: 'Online giving could not start. Please try again later.' }, 503)
  }
}

const objectId = (value: unknown) => (value && typeof value === 'object' ? String((value as Doc).id || '') : value ? String(value) : '')

async function findOne(req: PayloadRequest, collection: 'event-registrations' | 'gifts', where: Doc) {
  return (await req.payload.find({ collection: collection as never, depth: 0, limit: 1, overrideAccess: true, req, where: where as never })).docs[0] as Doc | undefined
}

/** A sign-up paid (or waiting for the bank, or failed) on Stripe Checkout. */
async function registrationPayment(req: PayloadRequest, communityId: number, session: Doc, state: 'paid' | 'pending' | 'failed') {
  const id = Number(session.metadata?.registrationId)
  if (!Number.isSafeInteger(id)) return
  const registration = await findOne(req, 'event-registrations', { and: [{ id: { equals: id } }, { community: { equals: communityId } }] })
  if (!registration) return
  const paymentIntent = objectId(session.payment_intent)
  const note = state === 'paid' ? 'Paid online (Stripe)' : state === 'pending' ? 'Bank payment pending (Stripe)' : 'Bank payment failed (Stripe)'
  await req.payload.update({ collection: 'event-registrations', id, overrideAccess: true, req, data: {
    paid: state === 'paid' || (registration.paid && state === 'pending'), paidNote: note, stripeCheckoutId: session.id,
    ...(paymentIntent ? { stripePaymentIntentId: paymentIntent } : {}),
  } as any })
}

/**
 * Asks Stripe about payment pages opened lately that it has not reported on: someone may have paid while
 * its message could not reach this server. Only sign-ups with no payment recorded yet, so a refund stays
 * a refund. True when a sign-up was marked paid. Never holds the caller up for long, and never throws.
 */
export async function confirmCheckouts(req: PayloadRequest, stripe: { communityId: number; key: string }, rows: Doc[], options: Options = {}) {
  const now = options.now?.() ?? Date.now()
  const waiting = rows.filter(row => row.status === 'confirmed' && !row.paid && !row.stripePaymentIntentId && String(row.stripeCheckoutId || '').startsWith('cs_')
    && now - Date.parse(row.updatedAt) < 3 * 24 * HOUR).slice(-8)
  if (!waiting.length) return false
  const ask = Promise.all(waiting.map(async row => {
    const session = await stripeApi<Doc>(stripe.key, 'GET', `/checkout/sessions/${encodeURIComponent(row.stripeCheckoutId)}`, undefined, options)
    return session.payment_status === 'paid' && Number(session.metadata?.registrationId) === Number(row.id) ? session : null
  }).map(answer => answer.catch(() => null)))
  const paid = (await Promise.race([ask, new Promise<Array<Doc | null>>(resolve => setTimeout(() => resolve([]), 4000).unref?.())])).filter((session): session is Doc => Boolean(session))
  for (const session of paid) await registrationPayment(req, stripe.communityId, session, 'paid').catch(error => req.payload.logger.error({ err: error }, 'Recording a payment failed'))
  return paid.length > 0
}

/** A one-time gift from Checkout: one row per Checkout session. */
async function oneTimeGift(req: PayloadRequest, communityId: number, mode: string, session: Doc, state: 'paid' | 'pending' | 'failed') {
  const existing = await findOne(req, 'gifts', { stripeCheckoutId: { equals: session.id } })
  const data = {
    community: communityId, donorName: session.customer_details?.name || null, email: session.customer_details?.email || session.customer_email || null,
    amountCents: Number(session.amount_total) || 0, currency: String(session.currency || 'usd').toUpperCase(), frequency: 'one-time',
    fund: session.metadata?.fund || null, status: state, mode, stripeCheckoutId: session.id,
    stripePaymentIntentId: objectId(session.payment_intent) || null, stripeCustomerId: objectId(session.customer) || null,
    ...(state === 'paid' ? { paidAt: existing?.paidAt || new Date().toISOString() } : {}),
  }
  if (existing) await req.payload.update({ collection: 'gifts', id: existing.id, overrideAccess: true, req, data: data as any })
  else await req.payload.create({ collection: 'gifts', overrideAccess: true, req, data: data as any })
}

/** A monthly gift's payment: one row per invoice (the first month included). Reads both of Stripe's invoice layouts. */
async function monthlyGift(req: PayloadRequest, communityId: number, mode: string, invoice: Doc, state: 'paid' | 'failed') {
  const subscription = objectId(invoice.subscription) || objectId(invoice.parent?.subscription_details?.subscription)
  const metadata = invoice.subscription_details?.metadata || invoice.parent?.subscription_details?.metadata || invoice.lines?.data?.[0]?.metadata || {}
  // Only gifts started on the giving page; other subscriptions on the church's Stripe account are not gifts.
  if (!subscription || metadata.kind !== 'gift') return
  const existing = await findOne(req, 'gifts', { stripeInvoiceId: { equals: invoice.id } })
  const data = {
    community: communityId, donorName: invoice.customer_name || null, email: invoice.customer_email || null,
    amountCents: Number(state === 'paid' ? invoice.amount_paid : invoice.amount_due) || 0, currency: String(invoice.currency || 'usd').toUpperCase(),
    frequency: 'monthly', fund: metadata.fund || null, status: state, mode, stripeInvoiceId: invoice.id, stripeSubscriptionId: subscription,
    stripePaymentIntentId: objectId(invoice.payment_intent) || objectId(invoice.payments?.data?.[0]?.payment?.payment_intent) || null,
    stripeCustomerId: objectId(invoice.customer) || null,
    ...(state === 'paid' ? { paidAt: existing?.paidAt || new Date((Number(invoice.status_transitions?.paid_at) || Date.now() / 1000) * 1000).toISOString() } : {}),
  }
  if (existing) await req.payload.update({ collection: 'gifts', id: existing.id, overrideAccess: true, req, data: data as any })
  else await req.payload.create({ collection: 'gifts', overrideAccess: true, req, data: data as any })
}

/** A refund in Stripe: the sign-up is no longer paid; a fully refunded gift is marked refunded. */
async function refunded(req: PayloadRequest, communityId: number, charge: Doc) {
  const paymentIntent = objectId(charge.payment_intent)
  if (!paymentIntent) return
  const full = Number(charge.amount_refunded) >= Number(charge.amount)
  const registration = await findOne(req, 'event-registrations', { and: [{ stripePaymentIntentId: { equals: paymentIntent } }, { community: { equals: communityId } }] })
  if (registration) await req.payload.update({ collection: 'event-registrations', id: registration.id, overrideAccess: true, req,
    data: { paid: full ? false : registration.paid, paidNote: full ? 'Refunded (Stripe)' : 'Partly refunded (Stripe)' } as any })
  const gift = await findOne(req, 'gifts', { and: [{ stripePaymentIntentId: { equals: paymentIntent } }, { community: { equals: communityId } }] })
  if (gift && full) await req.payload.update({ collection: 'gifts', id: gift.id, overrideAccess: true, req, data: { status: 'refunded' } as any })
}

/** Stripe's signed notifications. Unknown events are acknowledged and ignored. */
export async function stripeWebhookResponse(req: PayloadRequest, options: Options = {}) {
  try {
    const raw = await req.text?.() || ''
    if (!raw || raw.length > MAX_WEBHOOK_BODY) return json(req, { error: 'Empty or too large.' }, 400)
    const { id: communityId, doc } = await church(req)
    const { key, secret } = connection(doc)
    const now = (options.now?.() ?? Date.now()) / 1000
    if (!secret || !verifyStripeSignature(raw, req.headers.get('stripe-signature'), secret, now)) return json(req, { error: 'Invalid signature.' }, 400)
    let event: Doc
    try { event = JSON.parse(raw) } catch { return json(req, { error: 'The event could not be read.' }, 400) }
    const mode = event.livemode ? 'live' : 'test'
    // A webhook belongs to the key's mode; never let a test event touch live records, or the other way round.
    if (!key || mode !== stripeMode(key)) return json(req, { received: true, ignored: 'mode' })
    const object = (event.data?.object || {}) as Doc
    const kind = object.metadata?.kind
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
      case 'checkout.session.async_payment_failed': {
        const state = event.type === 'checkout.session.async_payment_failed' ? 'failed'
          : event.type === 'checkout.session.async_payment_succeeded' || object.payment_status === 'paid' || object.payment_status === 'no_payment_required' ? 'paid' : 'pending'
        if (kind === 'registration') await registrationPayment(req, communityId, object, state)
        // Monthly gifts are recorded from their invoices instead, so each month is one row.
        if (kind === 'gift' && object.mode === 'payment') await oneTimeGift(req, communityId, mode, object, state)
        break
      }
      case 'invoice.paid': await monthlyGift(req, communityId, mode, object, 'paid'); break
      case 'invoice.payment_failed': await monthlyGift(req, communityId, mode, object, 'failed'); break
      case 'charge.refunded': await refunded(req, communityId, object); break
      default: break
    }
    await transactionDatabase(req).execute(sql`UPDATE "communities" SET "stripe_last_event_at" = ${new Date().toISOString()}, "stripe_last_error" = NULL WHERE "id" = ${communityId}`)
    return json(req, { received: true })
  } catch (error) {
    // Stripe retries a failed delivery for days, so the next attempt can still record it.
    req.payload.logger.error({ err: error }, 'Stripe webhook failed')
    return json(req, { error: 'Could not record this event yet.' }, 500)
  }
}

/** For the event editor: is "Pay online" live yet? Anyone who manages events may ask. */
async function stripeStatusResponse(req: PayloadRequest) {
  try {
    const { id, doc } = await church(req)
    const access = await communityRequestAccess(req.payload, req.headers, id)
    if (!access.user) return json(req, { error: 'Sign in first.' }, 401)
    if (!access.administrator && !access.can('events')) return json(req, { error: 'Only people who manage events can see this.' }, 403)
    const { key, secret } = connection(doc)
    return json(req, { connected: Boolean(key && secret), mode: key && secret ? stripeMode(key) : null })
  } catch (error) { return failure(req, error, 'Stripe status failed') }
}

export const stripeEndpoints: Endpoint[] = [
  { path: '/community/stripe/status', method: 'get', handler: req => stripeStatusResponse(req) },
  ...(['get', 'put', 'delete'] as const).map(method => ({ path: '/community/stripe/connection', method, handler: (req: PayloadRequest) => stripeConnectionResponse(req) })),
  { path: '/community/stripe/webhook', method: 'post', handler: req => stripeWebhookResponse(req) },
  { path: '/community/giving', method: 'get', handler: req => givingResponse(req) },
  { path: '/community/giving/checkout', method: 'post', handler: req => givingCheckoutResponse(req) },
]
