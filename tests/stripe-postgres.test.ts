import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'
import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { createLocalReq, getPayload, type PayloadRequest } from 'payload'
import config from '../src/payload.config.ts'
import { migrations } from '../src/migrations/index.ts'
import { eventRegistrationEndpoints } from '../src/endpoints/eventRegistration.ts'
import { givingCheckoutResponse, stripeConnectionResponse, stripeEndpoints, stripeWebhookResponse } from '../src/endpoints/stripe.ts'
import { assertDisposableLiveDatabase } from './lib/disposableLiveDatabase.ts'

const url = process.env.STRIPE_TEST_DATABASE_URL
// Made-up keys for a pretend Stripe; none of them exists anywhere.
const KEY = 'rk_test_disposableGoodKey0123456789abcd'
const LIMITED_KEY = 'rk_test_disposableLimitedKey0123456789'
const SECRET = 'whsec_disposableSigningSecret0123456789'

function endpoint(path: string, method: string) {
  const found = [...eventRegistrationEndpoints, ...stripeEndpoints].find(item => item.path === path && item.method === method)
  assert.ok(found, `${method} ${path}`)
  return found.handler
}

test('Stripe: an administrator connects a restricted key, sign-ups pay on Checkout, bank payments and refunds follow, gifts are recorded',
  { skip: !url, timeout: 240_000 }, async () => {
    assertDisposableLiveDatabase({ databaseUrl: url, expectedDatabase: 'heritage_stripe_test',
      expectedMarker: 'heritage-stripe-test-v1', variableName: 'STRIPE_TEST_DATABASE_URL' })
    const pool = new Pool({ connectionString: url })
    const db = drizzle(pool)
    const realFetch = globalThis.fetch
    let payload: any
    try {
      await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
      for (const migration of migrations) await migration.up({ db } as never)
      const resolved = await config
      resolved.db = postgresAdapter({ pool: { connectionString: url }, push: false }) as typeof resolved.db
      resolved.typescript.autoGenerate = false
      payload = await getPayload({ config })

      const church = await payload.create({ collection: 'communities', overrideAccess: true, data: { name: 'Disposable church', slug: 'local-church',
        timeZone: 'America/Los_Angeles', joinPolicy: 'invite', calendarDefaultVisibility: 'public' } })
      const password = 'disposable-local-test-password'
      const account = async (email: string, role: string) => {
        const user = await payload.create({ collection: 'users', overrideAccess: true, data: { displayName: email.split('@')[0], email, password,
          systemRole: 'member', accountProtection: 'email', syncGeneration: 1 } })
        await payload.create({ collection: 'memberships', overrideAccess: true, data: { community: church.id, user: user.id, role, joinedAt: new Date().toISOString() } })
        return user
      }
      const ownerUser = await account('owner@example.invalid', 'owner')
      const leader = await account('leader@example.invalid', 'leader')
      await account('member@example.invalid', 'member')
      const login = async (email: string) => ({ Authorization: `JWT ${(await payload.login({ collection: 'users', data: { email, password } })).token}` })

      // A pretend Stripe: Checkout sessions only. The limited key lacks a permission; a revoked key is refused.
      const sessions = new Map<string, { id: string; url: string; status: string; params: URLSearchParams }>()
      const calls: string[] = []
      let revoked = false
      let sessionNumber = 0
      const stripe: typeof fetch = async (input, init) => {
        const address = new URL(String(input))
        assert.equal(address.origin, 'https://api.stripe.com', 'only Stripe is called')
        calls.push(`${init?.method} ${address.pathname}`)
        const auth = (init?.headers as Record<string, string>)?.Authorization
        if (revoked || (auth !== `Bearer ${KEY}` && auth !== `Bearer ${LIMITED_KEY}`)) {
          return Response.json({ error: { type: 'invalid_request_error', message: 'Invalid API Key provided: rk_test_****abcd' } }, { status: 401 })
        }
        const path = address.pathname.replace('/v1', '')
        if (init?.method === 'POST' && path === '/checkout/sessions') {
          const params = new URLSearchParams(String(init.body))
          if (auth === `Bearer ${LIMITED_KEY}` && params.get('mode') === 'subscription') {
            return Response.json({ error: { message: `The provided key '${LIMITED_KEY.slice(0, 8)}*****6789' does not have the required permissions for this endpoint. Having the 'rak_plan_write' permission would allow this request to continue.` } }, { status: 403 })
          }
          const id = `cs_test_${++sessionNumber}`
          const session = { id, url: `https://checkout.stripe.com/c/pay/${id}`, status: 'open', params }
          sessions.set(id, session)
          return Response.json({ id, url: session.url, status: 'open' })
        }
        const expire = path.match(/^\/checkout\/sessions\/([^/]+)\/expire$/)
        if (init?.method === 'POST' && expire && sessions.has(expire[1])) { sessions.get(expire[1])!.status = 'expired'; return Response.json({ id: expire[1], status: 'expired' }) }
        const read = path.match(/^\/checkout\/sessions\/([^/]+)$/)
        if (init?.method === 'GET' && read && sessions.has(read[1])) { const found = sessions.get(read[1])!; return Response.json({ id: found.id, status: found.status, url: found.status === 'open' ? found.url : null }) }
        return Response.json({ error: { message: 'No such resource' } }, { status: 404 })
      }
      globalThis.fetch = stripe

      let ip = 0
      const request = async (method: string, body?: unknown, extra: { headers?: Record<string, string>; params?: Record<string, string> } = {}) => {
        const req: any = await createLocalReq({}, payload)
        req.method = method.toUpperCase()
        req.headers = new Headers({ 'cf-connecting-ip': `203.0.113.${++ip % 250}`, ...extra.headers })
        req.url = 'http://localhost/api/test'
        req.routeParams = extra.params || {}
        req.user = null
        req.text = async () => body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body)
        return req as PayloadRequest
      }
      const owner = await login('owner@example.invalid')
      const connect = async (method: string, body?: unknown, headers: Record<string, string> = owner) =>
        stripeConnectionResponse(await request(method, body, { headers }), { fetch: stripe })

      // Only the church owner or an administrator sees or changes the connection.
      assert.equal((await connect('get', undefined, {})).status, 401)
      assert.equal((await connect('get', undefined, await login('member@example.invalid'))).status, 403)
      assert.equal((await connect('get', undefined, await login('leader@example.invalid'))).status, 403)
      const empty = await (await connect('get')).json()
      assert.deepEqual([empty.connected, empty.key, empty.webhookUrl], [false, null, 'http://127.0.0.1:3000/api/community/stripe/webhook'])
      assert.ok(empty.events.includes('checkout.session.async_payment_succeeded'))

      // Before Stripe is connected: an event can already offer "Pay online" with family pricing. People see the
      // price and their family's total, but no way to pay online yet, and no "you will see how to pay" promise.
      const dormant = await payload.create({ collection: 'events', overrideAccess: false, user: leader, data: { community: church.id, title: 'New Year',
        startsAt: new Date(Date.now() + 14 * 86400000).toISOString(), timeZone: 'America/Los_Angeles', visibility: 'public', recurrence: 'none',
        registration: { enabled: true, maxPartySize: 4, phone: 'off', priceCents: 2000, groupPricing: [50], currency: 'USD', paymentMethods: [{ kind: 'stripe' }] } } })
      const dormantForm = await (await endpoint('/community/calendar/events/:id/registration', 'get')(await request('get', undefined, { params: { id: String(dormant.id) } }))).json()
      assert.deepEqual([dormantForm.form.hasPaymentOptions, dormantForm.form.price.people.map((step: any) => step.amount)], [false, ['$20.00', '$10.00']])
      const family = await (await endpoint('/community/calendar/events/:id/registration', 'post')(await request('post',
        { name: 'Family', email: 'family@example.invalid', partySize: 3, answers: {} }, { params: { id: String(dormant.id) } }))).json()
      assert.deepEqual([family.payment.amount, family.payment.breakdown, family.payment.online, family.payment.options, family.payment.checkoutUrl],
        ['$40.00', '$20.00 + $10.00 + $10.00', false, [], null])
      const familyRow = (await payload.find({ collection: 'event-registrations', overrideAccess: true, depth: 0, where: { email: { equals: 'family@example.invalid' } } })).docs[0]
      assert.equal(familyRow.amountDueCents, 4000)
      assert.equal((await endpoint('/community/registrations/pay', 'post')(await request('post', { token: new URL(family.manageUrl).hash.slice(1) }))).status, 409)
      assert.equal(sessions.size, 0, 'nothing reached Stripe')

      // Only a restricted key is accepted; a missing permission is named before anyone tries to pay.
      assert.match((await (await connect('put', { apiKey: 'sk_test_disposable0123456789abcdef' })).json()).error, /full secret key/)
      assert.match((await (await connect('put', { apiKey: 'pk_test_disposable0123456789abcdef' })).json()).error, /publishable key/)
      const limited = await connect('put', { apiKey: LIMITED_KEY })
      const limitedError = (await limited.json()).error
      assert.equal(limited.status, 400)
      assert.match(limitedError, /needs another permission.*rak_plan_write/)
      assert.doesNotMatch(limitedError, /rk_test_/, 'the key is never echoed')
      const saved = await (await connect('put', { apiKey: ` ${KEY} ` })).json()
      assert.deepEqual([saved.connected, saved.mode, saved.key], [false, 'test', '…abcd'])
      const trial = [...sessions.values()].at(-1)!
      assert.deepEqual([trial.params.get('mode'), trial.params.get('line_items[0][price_data][recurring][interval]'), trial.status], ['subscription', 'month', 'expired'],
        'the trial checkout was closed straight away')
      assert.equal((await connect('put', { givingEnabled: true })).status, 400, 'giving waits for the signing secret')
      assert.match((await (await connect('put', { webhookSecret: 'not-a-secret' })).json()).error, /whsec_/)
      const ready = await (await connect('put', { webhookSecret: SECRET })).json()
      assert.equal(ready.connected, true)
      const stored = (await pool.query('SELECT stripe_api_key, stripe_webhook_secret FROM communities WHERE id = $1', [church.id])).rows[0]
      assert.doesNotMatch(JSON.stringify(stored), /disposableGoodKey|disposableSigning/, 'stored encrypted')
      const publicChurch = await payload.findByID({ collection: 'communities', id: church.id, overrideAccess: false, user: null })
      assert.equal(Object.keys(publicChurch).some(name => /^stripe|^giving/.test(name)), false, 'never in the public church API')

      // A paid event offering Stripe and Zelle.
      const startsAt = new Date(Date.now() + 7 * 86400000).toISOString()
      const event = await payload.create({ collection: 'events', overrideAccess: false, user: leader, data: { community: church.id, title: 'Youth retreat',
        startsAt, timeZone: 'America/Los_Angeles', visibility: 'public', recurrence: 'none',
        registration: { enabled: true, maxPartySize: 4, phone: 'off', priceCents: 2500, currency: 'USD',
          paymentMethods: [{ kind: 'stripe', handle: 'ignored' }, { kind: 'zelle', handle: 'pay@example.invalid' }] } } })
      assert.deepEqual(event.registration.paymentMethods[0], { kind: 'stripe', handle: '', label: '' })
      const signUp = endpoint('/community/calendar/events/:id/registration', 'post')
      const signed = await (await signUp(await request('post', { name: 'Anna', email: 'anna@example.invalid', partySize: 2, answers: {} }, { params: { id: String(event.id) } }))).json()
      assert.equal(signed.status, 'confirmed')
      assert.equal(signed.payment.amount, '$50.00')
      assert.equal(signed.payment.online, true)
      assert.match(signed.payment.checkoutUrl, /^https:\/\/checkout\.stripe\.com\/c\/pay\/cs_test_/)
      assert.deepEqual(signed.payment.options.map((option: any) => option.kind), ['stripe', 'zelle'])
      const checkout = [...sessions.values()].at(-1)!
      const registration = (await payload.find({ collection: 'event-registrations', overrideAccess: true, depth: 0, where: { email: { equals: 'anna@example.invalid' } } })).docs[0]
      assert.deepEqual([checkout.params.get('mode'), checkout.params.get('line_items[0][quantity]'), checkout.params.get('line_items[0][price_data][unit_amount]'),
        checkout.params.get('metadata[kind]'), checkout.params.get('metadata[registrationId]'), checkout.params.get('customer_email')],
        ['payment', '2', '2500', 'registration', String(registration.id), 'anna@example.invalid'])
      assert.equal(checkout.params.get('success_url'), `http://127.0.0.1:3000/events/${event.id}?payment=done`)
      assert.doesNotMatch(checkout.params.toString(), /manage/, 'the private link never goes to Stripe')
      assert.equal(registration.stripeCheckoutId, checkout.id)

      // From the private link: "Pay online" reopens the same page while it is open, then a new one.
      const token = new URL(signed.manageUrl).hash.slice(1)
      const lookup = endpoint('/community/registrations/lookup', 'post')
      const pay = endpoint('/community/registrations/pay', 'post')
      const summary = await (await lookup(await request('post', { token }))).json()
      assert.deepEqual([summary.payment.online, summary.payment.checkoutUrl, summary.paid], [true, null, false])
      assert.equal((await (await pay(await request('post', { token }))).json()).url, checkout.url)
      checkout.status = 'expired'
      const fresh = (await (await pay(await request('post', { token }))).json()).url
      assert.notEqual(fresh, checkout.url)
      const latest = [...sessions.values()].at(-1)!
      assert.equal(fresh, latest.url)

      // The family who signed up before Stripe was connected can pay now, as one line for their whole total.
      const familyPay = await (await pay(await request('post', { token: new URL(family.manageUrl).hash.slice(1) }))).json()
      const familySession = [...sessions.values()].at(-1)!
      assert.equal(familyPay.url, familySession.url)
      assert.deepEqual([familySession.params.get('line_items[0][quantity]'), familySession.params.get('line_items[0][price_data][unit_amount]')], ['1', '4000'])
      assert.match(String(familySession.params.get('line_items[0][price_data][product_data][description]')), /3 people \(\$20\.00 \+ \$10\.00 \+ \$10\.00\)/)

      // Stripe's notifications: signed with the church's secret over the exact bytes, fresh, or refused.
      let now = Date.now()
      let eventNumber = 0
      const notify = async (type: string, object: Record<string, unknown>, options: { secret?: string; at?: number; livemode?: boolean } = {}) => {
        const body = JSON.stringify({ id: `evt_${++eventNumber}`, object: 'event', type, livemode: options.livemode ?? false, data: { object } })
        const t = Math.floor((options.at ?? now) / 1000)
        const signature = `t=${t},v1=${createHmac('sha256', options.secret ?? SECRET).update(`${t}.${body}`).digest('hex')}`
        return stripeWebhookResponse(await request('post', body, { headers: { 'stripe-signature': signature } }), { now: () => now })
      }
      const row = async () => payload.findByID({ collection: 'event-registrations', id: registration.id, overrideAccess: true, depth: 0 })
      const sessionObject = (patch: Record<string, unknown> = {}) => ({ id: latest.id, object: 'checkout.session', mode: 'payment', payment_status: 'paid',
        amount_total: 5000, currency: 'usd', payment_intent: 'pi_signup_1', metadata: { kind: 'registration', registrationId: String(registration.id), eventId: String(event.id) }, ...patch })
      assert.equal((await notify('checkout.session.completed', sessionObject(), { secret: 'whsec_someoneElseEntirely0123456789' })).status, 400)
      assert.equal((await notify('checkout.session.completed', sessionObject(), { at: now - 10 * 60 * 1000 })).status, 400, 'stale')
      assert.equal((await stripeWebhookResponse(await request('post', JSON.stringify({ type: 'checkout.session.completed' })))).status, 400, 'unsigned')
      // A live-mode event never touches records while the church uses a test key.
      assert.deepEqual(await (await notify('checkout.session.completed', sessionObject(), { livemode: true })).json(), { received: true, ignored: 'mode' })
      assert.equal((await row()).paid, false)

      // Paid by bank (ACH): first "processing", then cleared. Repeats change nothing.
      await notify('checkout.session.completed', sessionObject({ payment_status: 'unpaid' }))
      let current = await row()
      assert.deepEqual([current.paid, current.paidNote], [false, 'Bank payment pending (Stripe)'])
      await notify('checkout.session.async_payment_succeeded', sessionObject())
      await notify('checkout.session.async_payment_succeeded', sessionObject())
      current = await row()
      assert.deepEqual([current.paid, current.paidNote, current.stripePaymentIntentId], [true, 'Paid online (Stripe)', 'pi_signup_1'])
      const forged = await payload.update({ collection: 'event-registrations', id: registration.id, overrideAccess: false, user: leader, data: { stripePaymentIntentId: 'pi_forged' } })
      assert.equal(forged.stripePaymentIntentId, 'pi_signup_1', 'managers cannot rewrite the Stripe payment')
      const paidAgain = await pay(await request('post', { token }))
      assert.equal(paidAgain.status, 409, 'nobody pays twice')
      const status = await (await connect('get')).json()
      assert.ok(status.lastEventAt)

      // Refunded in Stripe: no longer paid.
      await notify('charge.refunded', { id: 'ch_1', object: 'charge', payment_intent: 'pi_signup_1', amount: 5000, amount_refunded: 5000 })
      current = await row()
      assert.deepEqual([current.paid, current.paidNote], [false, 'Refunded (Stripe)'])

      // Giving: opened by an administrator, with funds; amounts and funds are checked.
      assert.equal((await (await endpoint('/community/giving', 'get')(await request('get'))).json()).enabled, false)
      assert.match((await (await connect('put', { portalUrl: 'https://evil.example/login' })).json()).error, /billing\.stripe\.com/)
      const giving = await (await connect('put', { givingEnabled: true, funds: [' Tithes ', 'Missions', 'Tithes', ''], portalUrl: 'https://billing.stripe.com/p/login/test_disposable01' })).json()
      assert.deepEqual([giving.givingEnabled, giving.funds, giving.portalUrl], [true, ['Tithes', 'Missions'], 'https://billing.stripe.com/p/login/test_disposable01'])
      const page = await (await endpoint('/community/giving', 'get')(await request('get'))).json()
      assert.deepEqual([page.enabled, page.funds, page.test, page.portalUrl], [true, ['Tithes', 'Missions'], true, 'https://billing.stripe.com/p/login/test_disposable01'])
      const give = async (body: unknown) => givingCheckoutResponse(await request('post', body), { fetch: stripe })
      assert.equal((await give({ amountCents: 50 })).status, 400)
      assert.equal((await give({ amountCents: 5000, fund: 'Someone else’s fund' })).status, 400)
      const oneTime = await (await give({ amountCents: 10000, fund: 'Missions', email: 'giver@example.invalid' })).json()
      const giftSession = [...sessions.values()].at(-1)!
      assert.equal(oneTime.url, giftSession.url)
      assert.deepEqual([giftSession.params.get('mode'), giftSession.params.get('submit_type'), giftSession.params.get('line_items[0][price_data][unit_amount]'),
        giftSession.params.get('metadata[fund]'), giftSession.params.get('customer_email')], ['payment', 'donate', '10000', 'Missions', 'giver@example.invalid'])
      await give({ amountCents: 2500, frequency: 'monthly', fund: 'Tithes' })
      const monthlySession = [...sessions.values()].at(-1)!
      assert.deepEqual([monthlySession.params.get('mode'), monthlySession.params.get('line_items[0][price_data][recurring][interval]'),
        monthlySession.params.get('subscription_data[metadata][fund]')], ['subscription', 'month', 'Tithes'])

      // A one-time gift is one row, however many times Stripe repeats itself.
      const giftObject = { id: giftSession.id, object: 'checkout.session', mode: 'payment', payment_status: 'paid', amount_total: 10000, currency: 'usd',
        payment_intent: 'pi_gift_1', customer: 'cus_1', customer_details: { name: 'Generous Giver', email: 'giver@example.invalid' }, metadata: { kind: 'gift', fund: 'Missions', frequency: 'one-time' } }
      await notify('checkout.session.completed', giftObject)
      await notify('checkout.session.completed', giftObject)
      // Monthly: one row per month's invoice (Stripe's newer invoice layout), including a failed month.
      const invoice = (id: string, paidAt: number) => ({ id, object: 'invoice', amount_paid: 2500, amount_due: 2500, currency: 'usd', customer: 'cus_2',
        customer_name: 'Monthly Giver', customer_email: 'monthly@example.invalid', status_transitions: { paid_at: paidAt },
        parent: { subscription_details: { subscription: 'sub_1', metadata: { kind: 'gift', fund: 'Tithes', frequency: 'monthly' } } } })
      await notify('invoice.paid', invoice('in_1', 1_800_000_000))
      await notify('invoice.paid', invoice('in_2', 1_802_600_000))
      await notify('invoice.payment_failed', invoice('in_3', 0))
      // Another subscription on the church's Stripe account is not a gift.
      const other = invoice('in_other', 1_800_000_000)
      await notify('invoice.paid', { ...other, parent: { subscription_details: { subscription: 'sub_other', metadata: {} } } })
      // Monthly gifts' Checkout completion is not a gift of its own (its invoice is).
      await notify('checkout.session.completed', { ...giftObject, id: monthlySession.id, mode: 'subscription', payment_intent: null, metadata: { kind: 'gift', fund: 'Tithes', frequency: 'monthly' } })
      const gifts = (await payload.find({ collection: 'gifts', overrideAccess: true, depth: 0, sort: 'createdAt', limit: 20 })).docs
      assert.deepEqual(gifts.map((gift: any) => [gift.frequency, gift.status, gift.amountCents, gift.fund, gift.email, gift.mode]), [
        ['one-time', 'paid', 10000, 'Missions', 'giver@example.invalid', 'test'],
        ['monthly', 'paid', 2500, 'Tithes', 'monthly@example.invalid', 'test'],
        ['monthly', 'paid', 2500, 'Tithes', 'monthly@example.invalid', 'test'],
        ['monthly', 'failed', 2500, 'Tithes', 'monthly@example.invalid', 'test'],
      ])
      assert.equal(gifts[0].amount, '$100.00')
      await notify('charge.refunded', { id: 'ch_2', object: 'charge', payment_intent: 'pi_gift_1', amount: 10000, amount_refunded: 10000 })
      assert.equal((await payload.findByID({ collection: 'gifts', id: gifts[0].id, overrideAccess: true })).status, 'refunded')

      // Only owners and administrators read gifts; test gifts can be deleted, real ones cannot.
      await assert.rejects(payload.find({ collection: 'gifts', overrideAccess: false, user: leader, depth: 0 }), /not allowed/)
      assert.equal((await payload.find({ collection: 'gifts', overrideAccess: false, user: ownerUser, depth: 0 })).totalDocs, 4)
      await pool.query("UPDATE gifts SET mode = 'live' WHERE id = $1", [gifts[1].id])
      await assert.rejects(payload.delete({ collection: 'gifts', id: gifts[1].id, overrideAccess: false, user: ownerUser }))
      await payload.delete({ collection: 'gifts', id: gifts[3].id, overrideAccess: false, user: ownerUser })

      // A revoked key: givers see a plain message; administrators see why in Church settings.
      revoked = true
      const refused = await give({ amountCents: 5000 })
      assert.equal(refused.status, 503)
      assert.doesNotMatch(JSON.stringify(await refused.json()), /rk_|API Key/)
      assert.match((await (await connect('get')).json()).lastError, /refused the saved key/)
      // The sign-up still stands when Stripe is down; the button asks again later.
      const offline = await (await signUp(await request('post', { name: 'Boris', email: 'boris@example.invalid', partySize: 1, answers: {} }, { params: { id: String(event.id) } }))).json()
      assert.deepEqual([offline.status, offline.payment.online, offline.payment.checkoutUrl], ['confirmed', true, null])
      revoked = false

      // Disconnected: "Pay online" disappears, giving closes, notifications are refused.
      const disconnected = await (await connect('delete')).json()
      assert.deepEqual([disconnected.connected, disconnected.givingEnabled], [false, false])
      const afterward = await (await lookup(await request('post', { token }))).json()
      assert.deepEqual([afterward.payment.online, afterward.payment.options.map((option: any) => option.kind)], [false, ['zelle']])
      assert.equal((await (await endpoint('/community/giving', 'get')(await request('get'))).json()).enabled, false)
      assert.equal((await notify('checkout.session.completed', sessionObject())).status, 400)
      assert.ok(calls.every(call => /^(GET|POST) \/v1\/checkout\/sessions/.test(call)), 'only Checkout sessions were used')
    } finally {
      globalThis.fetch = realFetch
      if (payload) await payload.destroy()
      await pool.end()
    }
  })
