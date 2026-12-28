import assert from 'node:assert/strict'
import test from 'node:test'
import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { createLocalReq, getPayload, type PayloadRequest } from 'payload'
import config from '../src/payload.config.ts'
import { migrations } from '../src/migrations/index.ts'
import { eventManageEndpoints } from '../src/endpoints/eventManage.ts'
import { eventRegistrationEndpoints } from '../src/endpoints/eventRegistration.ts'
import { calendarEndpoints } from '../src/endpoints/calendar.ts'
import { emptyForm } from '../packages/calendar-ui/formEditing.js'
import { assertDisposableLiveDatabase } from './lib/disposableLiveDatabase.ts'

const url = process.env.EVENT_REGISTRATION_TEST_DATABASE_URL

function endpoint(path: string, method: string) {
  const found = [...eventManageEndpoints, ...eventRegistrationEndpoints, ...calendarEndpoints].find(item => item.path === path && item.method === method)
  assert.ok(found, `${method} ${path}`)
  return found.handler
}

test('event organizers: "Events" without "All sign-ups" sees only the sign-ups of events they organize',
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
      const tokens = new Map<string, string>()
      const person = async (name: string, role: string, permissions?: string[] | null) => {
        const email = `${name.toLowerCase()}@example.invalid`
        const user = await payload.create({ collection: 'users', overrideAccess: true, data: { displayName: name, email, password,
          systemRole: 'member', accountProtection: 'email', syncGeneration: 1 } })
        await payload.create({ collection: 'memberships', overrideAccess: true, data: { community: church.id, user: user.id, role,
          ...(permissions === undefined ? {} : { permissions }), joinedAt: new Date().toISOString() } })
        // Joining the church puts a person in the directory.
        const listed = (await payload.find({ collection: 'people', overrideAccess: true, depth: 0, where: { user: { equals: user.id } } })).docs[0]
        const entry = listed ? await payload.update({ collection: 'people', id: listed.id, overrideAccess: true, data: { firstName: name, lastName: '' } })
          : await payload.create({ collection: 'people', overrideAccess: true, data: { community: church.id, firstName: name, user: user.id } })
        tokens.set(name, (await payload.login({ collection: 'users', data: { email, password } })).token)
        return { user, person: entry }
      }

      // Someone who ticked "Events" before sign-ups had their own checkbox keeps every sign-up list.
      const legacy = await person('Legacy', 'leader', ['events'])
      await migrations.find(item => item.name === '20261215_120000_event_organizers')!.up({ db } as never)
      const legacyPermissions = (await pool.query('SELECT permissions FROM memberships WHERE user_id = $1', [legacy.user.id])).rows[0].permissions
      assert.deepEqual(legacyPermissions, ['events', 'signups'])

      await person('Admin', 'admin')
      const planner = await person('Planner', 'leader', ['events'])
      const helper = await person('Helper', 'member')
      await person('Outsider', 'member')
      const registrar = await person('Registrar', 'leader', ['signups'])

      let ip = 0
      const call = async (path: string, method: string, who: string | null, body: unknown = null, params: Record<string, string> = {}, query = '') => {
        const req: any = await createLocalReq({}, payload)
        req.headers = new Headers({ 'cf-connecting-ip': `203.0.113.${++ip % 250}`, ...(who ? { Authorization: `JWT ${tokens.get(who)}` } : {}) })
        req.routeParams = params
        req.url = `http://localhost/api/test${query}`
        // Payload authenticates before a custom endpoint runs; the endpoint reads the same user.
        req.user = who ? (await payload.auth({ headers: req.headers })).user : null
        req.json = async () => body
        req.text = async () => JSON.stringify(body)
        return endpoint(path, method)(req as PayloadRequest)
      }

      // The youth planner adds the retreat from the app, and organizes it.
      const added = await call('/community/manage/events', 'post', 'Planner', { title: 'Youth retreat', starts: '2027-03-05T18:00', ends: '2027-03-07T12:00',
        location: 'Camp', visibility: 'members', signup: { enabled: true, capacity: 40 } })
      assert.equal(added.status, 201, JSON.stringify(await added.clone().json()))
      const youth = (await added.json()).event
      assert.equal(youth.starts, '2027-03-05T18:00')
      assert.equal(youth.signup.enabled, true)
      assert.equal(youth.signup.capacity, 40)
      const stored = await payload.findByID({ collection: 'events', id: youth.id, overrideAccess: true, depth: 0 })
      assert.equal(stored.startsAt, '2027-03-06T02:00:00.000Z', 'six in the evening in Los Angeles')
      assert.deepEqual(stored.organizers.map((row: any) => [row.person, row.role]), [[planner.person.id, 'organizer']])
      assert.equal((await call('/community/manage/events', 'post', 'Helper', { title: 'Mine', starts: '2027-03-05T18:00' })).status, 403, 'adding needs Events')

      // The kids camp is someone else's.
      const camp = await payload.create({ collection: 'events', overrideAccess: true, data: { community: church.id, title: 'Kids camp',
        startsAt: '2027-07-01T16:00:00.000Z', timeZone: 'America/Los_Angeles', visibility: 'public', recurrence: 'none',
        registration: { enabled: true, questions: [{ id: 'allergy', label: 'Allergies', type: 'text', required: false, options: [] }] } } })
      const signup = (event: number, name: string) => payload.create({ collection: 'event-registrations', overrideAccess: true, data: {
        community: church.id, event, name, email: `${name.toLowerCase()}@example.invalid`, partySize: 1, status: 'confirmed',
        answers: [{ id: 'allergy', label: 'Allergies', value: 'Peanuts' }] } })
      await payload.update({ collection: 'events', id: youth.id, overrideAccess: true, data: { registration: { ...(stored.registration as object),
        questions: [{ id: 'allergy', label: 'Allergies', type: 'text', required: false, options: [] }] } } })
      const youthSignup = await signup(youth.id, 'Teen')
      const campSignup = await signup(camp.id, 'Child')

      // Planner: changes any event ("Events"), but sees only the retreat's sign-ups.
      const plannerCamp = await (await call('/community/manage/events/:id', 'get', 'Planner', null, { id: String(camp.id) })).json()
      assert.deepEqual(plannerCamp.can, { edit: true, signups: false, organizers: false, role: null })
      assert.equal((await (await call('/community/calendar/events/:id', 'get', 'Planner', null, { id: String(camp.id) })).json()).can.organizers, false, 'changing any event is not choosing who leads it')
      assert.deepEqual(plannerCamp.counts.confirmed, { signups: 1, people: 1 }, 'counts, not names')
      assert.equal((await call('/community/manage/events/:id/registrations', 'get', 'Planner', null, { id: String(camp.id) })).status, 403)
      assert.equal((await call('/community/calendar/events/:id/registrations.csv', 'get', 'Planner', null, { id: String(camp.id) })).status, 403)
      assert.equal((await call('/community/manage/registrations/:id', 'patch', 'Planner', { paid: true }, { id: String(campSignup.id) })).status, 403)
      const youthList = await (await call('/community/manage/events/:id/registrations', 'get', 'Planner', null, { id: String(youth.id) })).json()
      assert.deepEqual(youthList.signups.map((row: any) => [row.name, row.answers]), [['Teen', [{ label: 'Allergies', value: 'Peanuts' }]]])
      assert.deepEqual(youthList.signups[0].entry, { answers: { allergy: 'Peanuts' }, people: [] }, 'and by question, to correct them')
      assert.deepEqual(youthList.form.questions.map((question: any) => question.id), ['allergy'])
      // The app corrects a sign-up as the workspace does, for this person's events only.
      const corrected = { name: 'Teen Smith', email: 'teen@example.invalid', phone: '', partySize: 1, answers: { allergy: 'None' }, people: [] }
      assert.equal((await call('/community/registrations/:id', 'patch', 'Planner', corrected, { id: String(youthSignup.id) })).status, 200)
      assert.equal((await call('/community/registrations/:id', 'patch', 'Planner', corrected, { id: String(campSignup.id) })).status, 403)
      const afterFix = await (await call('/community/manage/events/:id/registrations', 'get', 'Planner', null, { id: String(youth.id) })).json()
      assert.deepEqual(afterFix.signups.map((row: any) => [row.name, row.status, row.entry.answers]), [['Teen Smith', 'confirmed', { allergy: 'None' }]])
      assert.equal((await call('/community/calendar/events/:id/registrations.csv', 'get', 'Planner', null, { id: String(youth.id) })).status, 200)
      const plannerRows = await payload.find({ collection: 'event-registrations', overrideAccess: false, user: planner.user, depth: 0 })
      assert.deepEqual(plannerRows.docs.map((row: any) => row.name), ['Teen Smith'], 'the workspace list follows the same rule')

      // Nor can the planner make themselves the camp's organizer, here or in the workspace.
      const sneak = await call('/community/manage/events/:id', 'patch', 'Planner', { organizers: [{ person: planner.person.id, role: 'organizer' }] }, { id: String(camp.id) })
      assert.equal(sneak.status, 403)
      await payload.update({ collection: 'events', id: camp.id, overrideAccess: false, user: planner.user,
        data: { title: 'Kids camp 2027', organizers: [{ person: planner.person.id, role: 'organizer' }] } })
      const campAfter = await payload.findByID({ collection: 'events', id: camp.id, overrideAccess: true, depth: 0 })
      assert.equal(campAfter.title, 'Kids camp 2027', 'Events changes the event')
      assert.deepEqual(campAfter.organizers, [], 'but not who organizes it')

      // The planner shares the retreat: a helper who only sees its sign-ups.
      const shared = await call('/community/manage/events/:id', 'patch', 'Planner', { title: 'Youth winter retreat',
        organizers: [{ person: planner.person.id, role: 'organizer' }, { person: helper.person.id, role: 'signups' }] }, { id: String(youth.id) })
      assert.equal(shared.status, 200, JSON.stringify(await shared.clone().json()))
      const sharedView = await shared.json()
      assert.equal(sharedView.event.title, 'Youth winter retreat')
      assert.deepEqual(sharedView.organizers.map((row: any) => [row.name, row.role]), [['Planner', 'organizer'], ['Helper', 'signups']])

      // Helper (a Basic member): sees and marks the retreat's sign-ups, changes nothing else.
      const helperView = await (await call('/community/manage/events/:id', 'get', 'Helper', null, { id: String(youth.id) })).json()
      assert.deepEqual(helperView.can, { edit: false, signups: true, organizers: false, role: 'signups' })
      assert.equal((await call('/community/manage/events/:id', 'patch', 'Helper', { title: 'Renamed' }, { id: String(youth.id) })).status, 403)
      const paid = await call('/community/manage/registrations/:id', 'patch', 'Helper', { paid: true, paidNote: 'Cash' }, { id: String(youthSignup.id) })
      assert.deepEqual((await paid.json()).signup, { id: youthSignup.id, status: 'confirmed', paid: true, paidNote: 'Cash' })
      assert.equal((await call('/community/manage/events/:id/registrations', 'get', 'Helper', null, { id: String(camp.id) })).status, 403)
      const helperPage = await (await call('/community/calendar/events/:id', 'get', 'Helper', null, { id: String(youth.id) })).json()
      assert.deepEqual(helperPage.can, { edit: false, form: null, signups: true, team: false, organizers: false })
      await assert.rejects(payload.update({ collection: 'events', id: youth.id, overrideAccess: false, user: helper.user, data: { title: 'x' } }))

      // An event starts without a sign-up form: no list of sign-ups, only a form to add.
      const picnic = (await (await call('/community/manage/events', 'post', 'Planner', { title: 'Picnic', starts: '2027-06-05T12:00', visibility: 'public' })).json()).event
      const of = { id: String(picnic.id) }
      const page = async () => (await (await call('/community/calendar/events/:id', 'get', 'Planner', null, of)).json()).can
      assert.deepEqual(await page(), { edit: true, form: 'add', signups: false, team: false, organizers: true })
      const empty = await (await call('/community/manage/events/:id', 'get', 'Planner', null, of)).json()
      assert.deepEqual([empty.form, empty.pages, empty.builds, empty.zeffy], [null, [], true, false])
      // The planner builds one in the app and tries it: nothing is saved by trying.
      const form = { ...emptyForm(), tools: ['messages'], priceCents: 1500, questions: [{ id: 'food', section: 'about', label: 'What will you bring?', type: 'choice', options: ['Salad', 'Bread'], required: true, help: '', perPerson: false, showIf: null }] }
      const shown = await (await call('/community/manage/form-preview', 'post', 'Planner', { form })).json()
      assert.equal(shown.form.questions[0].label, 'What will you bring?')
      const unanswered = await call('/community/manage/form-preview', 'post', 'Planner', { form, submission: { name: 'Ann', email: 'ann@example.invalid', partySize: 1, answers: {}, people: [] } })
      assert.equal(unanswered.status, 400)
      const tried = await call('/community/manage/form-preview', 'post', 'Planner', { form, submission: { name: 'Ann', email: 'ann@example.invalid', partySize: 1, answers: { food: 'Salad' }, people: [] } })
      assert.equal(tried.status, 200, JSON.stringify(await tried.clone().json()))
      assert.equal((await call('/community/manage/form-preview', 'post', 'Outsider', { form })).status, 403)
      assert.equal((await call('/community/manage/form-preview', 'post', null, { form })).status, 401)
      assert.equal((await payload.count({ collection: 'event-registrations', overrideAccess: true, where: { event: { equals: picnic.id } } })).totalDocs, 0)
      // Saved: Sign-ups appears, with the one extra page that was turned on.
      const built = await (await call('/community/manage/events/:id', 'patch', 'Planner', { form }, of)).json()
      assert.deepEqual(built.pages, ['sign-ups', 'messages'])
      assert.deepEqual([built.form.questions[0].options, built.form.priceCents], [['Salad', 'Bread'], 1500])
      assert.deepEqual(await page(), { edit: true, form: 'change', signups: true, team: false, organizers: true })
      assert.equal((await (await call('/community/calendar/events/:id/registration', 'get', null, null, of)).json()).form.questions[0].label, 'What will you bring?')
      // A form with a mistake says which, and the saved one stays.
      const wrong = await call('/community/manage/events/:id', 'patch', 'Planner', { form: { ...form, questions: [{ ...form.questions[0], label: '' }] } }, of)
      assert.equal(wrong.status, 400)
      assert.match((await wrong.json()).error, /question/i)
      assert.equal((await call('/community/manage/events/:id', 'patch', 'Helper', { form }, of)).status, 403)
      // An app opened before the form builder still turns sign-up off and on, keeping the questions and the pages.
      await call('/community/manage/events/:id', 'patch', 'Planner', { signup: { enabled: false } }, of)
      const old = await (await call('/community/manage/events/:id', 'patch', 'Planner', { signup: { enabled: true, capacity: 30 } }, of)).json()
      assert.deepEqual([old.form.capacity, old.form.tools, old.form.questions.length], [30, ['messages'], 1])
      // Turned off with nobody signed up, there is no list to show.
      const off = await (await call('/community/manage/events/:id', 'patch', 'Planner', { form: { ...form, enabled: false } }, of)).json()
      assert.deepEqual(off.pages, [])

      // Someone else in the church sees neither.
      assert.equal((await call('/community/manage/events/:id', 'get', 'Outsider', null, { id: String(youth.id) })).status, 403)
      assert.equal((await call('/community/manage/people', 'get', 'Outsider')).status, 403)
      const outsiderPage = await (await call('/community/calendar/events/:id', 'get', 'Outsider', null, { id: String(youth.id) })).json()
      assert.deepEqual(outsiderPage.can, { edit: false, form: null, signups: false, team: false, organizers: false })

      // "All sign-ups" without "Events": every list, and chooses organizers, but changes no event.
      assert.equal((await call('/community/manage/events/:id/registrations', 'get', 'Registrar', null, { id: String(camp.id) })).status, 200)
      assert.equal((await call('/community/manage/events/:id', 'patch', 'Registrar', { title: 'x' }, { id: String(camp.id) })).status, 403)
      const chosen = await call('/community/manage/events/:id', 'patch', 'Registrar', { organizers: [{ person: helper.person.id, role: 'signups' }] }, { id: String(camp.id) })
      assert.equal(chosen.status, 200, JSON.stringify(await chosen.clone().json()))
      assert.deepEqual((await chosen.json()).organizers.map((row: any) => row.name), ['Helper'])
      assert.equal((await call('/community/manage/events/:id/registrations', 'get', 'Helper', null, { id: String(camp.id) })).status, 200)
      assert.equal(registrar.user.id > 0, true)

      // Organizers can be chosen from people with an account.
      const people = await (await call('/community/manage/people', 'get', 'Planner')).json()
      assert.deepEqual(people.people.map((row: any) => row.name).sort(), ['Admin', 'Helper', 'Legacy', 'Outsider', 'Planner', 'Registrar'])
      assert.equal((await call('/community/manage/events/:id', 'patch', 'Planner', { organizers: [{ person: 999999, role: 'organizer' }] }, { id: String(youth.id) })).status, 400)

      // Someone removed from the directory stops organizing.
      await payload.delete({ collection: 'people', id: helper.person.id, overrideAccess: true })
      assert.equal((await call('/community/manage/events/:id/registrations', 'get', 'Helper', null, { id: String(youth.id) })).status, 403)
    } finally {
      await payload?.db?.destroy?.()
      await pool.end()
    }
  })
