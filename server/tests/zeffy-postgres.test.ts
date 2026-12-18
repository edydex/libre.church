import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'
import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { createLocalReq, getPayload, type PayloadRequest } from 'payload'
import config from '../src/payload.config.ts'
import { migrations } from '../src/migrations/index.ts'
import { calendarEndpoints } from '../src/endpoints/calendar.ts'
import { eventRegistrationEndpoints } from '../src/endpoints/eventRegistration.ts'
import { zeffyCampaignResponse, zeffyCampaignsResponse, zeffyConnectionResponse, zeffyImportResponse, zeffyWebhookResponse } from '../src/endpoints/zeffy.ts'
import { ZEFFY_NOTES, type ZeffyPayment } from '../src/lib/zeffy.ts'
import { assertDisposableLiveDatabase } from './lib/disposableLiveDatabase.ts'

const url = process.env.ZEFFY_TEST_DATABASE_URL
const API_KEY = 'zeffy_test_key_0123456789abcdef'
const SECRET = 'whsec_disposable_signing_secret_0123'

test('Zeffy: a church connects once, each Zeffy order lands in the event’s Sign-ups, and cash orders wait for a manager',
  { skip: !url, timeout: 240_000 }, async () => {
    assertDisposableLiveDatabase({ databaseUrl: url, expectedDatabase: 'heritage_zeffy_test',
      expectedMarker: 'heritage-zeffy-test-v1', variableName: 'ZEFFY_TEST_DATABASE_URL' })
    const pool = new Pool({ connectionString: url })
    const db = drizzle(pool)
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
      await account('owner@example.invalid', 'owner')
      const leader = await account('leader@example.invalid', 'leader')
      await account('member@example.invalid', 'member')
      const login = async (email: string) => ({ Authorization: `JWT ${(await payload.login({ collection: 'users', data: { email, password } })).token}` })

      // A pretend Zeffy API: campaigns, and payments whose state the test changes between notifications.
      const payments = new Map<string, ZeffyPayment>()
      let zeffyDown = false
      const calls: string[] = []
      const zeffy: typeof fetch = async (input, init) => {
        const address = new URL(String(input))
        calls.push(address.pathname + address.search)
        if (zeffyDown) throw new TypeError('fetch failed')
        if ((init?.headers as Record<string, string>)?.Authorization !== `Bearer ${API_KEY}`) return Response.json({ error: { code: 'invalid_api_key' } }, { status: 401 })
        const path = address.pathname.replace('/api/v1', '')
        if (path === '/campaigns') return Response.json({ object: 'list', has_more: false, next_cursor: null, data: [
          { id: 'camp-retreat', title: 'Youth retreat 2027', url: 'https://zeffy.com/en-US/ticketing/youth-retreat-2027', type: 'ticketing', created: 2 },
          { id: 'camp-gift', title: 'Building fund', url: 'https://zeffy.com/en-US/donation-form/building-fund', type: 'donation_form', created: 1 },
        ] })
        if (path === '/campaigns/camp-retreat') return Response.json({ id: 'camp-retreat', title: 'Youth retreat 2027', url: 'https://zeffy.com/en-US/ticketing/youth-retreat-2027',
          currency: 'usd', rates: [{ id: 'adult', title: 'Adult', amount: 15000, currency: 'usd', is_add_on: false }, { id: 'cash', title: 'Pay cash at church', amount: 0, currency: 'usd', is_add_on: false },
            { id: 'tshirt', title: 'T-shirt', amount: 2000, currency: 'usd', is_add_on: true }] })
        if (path === '/campaigns/camp-gift') return Response.json({ id: 'camp-gift', title: 'Building fund', url: 'https://zeffy.com/en-US/donation-form/building-fund', rates: [] })
        if (path === '/payments') {
          // Two per page, so the import has to follow Zeffy's cursor; one listed order lacks its tickets.
          const all = [...payments.values()].filter(item => item.campaign_id === address.searchParams.get('campaign'))
          const after = address.searchParams.get('starting_after')
          const start = after ? all.findIndex(item => item.id === after) + 1 : 0
          const data = all.slice(start, start + 2).map(item => item.id === 'pay-early' ? { ...item, items: undefined } : item)
          return Response.json({ object: 'list', data, has_more: start + 2 < all.length, next_cursor: data.at(-1)?.id ?? null })
        }
        const payment = payments.get(path.replace('/payments/', ''))
        if (path.startsWith('/payments/') && payment) return Response.json(payment)
        return Response.json({ error: { code: 'resource_not_found' } }, { status: 404 })
      }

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
      const connect = async (method: string, body?: unknown, headers: Record<string, string> = owner) => zeffyConnectionResponse(await request(method, body, { headers }), { fetch: zeffy })

      // Only the church owner or an admin sees or changes the connection.
      assert.equal((await connect('get', undefined, {})).status, 401)
      assert.equal((await connect('get', undefined, await login('member@example.invalid'))).status, 403)
      assert.equal((await connect('get', undefined, await login('leader@example.invalid'))).status, 403)
      const empty = await (await connect('get')).json()
      assert.deepEqual([empty.webhookUrl, empty.apiKey, empty.webhookSecret], ['http://127.0.0.1:3000/api/community/zeffy/webhook', null, null])

      // A wrong key or secret is refused before it is stored.
      const refused = await connect('put', { apiKey: 'zeffy_wrong_key_0123456789' })
      assert.equal(refused.status, 400)
      assert.match((await refused.json()).error, /refused this API key/)
      assert.equal((await connect('put', { webhookSecret: 'not-a-secret' })).status, 400)
      const saved = await (await connect('put', { apiKey: `  ${API_KEY} `, webhookSecret: SECRET })).json()
      assert.deepEqual([saved.apiKey, saved.webhookSecret], ['…cdef', '…0123'])
      const stored = (await pool.query('SELECT zeffy_api_key, zeffy_webhook_secret FROM communities WHERE id = $1', [church.id])).rows[0]
      assert.doesNotMatch(JSON.stringify(stored), /zeffy_test_key|disposable_signing/, 'stored encrypted')
      const publicChurch = await payload.findByID({ collection: 'communities', id: church.id, overrideAccess: false, user: null })
      assert.equal('zeffyApiKey' in publicChurch || 'zeffyWebhookSecret' in publicChurch, false, 'never in the public church API')

      // Leaders can list the church's Zeffy forms and a form's ticket types to set up an event.
      const leaderHeaders = await login('leader@example.invalid')
      const list = await (await zeffyCampaignsResponse(await request('get', undefined, { headers: leaderHeaders }), { fetch: zeffy })).json()
      assert.deepEqual(list.campaigns.map((campaign: any) => [campaign.title, campaign.url]), [
        ['Youth retreat 2027', 'https://www.zeffy.com/en-US/ticketing/youth-retreat-2027'], ['Building fund', 'https://www.zeffy.com/en-US/donation-form/building-fund']])
      const rates = await (await zeffyCampaignResponse(await request('get', undefined, { headers: leaderHeaders, params: { id: 'camp-retreat' } }), { fetch: zeffy })).json()
      assert.deepEqual(rates.rates.map((rate: any) => [rate.id, rate.addOn]), [['adult', false], ['cash', false], ['tshirt', true]])
      assert.equal((await zeffyCampaignsResponse(await request('get', undefined, { headers: await login('member@example.invalid') }), { fetch: zeffy })).status, 403)

      // The event keeps a clean Zeffy link even when the whole embed code was pasted; the campaign is found on the first order.
      // No cash ticket types are chosen: the free "Pay cash at church" type counts as cash until someone chooses.
      const event = await payload.create({ collection: 'events', overrideAccess: false, user: leader, data: { community: church.id, title: 'Youth retreat',
        startsAt: '2027-05-06T17:00:00.000Z', endsAt: '2027-05-09T19:00:00.000Z', timeZone: 'America/Los_Angeles', visibility: 'public',
        zeffyUrl: '<div data-zeffy-embed data-form-url="/embed/ticketing/youth-retreat-2027"></div>' } })
      assert.equal(event.zeffyCashRateIds ?? null, null)
      assert.equal(event.zeffyUrl, 'https://www.zeffy.com/ticketing/youth-retreat-2027')
      await assert.rejects(payload.create({ collection: 'events', overrideAccess: false, user: leader, data: { community: church.id, title: 'Bad',
        startsAt: '2027-05-06T17:00:00.000Z', timeZone: 'UTC', zeffyUrl: 'https://evil.example/ticketing/x' } }), /Zeffy sign-up and payment form/)
      const eventPage = calendarEndpoints.find(item => item.path === '/community/calendar/events/:id')!.handler
      const visitor = await (await eventPage(await request('get', undefined, { params: { id: String(event.id) } }))).json()
      assert.equal(visitor.event.zeffyUrl, 'https://www.zeffy.com/ticketing/youth-retreat-2027')
      assert.doesNotMatch(JSON.stringify(visitor), /cash|camp-retreat|zeffyCampaignId/, 'visitors see the link only')

      // Notifications: signed with the church's secret over the exact bytes, fresh, or refused.
      let now = Date.now()
      let eventNumber = 0
      const notify = async (type: string, payment: ZeffyPayment | { id: string }, options: { secret?: string; at?: number; raw?: string } = {}) => {
        const body = options.raw ?? JSON.stringify({ id: `evt-${++eventNumber}`, type, version: 1, dispatchedAt: new Date(now).toISOString(), data: payment })
        const t = Math.floor((options.at ?? now) / 1000)
        const signature = `t=${t},v1=${createHmac('sha256', options.secret ?? SECRET).update(`${t}.${body}`).digest('hex')}`
        return zeffyWebhookResponse(await request('post', body, { headers: { 'zeffy-signature': signature, 'content-type': 'application/json' } }), { fetch: zeffy, now: () => now })
      }
      const rows = async () => (await payload.find({ collection: 'event-registrations', overrideAccess: true, depth: 0, limit: 100, sort: 'createdAt',
        where: { event: { equals: event.id } } })).docs as any[]
      const order = (id: string, patch: Partial<ZeffyPayment> = {}): ZeffyPayment => ({ id, object: 'payment', amount: 30000, currency: 'usd', status: 'succeeded',
        type: 'online', refund_status: 'none', refunds: [], campaign_id: 'camp-retreat', payment_method: { type: 'card', brand: 'visa', last4: '4242' },
        buyer: { email: 'anna@example.invalid', first_name: 'Anna', last_name: 'Smirnova' }, buyer_questions: [],
        items: [{ type: 'ticket', amount: 15000, rate_id: 'adult', rate_title: 'Adult', questions: [{ question: 'Name', type: 'name', answer: 'Anna Smirnova' }] },
          { type: 'ticket', amount: 15000, rate_id: 'adult', rate_title: 'Adult', questions: [{ question: 'Name', type: 'name', answer: 'Ivan Smirnov' }] },
          { type: 'ticket', amount: 2000, rate_id: 'tshirt', rate_title: 'T-shirt', questions: [] }], ...patch })

      payments.set('pay-card', order('pay-card', { status: 'pending' }))
      assert.equal((await notify('payment.created', payments.get('pay-card')!, { secret: 'whsec_someone_else_entirely' })).status, 400)
      assert.equal((await notify('payment.created', payments.get('pay-card')!, { at: now - 10 * 60 * 1000 })).status, 400, 'stale')
      const unsigned = await zeffyWebhookResponse(await request('post', JSON.stringify({ type: 'payment.created', data: { id: 'pay-card' } })), { fetch: zeffy })
      assert.equal(unsigned.status, 400)
      assert.equal((await rows()).length, 0)

      // A card order: in while processing, then paid; repeats and simultaneous deliveries never duplicate it.
      assert.equal((await notify('payment.created', payments.get('pay-card')!)).status, 200)
      let [card] = await rows()
      assert.deepEqual([card.name, card.email, card.partySize, card.paid, card.paidNote, card.status, card.amountDueCents],
        ['Anna Smirnova', 'anna@example.invalid', 2, false, ZEFFY_NOTES.pending, 'confirmed', 30000])
      assert.equal(card.answers.find((answer: any) => answer.id === 'zeffy-attendees').value, 'Anna Smirnova (Adult); Ivan Smirnov (Adult)')
      assert.equal((await payload.findByID({ collection: 'events', id: event.id, overrideAccess: true })).zeffyCampaignId, 'camp-retreat', 'matched by the pasted link')
      payments.set('pay-card', order('pay-card'))
      await notify('payment.completed', payments.get('pay-card')!)
      await notify('payment.completed', payments.get('pay-card')!)
      card = (await rows())[0]
      assert.deepEqual([(await rows()).length, card.paid, card.paidNote], [1, true, ZEFFY_NOTES.card])
      payments.set('pay-race', order('pay-race', { buyer: { email: 'race@example.invalid', first_name: 'Petr', last_name: 'R' } }))
      await Promise.all([notify('payment.created', payments.get('pay-race')!), notify('payment.completed', payments.get('pay-race')!)])
      assert.equal((await rows()).filter(row => row.email === 'race@example.invalid').length, 1)

      // A cash order waits for a manager; Zeffy never un-ticks Paid or overwrites a typed note.
      payments.set('pay-cash', order('pay-cash', { amount: 0, payment_method: null, buyer: { email: 'oleg@example.invalid', first_name: 'Oleg', last_name: 'K' },
        items: [{ type: 'ticket', amount: 0, rate_id: 'cash', rate_title: 'Pay cash at church', questions: [{ question: 'Name', type: 'name', answer: 'Oleg K' }] }] }))
      await notify('payment.created', payments.get('pay-cash')!)
      let cash = (await rows()).find(row => row.email === 'oleg@example.invalid')
      assert.deepEqual([cash.paid, cash.paidNote, cash.amountDueCents], [false, ZEFFY_NOTES.cash, null])
      await payload.update({ collection: 'event-registrations', id: cash.id, overrideAccess: false, user: leader, data: { paid: true } })
      await notify('payment.updated', { id: 'pay-cash' })
      cash = (await rows()).find(row => row.email === 'oleg@example.invalid')
      assert.deepEqual([cash.paid, cash.paidNote], [true, ZEFFY_NOTES.cash])
      await payload.update({ collection: 'event-registrations', id: cash.id, overrideAccess: false, user: leader, data: { paidNote: 'Brought $150 cash on Sunday' } })
      await notify('payment.updated', { id: 'pay-cash' })
      assert.equal((await rows()).find(row => row.email === 'oleg@example.invalid').paidNote, 'Brought $150 cash on Sunday')
      // Once a manager saves "none of them", that choice stands: the same free type is just free.
      const none = await payload.update({ collection: 'events', id: event.id, overrideAccess: false, user: leader, data: { zeffyCashRateIds: [] } })
      assert.deepEqual(none.zeffyCashRateIds, [])
      payments.set('pay-cash-2', order('pay-cash-2', { amount: 0, payment_method: null, buyer: { email: 'vera@example.invalid', first_name: 'Vera', last_name: 'P' },
        items: [{ type: 'ticket', amount: 0, rate_id: 'cash', rate_title: 'Pay cash at church' }] }))
      await notify('payment.created', payments.get('pay-cash-2')!)
      const chosenNone = (await rows()).find(row => row.email === 'vera@example.invalid')
      assert.deepEqual([chosenNone.paid, chosenNone.paidNote], [false, ZEFFY_NOTES.free])
      await payload.update({ collection: 'events', id: event.id, overrideAccess: false, user: leader, data: { zeffyCashRateIds: ['cash'] } })
      const forged = await payload.update({ collection: 'event-registrations', id: cash.id, overrideAccess: false, user: leader, data: { zeffyPaymentId: 'forged' } })
      assert.equal(forged.zeffyPaymentId, 'pay-cash', 'managers cannot rewrite the Zeffy order id')

      // Refunded in full or deleted on Zeffy: the sign-up is cancelled. Orders for other forms are ignored.
      payments.set('pay-card', order('pay-card', { refund_status: 'full', refunds: [{ amount: 30000, status: 'succeeded' }] }))
      await notify('payment.updated', { id: 'pay-card' })
      card = (await rows()).find(row => row.email === 'anna@example.invalid')
      assert.deepEqual([card.status, card.paid, card.paidNote], ['cancelled', false, ZEFFY_NOTES.refunded], 'money returned, so no longer paid')
      payments.delete('pay-race')
      await notify('payment.deleted', { id: 'pay-race' })
      assert.equal((await rows()).find(row => row.email === 'race@example.invalid').status, 'cancelled')
      payments.set('pay-gift', order('pay-gift', { campaign_id: 'camp-gift', items: [{ type: 'donation', amount: 5000 }] }))
      const gift = await notify('payment.completed', payments.get('pay-gift')!)
      assert.deepEqual([gift.status, (await gift.json()).ignored], [200, 'No event uses this Zeffy form.'])
      assert.equal((await notify('contact.created', { id: 'c-1' })).status, 200)

      // The spreadsheet carries the Zeffy details as columns.
      const csv = eventRegistrationEndpoints.find(item => item.path === '/community/calendar/events/:id/registrations.csv')!.handler
      const sheet = await (await csv(await request('get', undefined, { headers: owner, params: { id: String(event.id) } }))).text()
      assert.match(sheet, /Tickets/)
      assert.match(sheet, /Anna Smirnova \(Adult\); Ivan Smirnov \(Adult\)/)

      // When Zeffy cannot be reached, Zeffy is asked to retry and the church sees why.
      zeffyDown = true
      payments.set('pay-late', order('pay-late', { buyer: { email: 'late@example.invalid', first_name: 'Late', last_name: 'Buyer' } }))
      assert.equal((await notify('payment.completed', payments.get('pay-late')!)).status, 503)
      assert.match((await (await connect('get')).json()).lastError, /could not be reached/)
      zeffyDown = false
      assert.equal((await notify('payment.completed', payments.get('pay-late')!)).status, 200)
      const status = await (await connect('get')).json()
      assert.equal(status.lastError, null)
      assert.ok(status.lastEventAt)
      assert.equal((await rows()).filter(row => row.email === 'late@example.invalid').length, 1)

      // An order placed before Zeffy was connected never sends a notification: managers bring it in from Zeffy.
      payments.set('pay-early', order('pay-early', { buyer: { email: 'early@example.invalid', first_name: 'Early', last_name: 'Bird' } }))
      const importFor = async (eventId: number, headers: Record<string, string>) => zeffyImportResponse(await request('post', undefined, { headers, params: { id: String(eventId) } }), { fetch: zeffy })
      assert.equal((await importFor(event.id, {})).status, 401)
      assert.equal((await importFor(event.id, await login('member@example.invalid'))).status, 403)
      assert.equal((await importFor(999999, leaderHeaders)).status, 404)
      const before = (await rows()).length
      const first = await (await importFor(event.id, leaderHeaders)).json()
      const known = [...payments.values()].filter(item => item.campaign_id === 'camp-retreat').length
      assert.deepEqual([first.created, first.total, first.created + first.updated + first.skipped, first.complete], [1, known, known, true])
      const early = (await rows()).find(row => row.email === 'early@example.invalid')
      assert.deepEqual([early.paid, early.paidNote, early.zeffyPaymentId], [true, ZEFFY_NOTES.card, 'pay-early'])
      assert.equal((await rows()).length, before + 1)
      const again = await (await importFor(event.id, leaderHeaders)).json()
      assert.deepEqual([again.created, again.updated], [0, first.updated + 1], 'repeating adds nothing twice')
      assert.equal((await rows()).length, before + 1)
      // A link that is not one of the church's forms, and an event without a form, are explained.
      const stranger = await payload.create({ collection: 'events', overrideAccess: false, user: leader, data: { community: church.id, title: 'Picnic',
        startsAt: '2027-06-06T17:00:00.000Z', timeZone: 'America/Los_Angeles', zeffyUrl: 'https://www.zeffy.com/en-US/ticketing/someone-elses-picnic' } })
      const strangerResult = await importFor(stranger.id, leaderHeaders)
      assert.equal(strangerResult.status, 404)
      assert.match((await strangerResult.json()).error, /not one of the church’s Zeffy forms/)
      const plain = await payload.create({ collection: 'events', overrideAccess: false, user: leader, data: { community: church.id, title: 'Prayer',
        startsAt: '2027-06-07T17:00:00.000Z', timeZone: 'America/Los_Angeles' } })
      assert.equal((await importFor(plain.id, leaderHeaders)).status, 400)

      // Disconnected: notifications are refused (Zeffy retries for three days) and nothing changes.
      const beforeDisconnect = (await rows()).length
      await connect('delete')
      assert.equal((await notify('payment.completed', payments.get('pay-late')!)).status, 503)
      assert.equal((await rows()).length, beforeDisconnect)
      assert.equal((await importFor(event.id, leaderHeaders)).status, 409, 'nothing to ask Zeffy with')

      // Removing the form from the event forgets its campaign and cash ticket types.
      const cleared = await payload.update({ collection: 'events', id: event.id, overrideAccess: false, user: leader, data: { zeffyUrl: '' } })
      assert.deepEqual([cleared.zeffyUrl, cleared.zeffyCampaignId, cleared.zeffyCashRateIds], [null, null, null])
      assert.ok(calls.every(call => call.startsWith('/api/v1/')), 'only the Zeffy API was called')
    } finally {
      if (payload) await payload.destroy()
      await pool.end()
    }
  })
