import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'
import { normalizeFunds } from '../src/endpoints/stripe.ts'
import { normalizeRegistrationSettings, paymentDetails, withOnlinePayment } from '../src/lib/eventRegistration.ts'
import { centsText, stripeApi, StripeApiError, stripeForm, stripeKeyProblem, stripeMode, verifyStripeSignature } from '../src/lib/stripe.ts'

test('Stripe form encoding nests objects and lists the way Stripe expects', () => {
  const body = new URLSearchParams(stripeForm({ mode: 'payment', line_items: [{ quantity: 2, price_data: { unit_amount: 2500, product_data: { name: 'Retreat & more' } } }],
    metadata: { kind: 'gift', empty: undefined, none: null }, flag: true }))
  assert.deepEqual([...body.entries()], [
    ['mode', 'payment'], ['line_items[0][quantity]', '2'], ['line_items[0][price_data][unit_amount]', '2500'],
    ['line_items[0][price_data][product_data][name]', 'Retreat & more'], ['metadata[kind]', 'gift'], ['flag', 'true']])
})

test('only restricted keys are accepted, and the mode comes from the key', () => {
  assert.match(String(stripeKeyProblem('sk_live_abcdefghijklmnop')), /full secret key/)
  assert.match(String(stripeKeyProblem('pk_test_abcdefghijklmnop')), /publishable/)
  assert.match(String(stripeKeyProblem('rk_test_short')), /does not look like/)
  assert.match(String(stripeKeyProblem('rk_test_abc def ghijklmnop')), /does not look like/)
  assert.equal(stripeKeyProblem('rk_test_51AbCdEfGhIjKlMnOp'), null)
  assert.equal(stripeMode('rk_live_51AbCdEfGhIjKlMnOp'), 'live')
  assert.equal(stripeMode('rk_test_51AbCdEfGhIjKlMnOp'), 'test')
})

test('webhook signatures: Stripe-Signature over "t.body", fresh, and with the right secret', () => {
  const secret = 'whsec_unitTestSecret0123456789'
  const body = '{"type":"checkout.session.completed"}'
  const now = 1_800_000_000
  const sign = (t: number, key = secret) => `t=${t},v1=${createHmac('sha256', key).update(`${t}.${body}`).digest('hex')}`
  assert.equal(verifyStripeSignature(body, sign(now), secret, now), true)
  assert.equal(verifyStripeSignature(body, `${sign(now)},v0=ignored`, secret, now), true)
  assert.equal(verifyStripeSignature(body, sign(now, 'whsec_other'), secret, now), false)
  assert.equal(verifyStripeSignature(body, sign(now - 600), secret, now), false, 'older than five minutes')
  assert.equal(verifyStripeSignature(`${body} `, sign(now), secret, now), false, 'exact bytes')
  assert.equal(verifyStripeSignature(body, null, secret, now), false)
})

test('Stripe API calls: form body, idempotency key, and readable failures', async () => {
  let seen: { url: string; init: RequestInit } | null = null
  const ok: typeof fetch = async (url, init) => { seen = { url: String(url), init: init! }; return Response.json({ id: 'cs_test_1' }) }
  assert.deepEqual(await stripeApi('rk_test_key', 'POST', '/checkout/sessions', { mode: 'payment' }, { fetch: ok, idempotencyKey: 'once' }), { id: 'cs_test_1' })
  assert.equal(seen!.url, 'https://api.stripe.com/v1/checkout/sessions')
  assert.deepEqual(seen!.init.headers, { Authorization: 'Bearer rk_test_key', 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': 'once' })
  assert.equal(seen!.init.body, 'mode=payment')
  await stripeApi('rk_test_key', 'GET', '/checkout/sessions', { limit: 1 }, { fetch: ok })
  assert.equal(seen!.url, 'https://api.stripe.com/v1/checkout/sessions?limit=1')
  const refused: typeof fetch = async () => Response.json({ error: { message: 'No such checkout session', code: 'resource_missing' } }, { status: 404 })
  await assert.rejects(stripeApi('rk_test_key', 'GET', '/checkout/sessions/x', undefined, { fetch: refused }),
    (error: unknown) => error instanceof StripeApiError && error.status === 404 && error.code === 'resource_missing')
  const down: typeof fetch = async () => { throw new TypeError('fetch failed') }
  await assert.rejects(stripeApi('rk_test_key', 'GET', '/x', undefined, { fetch: down }), (error: unknown) => error instanceof StripeApiError && error.status === 503)
})

test('"Pay online" needs no details, and is offered only while Stripe is connected', () => {
  const settings = normalizeRegistrationSettings({ enabled: true, priceCents: 1500, currency: 'USD',
    paymentMethods: [{ kind: 'stripe', handle: 'anything' }, { kind: 'venmo', handle: '@Grace-Church' }] })!
  assert.deepEqual(settings.paymentMethods[0], { kind: 'stripe', handle: '', label: '' })
  const details = paymentDetails(settings, 2, 'R-12')
  assert.equal(details?.online, true)
  assert.deepEqual(withOnlinePayment(details, true, 'https://checkout.stripe.com/c/pay/cs_1')?.checkoutUrl, 'https://checkout.stripe.com/c/pay/cs_1')
  const offline = withOnlinePayment(details, false, 'https://checkout.stripe.com/c/pay/cs_1')!
  assert.deepEqual([offline.online, offline.checkoutUrl, offline.options.map(option => option.kind)], [false, null, ['venmo']])
  assert.equal(withOnlinePayment(null, true), null)
})

test('giving funds are tidy short names, at most ten', () => {
  assert.deepEqual(normalizeFunds([' Tithes ', 'Missions', 'Tithes', '', null]), ['Tithes', 'Missions'])
  assert.deepEqual(normalizeFunds(undefined), [])
  assert.throws(() => normalizeFunds('Tithes'), /must be a list/)
  assert.throws(() => normalizeFunds(Array.from({ length: 11 }, (_, index) => `Fund ${index}`)), /at most 10/)
  assert.throws(() => normalizeFunds(['x'.repeat(61)]), /up to 60/)
  assert.equal(centsText(123456), '$1,234.56')
})
