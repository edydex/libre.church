import assert from 'node:assert/strict'
import test from 'node:test'
import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { createLocalReq, getPayload, type PayloadRequest } from 'payload'
import config from '../src/payload.config.ts'
import { migrations } from '../src/migrations/index.ts'
import { eventRegistrationEndpoints } from '../src/endpoints/eventRegistration.ts'
import { calendarEndpoints } from '../src/endpoints/calendar.ts'
import { personSummary } from '../src/lib/eventRegistration.ts'
import { assertDisposableLiveDatabase } from './lib/disposableLiveDatabase.ts'

const url = process.env.EVENT_REGISTRATION_TEST_DATABASE_URL

function endpoint(path: string, method: string) {
  const found = eventRegistrationEndpoints.find(item => item.path === path && item.method === method)
  assert.ok(found, `${method} ${path}`)
  return found.handler
}

test('event sign-up: migration, capacity under concurrency, waitlist promotion, private links and organizer export',
  { skip: !url, timeout: 180_000 }, async () => {
    assertDisposableLiveDatabase({ databaseUrl: url, expectedDatabase: 'heritage_event_registration_test',
      expectedMarker: 'heritage-event-registration-test-v1', variableName: 'EVENT_REGISTRATION_TEST_DATABASE_URL' })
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
      const user = async (email: string, role: string) => {
        const created = await payload.create({ collection: 'users', overrideAccess: true, data: { displayName: email, email, password,
          systemRole: 'member', accountProtection: 'email', syncGeneration: 1 } })
        await payload.create({ collection: 'memberships', overrideAccess: true, data: { community: church.id, user: created.id, role, joinedAt: new Date().toISOString() } })
        return created
      }
      const manager = await user('manager@example.invalid', 'leader')
      const member = await user('member@example.invalid', 'member')
      const startsAt = new Date(Date.now() + 7 * 86400000).toISOString()
      const registration = { enabled: true, capacity: 3, waitlist: true, maxPartySize: 3, phone: 'off', priceCents: 1500, currency: 'USD',
        paymentMethods: [{ kind: 'cashapp', handle: '$Disposable' }],
        questions: [{ id: 'size', label: 'T-shirt size', type: 'choice', required: true, options: ['S', 'M'] }] }
      const event = await payload.create({ collection: 'events', overrideAccess: true, data: { community: church.id, title: 'Youth retreat',
        startsAt, timeZone: 'America/Los_Angeles', visibility: 'public', recurrence: 'none', registration } })
      // Recurring events cannot take sign-ups.
      await assert.rejects(payload.update({ collection: 'events', id: event.id, overrideAccess: true, data: { recurrence: 'weekly' } }),
        (error: any) => /do not repeat/.test(JSON.stringify(error.data?.errors ?? [])))

      let ip = 0
      const request = async (body: unknown, headers: Record<string, string> = {}, routeId = event.id) => {
        const req: any = await createLocalReq({}, payload)
        req.headers = new Headers({ 'cf-connecting-ip': `203.0.113.${++ip % 250}`, ...headers })
        req.routeParams = { id: String(routeId) }
        req.url = 'http://localhost/api/test'
        req.user = null
        req.text = async () => typeof body === 'string' ? body : JSON.stringify(body)
        return req as PayloadRequest
      }
      const signUp = endpoint('/community/calendar/events/:id/registration', 'post')
      const form = endpoint('/community/calendar/events/:id/registration', 'get')

      const loaded = await (await form(await request(null))).json()
      assert.equal(loaded.availability.state, 'open')
      assert.equal(loaded.availability.spotsLeft, 3)
      assert.equal(loaded.form.price.amount, '$15.00')
      assert.equal(loaded.form.paymentMethods, undefined)

      const invalid = await signUp(await request({ name: 'No size', email: 'x@example.invalid', answers: {} }))
      assert.equal(invalid.status, 400)
      assert.equal((await invalid.json()).field, 'size')
      const spam = await signUp(await request({ name: 'Bot', email: 'bot@example.invalid', answers: { size: 'S' }, website: 'http://spam' }))
      assert.equal(spam.status, 400)

      // Five people race for three places: exactly three are confirmed.
      const responses = await Promise.all(Array.from({ length: 5 }, async (_, index) =>
        (await signUp(await request({ name: `Racer ${index}`, email: `racer${index}@example.invalid`, partySize: 1, answers: { size: 'M' } }))).json()))
      assert.deepEqual(responses.map(item => item.status).sort(), ['confirmed', 'confirmed', 'confirmed', 'waitlisted', 'waitlisted'])
      const confirmed = responses.find(item => item.status === 'confirmed')
      assert.equal(confirmed.payment.amount, '$15.00')
      assert.equal(confirmed.payment.options[0].url, 'https://cash.app/$Disposable/15.00')
      assert.equal(responses.find(item => item.status === 'waitlisted').payment, null)
      const stored = await pool.query("SELECT status, manage_token_hash FROM event_registrations WHERE event_id = $1", [event.id])
      assert.equal(stored.rowCount, 5)
      assert.ok(stored.rows.every(row => /^[0-9a-f]{64}$/.test(row.manage_token_hash)), 'only token hashes are stored')

      // The private link: look up, then cancel; the oldest waitlisted person moves up.
      const token = new URL(confirmed.manageUrl).hash.slice(1)
      const lookup = endpoint('/community/registrations/lookup', 'post')
      const cancel = endpoint('/community/registrations/cancel', 'post')
      assert.equal((await lookup(await request({ token: 'x'.repeat(43) }))).status, 404)
      const summary = await (await lookup(await request({ token }))).json()
      assert.equal(summary.status, 'confirmed')
      assert.equal(summary.event.title, 'Youth retreat')
      assert.equal((await (await cancel(await request({ token }))).json()).status, 'cancelled')
      const after = await pool.query("SELECT status, count(*)::int AS n FROM event_registrations WHERE event_id = $1 GROUP BY status ORDER BY status", [event.id])
      assert.deepEqual(Object.fromEntries(after.rows.map(row => [row.status, row.n])), { cancelled: 1, confirmed: 3, waitlisted: 1 })
      // Cancelling twice is harmless.
      assert.equal((await (await cancel(await request({ token }))).json()).status, 'cancelled')

      // Members cannot read other people's sign-ups through the REST collection; managers can.
      await assert.rejects(payload.find({ collection: 'event-registrations', overrideAccess: false, user: member }), /not allowed/)
      assert.equal((await payload.find({ collection: 'event-registrations', overrideAccess: false, user: manager })).totalDocs, 5)
      await assert.rejects(payload.create({ collection: 'event-registrations', overrideAccess: false, user: manager,
        data: { community: church.id, event: event.id, name: 'x', email: 'x@example.invalid', partySize: 1 } }))

      // Organizer export requires a manager.
      const csv = endpoint('/community/calendar/events/:id/registrations.csv', 'get')
      assert.equal((await csv(await request(null))).status, 401)
      const memberLogin = await payload.login({ collection: 'users', data: { email: 'member@example.invalid', password } })
      assert.equal((await csv(await request(null, { Authorization: `JWT ${memberLogin.token}` }))).status, 403)
      const login = await payload.login({ collection: 'users', data: { email: 'manager@example.invalid', password } })
      const exported = await csv(await request(null, { Authorization: `JWT ${login.token}` }))
      assert.equal(exported.status, 200)
      const text = await exported.text()
      assert.match(text, /"T-shirt size"/)
      assert.equal(text.trim().split('\r\n').length, 6)

      // A kids camp: questions for each child, family pricing, and organizers adding and fixing sign-ups.
      const camp = await payload.create({ collection: 'events', overrideAccess: true, data: { community: church.id, title: 'Kids camp', startsAt,
        timeZone: 'America/Los_Angeles', visibility: 'public', recurrence: 'none', registration: { enabled: true, maxPartySize: 5, phone: 'off',
          priceCents: 10000, groupPricing: [80, 50, 0], currency: 'USD', paymentMethods: [], paymentInstructions: 'Pay at the office.', questions: [
            { id: 'allergies', label: 'Allergies', type: 'text', required: false, options: [], help: '' },
            { id: 'child', label: 'Child’s name', type: 'text', required: true, options: [], help: '', perPerson: true },
            { id: 'age', label: 'Age', type: 'number', required: true, options: [], help: '', perPerson: true },
            { id: 'gender', label: 'Gender', type: 'choice', required: true, options: ['Boy', 'Girl'], help: '', perPerson: true }] } } })
      const campForm = await (await form(await request(null, {}, camp.id))).json()
      assert.deepEqual(campForm.form.questions.map((question: any) => [question.id, question.perPerson]), [['child', true], ['age', true], ['gender', true], ['allergies', false]], 'saved forms ask section by section: Who’s coming, then Questions')
      const missingAge = await signUp(await request({ name: 'Olga', email: 'olga@example.invalid', partySize: 2, answers: {},
        people: [{ child: 'Mark', age: 9, gender: 'Boy' }, { child: 'Lena', gender: 'Girl' }] }, {}, camp.id))
      assert.equal(missingAge.status, 400)
      assert.deepEqual(await missingAge.json(), { error: 'Person 2: Please answer “Age”.', field: 'people.1.age' })
      const family = await (await signUp(await request({ name: 'Olga', email: 'olga@example.invalid', partySize: 3, answers: { allergies: 'Peanuts' },
        people: [{ child: 'Mark', age: 9, gender: 'Boy' }, { child: 'Lena', age: '7', gender: 'Girl' }, { child: 'Tim', age: 4, gender: 'Boy' }, { child: 'Extra' }] }, {}, camp.id))).json()
      assert.deepEqual([family.status, family.payment.amount], ['confirmed', '$230.00'])
      const familyRow = (await payload.find({ collection: 'event-registrations', overrideAccess: true, depth: 0, where: { email: { equals: 'olga@example.invalid' } } })).docs[0] as any
      assert.deepEqual(familyRow.people.map(personSummary), ['Mark · 9 · Boy', 'Lena · 7 · Girl', 'Tim · 4 · Boy'], 'one entry per person; extras dropped')
      assert.equal(familyRow.amountDueCents, 23000)
      assert.deepEqual((await (await lookup(await request({ token: new URL(family.manageUrl).hash.slice(1) }))).json()).people,
        ['Mark · 9 · Boy', 'Lena · 7 · Girl', 'Tim · 4 · Boy'])

      // Organizers add someone who signed up in person (no email, answers optional), and fix a sign-up.
      const add = endpoint('/community/calendar/events/:id/registrations', 'post')
      const fix = endpoint('/community/registrations/:id', 'patch')
      const managerAuth = { Authorization: `JWT ${login.token}` }
      assert.equal((await add(await request({ name: 'Walk-in' }, {}, camp.id))).status, 401)
      assert.equal((await add(await request({ name: 'Walk-in' }, { Authorization: `JWT ${memberLogin.token}` }, camp.id))).status, 403)
      const walkIn = await add(await request({ name: 'Walk-in family', partySize: 2, people: [{ child: 'Ivan', age: 10, gender: 'Boy' }, {}],
        paid: true, paidNote: 'Cash at the door', sendEmail: true }, managerAuth, camp.id))
      assert.equal(walkIn.status, 201)
      const added = (await walkIn.json()) as any
      assert.deepEqual([added.registration.email ?? null, added.registration.status, added.registration.paid, added.registration.paidNote,
        added.registration.amountDueCents, added.emailSent], [null, 'confirmed', true, 'Cash at the door', 18000, false])
      const changed = (await (await fix(await request({ name: 'Olga Petrova', email: 'olga@example.invalid', partySize: 4, answers: { allergies: 'Peanuts' },
        people: [{ child: 'Mark', age: 9, gender: 'Boy' }, { child: 'Lena', age: 7, gender: 'Girl' }, { child: 'Tim', age: 4, gender: 'Boy' }, { child: 'Baby', age: 1, gender: 'Girl' }] },
        managerAuth, familyRow.id))).json()) as any
      assert.deepEqual([changed.registration.name, changed.registration.partySize, changed.registration.amountDueCents, changed.registration.people.length],
        ['Olga Petrova', 4, 23000, 4], 'the fourth child is free')
      assert.equal((await fix(await request({ name: 'x' }, { Authorization: `JWT ${memberLogin.token}` }, familyRow.id))).status, 403)
      assert.equal((await fix(await request({ name: 'x', email: 'not-an-email' }, managerAuth, familyRow.id))).status, 400)

      // The roster: one row per child, with their sign-up's details; the sign-ups sheet lists each child too.
      const rosterRequest = await request(null, managerAuth, camp.id)
      ;(rosterRequest as any).url = 'http://localhost/api/community/calendar/events/x/registrations.csv?view=people'
      const roster = await csv(rosterRequest)
      assert.match(roster.headers.get('content-disposition') || '', /roster\.csv/)
      const rosterLines = (await roster.text()).trim().split('\r\n')
      assert.equal(rosterLines.length, 1 + 4 + 2)
      assert.match(rosterLines[0], /"Reference","Person","Child’s name","Age","Gender","Status","Paid","Signed up by","Email","Phone","Allergies"/)
      assert.match(rosterLines[4], /"4","Baby","1","Girl","confirmed","No","Olga Petrova","olga@example\.invalid","","Peanuts"/)
      assert.match(rosterLines[6], /"2","","","","confirmed","Yes","Walk-in family","",""/)
      assert.match(await (await csv(await request(null, managerAuth, camp.id))).text(), /"Mark; Lena; Tim; Baby"/)

      // One way to sign up: turning on the church's form drops a Zeffy link, and an event saved with both
      // (before this rule) shows the church's form, not Zeffy.
      const both = await payload.create({ collection: 'events', overrideAccess: true, data: { community: church.id, title: 'New Year', startsAt,
        timeZone: 'America/Los_Angeles', visibility: 'public', recurrence: 'none', zeffyUrl: 'https://www.zeffy.com/en-US/ticketing/new-year',
        registration: { enabled: true } } })
      assert.equal(both.zeffyUrl ?? null, null)
      await pool.query("UPDATE events SET zeffy_url = 'https://www.zeffy.com/en-US/ticketing/new-year' WHERE id = $1", [both.id])
      const eventPage = calendarEndpoints.find(item => item.path === '/community/calendar/events/:id')!.handler
      assert.equal((await (await eventPage(await request(null, {}, both.id))).json()).event.zeffyUrl, null)
      await pool.query("UPDATE events SET registration = jsonb_set(registration, '{enabled}', 'false') WHERE id = $1", [both.id])
      assert.match((await (await eventPage(await request(null, {}, both.id))).json()).event.zeffyUrl, /^https:\/\/www\.zeffy\.com\/.*ticketing\/new-year$/, 'without the church form, the Zeffy form shows')
      const renamed = await payload.update({ collection: 'events', id: both.id, overrideAccess: true, data: { registration: { enabled: true } } })
      assert.equal(renamed.zeffyUrl ?? null, null, 'switching to the church form clears the stored link')

      // A page theme: shown for the event (nothing private in it).
      const wintry = await payload.create({ collection: 'events', overrideAccess: true, data: { community: church.id, title: 'Winter retreat', startsAt,
        timeZone: 'America/Los_Angeles', visibility: 'public', recurrence: 'none', coverPreset: 'winter', coverStyle: 'above' } })
      const wintryPage = (await (await eventPage(await request(null, {}, wintry.id))).json()).event
      // The theme is the page's background, sent on its own; the cover is only an uploaded picture.
      assert.deepEqual([wintryPage.theme, wintryPage.themeImage, wintryPage.coverImage, wintryPage.coverStyle],
        ['winter', 'http://127.0.0.1:3000/covers/winter.svg', null, 'above'])
      await assert.rejects(payload.update({ collection: 'events', id: wintry.id, overrideAccess: true, data: { coverPreset: '../secret' } }))

      // Organizers delete a sign-up for good; members cannot.
      await assert.rejects(payload.delete({ collection: 'event-registrations', id: added.registration.id, overrideAccess: false, user: member }))
      await payload.delete({ collection: 'event-registrations', id: added.registration.id, overrideAccess: false, user: manager })
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM event_registrations WHERE id = $1', [added.registration.id])).rows[0].n, 0)

      // A conference: guests from other churches see Stay; the church's own people see Payment, members at their own price.
      const conference = await payload.create({ collection: 'events', overrideAccess: true, data: { community: church.id, title: 'Conference', startsAt,
        timeZone: 'America/Los_Angeles', visibility: 'public', recurrence: 'none', registration: { enabled: true, maxPartySize: 4, phone: 'off',
          priceCents: 4000, groupPricing: [50], currency: 'USD', paymentMethods: [], paymentInstructions: 'Pay at the office.',
          translations: { ru: { paymentInstructions: 'Оплата в офисе.' } },
          priceBy: { question: 'from', prices: [{ answer: 'Member', priceCents: 3000 }] },
          sections: [{ id: 'about', kind: 'about', title: '' }, { id: 'people', kind: 'people', title: '' },
            { id: 'stay', kind: 'stay', title: '', showIf: { question: 'from', answers: ['Visiting'] } },
            { id: 'payment', kind: 'payment', title: '', showIf: { question: 'from', answers: ['Member', 'Attend'] } }],
          questions: [
            { id: 'from', section: 'about', label: 'Are you from our church?', type: 'choice', required: true, options: ['Member', 'Attend', 'Visiting'], help: '',
              translations: { ru: { label: 'Вы из нашей церкви?', options: { Visiting: 'В гостях' } } } },
            { id: 'lodging', section: 'stay', label: 'Will you need lodging?', type: 'choice', required: true, options: ['Yes', 'No'], help: '' }] } } })
      const conferenceForm = (await (await form(await request(null, {}, conference.id))).json()).form
      assert.deepEqual(conferenceForm.sections.map((section: any) => [section.id, section.showIf?.answers ?? null]),
        [['about', null], ['people', null], ['stay', ['Visiting']], ['payment', ['Member', 'Attend']]])
      assert.deepEqual(conferenceForm.price.byAnswer.prices.map((price: any) => [price.answer, price.people.map((step: any) => step.cents)]), [['Member', [3000, 1500]]])
      assert.deepEqual([conferenceForm.language, conferenceForm.questions[0].translations], ['en', { ru: { label: 'Вы из нашей церкви?', options: { Visiting: 'В гостях' } } }],
        'the organizer’s Russian text reaches the form')
      const guestMissing = await signUp(await request({ name: 'Guest', email: 'guest@example.invalid', partySize: 1, answers: { from: 'Visiting' } }, {}, conference.id))
      assert.deepEqual([guestMissing.status, (await guestMissing.json()).field], [400, 'lodging'], 'Stay is asked of guests')
      const guest = await (await signUp(await request({ name: 'Guest', email: 'guest@example.invalid', partySize: 2, answers: { from: 'Visiting', lodging: 'Yes' } }, {}, conference.id))).json()
      assert.equal(guest.payment, null, 'guests don’t see Payment, so nothing is due')
      const ours = await (await signUp(await request({ name: 'Member family', email: 'family@example.invalid', partySize: 2, answers: { from: 'Member', lodging: 'Yes' } }, {}, conference.id))).json()
      assert.equal(ours.payment.amount, '$45.00', 'the member price, with family pricing')
      assert.equal(ours.payment.instructions, 'Pay at the office.')
      const attender = await (await signUp(await request({ name: 'Attender', email: 'attender@example.invalid', partySize: 1, answers: { from: 'Attend' }, language: 'ru' }, {}, conference.id))).json()
      assert.equal(attender.payment.amount, '$40.00', 'everyone else pays the main price')
      assert.equal(attender.payment.instructions, 'Оплата в офисе.', 'someone signing up in Russian sees the Russian instructions')
      const conferenceRows = (await pool.query('SELECT name, amount_due_cents::int AS amount_due_cents, answers FROM event_registrations WHERE event_id = $1 ORDER BY id', [conference.id])).rows
      assert.deepEqual(conferenceRows.map(row => [row.name, row.amount_due_cents, row.answers.map((answer: any) => answer.id)]),
        [['Guest', null, ['from', 'lodging']], ['Member family', 4500, ['from']], ['Attender', 4000, ['from']]], 'Stay answers are kept only where Stay was asked')
      await assert.rejects(payload.update({ collection: 'events', id: conference.id, overrideAccess: true, data: { registration: {
        ...conference.registration, sections: [{ id: 'about', kind: 'about', title: '', showIf: { question: 'from', answers: ['Member'] } }] } } }), /always shown/)

      // Members-only events are hidden from anonymous visitors.
      const privateEvent = await payload.create({ collection: 'events', overrideAccess: true, data: { community: church.id, title: 'Leaders dinner',
        startsAt, timeZone: 'America/Los_Angeles', visibility: 'members', recurrence: 'none', registration: { enabled: true } } })
      assert.equal((await form(await request(null, {}, privateEvent.id))).status, 404)
      assert.equal((await form(await request(null, { Authorization: `JWT ${memberLogin.token}` }, privateEvent.id))).status, 200)
    } finally {
      if (payload) await payload.destroy()
      await pool.end()
    }
  })
