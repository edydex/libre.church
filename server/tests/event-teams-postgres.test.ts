import assert from 'node:assert/strict'
import test from 'node:test'
import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { createLocalReq, getPayload, type PayloadRequest } from 'payload'
import config from '../src/payload.config.ts'
import { migrations } from '../src/migrations/index.ts'
import * as eventTools from '../src/migrations/20261228_120000_event_tools.ts'
import { eventManageEndpoints } from '../src/endpoints/eventManage.ts'
import { eventRegistrationEndpoints } from '../src/endpoints/eventRegistration.ts'
import { eventTeamEndpoints } from '../src/endpoints/eventTeams.ts'
import { calendarEndpoints } from '../src/endpoints/calendar.ts'
import { confirmCheckouts } from '../src/endpoints/stripe.ts'
import { assertDisposableLiveDatabase } from './lib/disposableLiveDatabase.ts'

const url = process.env.EVENT_REGISTRATION_TEST_DATABASE_URL

test('event teams: people are placed as they sign up, and a leader reaches their own team and nothing else',
  { skip: !url, timeout: 180_000 }, async () => {
    assertDisposableLiveDatabase({ databaseUrl: url, expectedDatabase: 'heritage_event_registration_test',
      expectedMarker: 'heritage-event-registration-test-v1', variableName: 'EVENT_REGISTRATION_TEST_DATABASE_URL' })
    const pool = new Pool({ connectionString: url })
    const db = drizzle(pool)
    const smtp = process.env.SMTP_HOST
    let payload: any
    try {
      await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
      for (const migration of migrations) await migration.up({ db } as never)
      const resolved = await config
      resolved.db = postgresAdapter({ pool: { connectionString: url }, push: false }) as typeof resolved.db
      resolved.typescript.autoGenerate = false
      payload = await getPayload({ config })
      const mail: any[] = []
      payload.sendEmail = async (message: any) => { mail.push(message) }

      const church = await payload.create({ collection: 'communities', overrideAccess: true, data: { name: 'Disposable church', slug: 'local-church',
        timeZone: 'America/Los_Angeles', joinPolicy: 'invite', calendarDefaultVisibility: 'public' } })
      const password = 'disposable-local-test-password'
      const tokens = new Map<string, string>()
      const person = async (name: string, role: string, permissions?: string[]) => {
        const email = `${name.toLowerCase()}@example.invalid`
        const user = await payload.create({ collection: 'users', overrideAccess: true, data: { displayName: name, email, password, systemRole: 'member', accountProtection: 'email', syncGeneration: 1 } })
        await payload.create({ collection: 'memberships', overrideAccess: true, data: { community: church.id, user: user.id, role, ...(permissions ? { permissions } : {}), joinedAt: new Date().toISOString() } })
        const listed = (await payload.find({ collection: 'people', overrideAccess: true, depth: 0, where: { user: { equals: user.id } } })).docs[0]
        const entry = listed ? await payload.update({ collection: 'people', id: listed.id, overrideAccess: true, data: { firstName: name, lastName: '' } })
          : await payload.create({ collection: 'people', overrideAccess: true, data: { community: church.id, firstName: name, user: user.id } })
        tokens.set(name, (await payload.login({ collection: 'users', data: { email, password } })).token)
        return { user, person: entry }
      }
      const organizer = await person('Organizer', 'member')
      const helper = await person('Helper', 'member')
      const boysLeader = await person('Boris', 'member')
      const girlsLeader = await person('Galina', 'member')
      await person('Planner', 'leader', ['events'])
      await person('Outsider', 'member')

      let ip = 0
      const all = [...eventManageEndpoints, ...eventRegistrationEndpoints, ...eventTeamEndpoints, ...calendarEndpoints]
      const call = async (path: string, method: string, who: string | null, params: Record<string, string> = {}, body: unknown = null, query = '') => {
        const req: any = await createLocalReq({}, payload)
        req.headers = new Headers({ 'cf-connecting-ip': `203.0.113.${++ip % 250}`, ...(who ? { Authorization: `JWT ${tokens.get(who)}` } : {}) })
        req.routeParams = params
        req.url = `http://localhost/api/test${query}`
        req.user = who ? (await payload.auth({ headers: req.headers })).user : null
        req.json = async () => body
        req.text = async () => JSON.stringify(body)
        const found = all.find(item => item.path === path && item.method === method)
        assert.ok(found, `${method} ${path}`)
        const response = await found.handler(req as PayloadRequest) as Response
        const type = response.headers.get('content-type') || ''
        return { status: response.status, headers: response.headers, data: type.includes('json') ? await response.json() as any : await response.text() }
      }

      const camp = await payload.create({ collection: 'events', overrideAccess: true, data: { community: church.id, title: 'Детский лагерь',
        startsAt: '2027-07-31T07:00:00.000Z', endsAt: '2027-08-05T07:00:00.000Z', allDay: true, timeZone: 'America/Los_Angeles', visibility: 'public', recurrence: 'none',
        organizers: [{ person: organizer.person.id, role: 'organizer' }, { person: helper.person.id, role: 'signups' }],
        registration: { enabled: true, tools: ['teams', 'check-in', 'messages'], maxPartySize: 10, priceCents: 10000, groupPricing: [80, 50], paymentMethods: [{ kind: 'zelle', handle: 'pay@example.invalid', label: '' }], questions: [
          { id: 'child', label: 'Child’s name', type: 'text', required: true, perPerson: true },
          { id: 'age', label: 'Age', type: 'number', required: true, perPerson: true },
          { id: 'gender', label: 'Gender', type: 'choice', options: ['Boy', 'Girl'], required: true, perPerson: true },
          { id: 'meds', label: 'Medications', type: 'text', perPerson: true },
          { id: 'home', label: 'Anything private?', type: 'text' },
          { id: 'pickup', label: 'Who may pick up your child?', type: 'text' }] } } })
      const id = { id: String(camp.id) }
      const signUp = async (name: string, children: Array<[string, number, string, string?]>) => {
        const sent = await call('/community/calendar/events/:id/registration', 'post', null, id, { name, email: `${name.toLowerCase()}@family.invalid`, phone: '555-010-0100', partySize: children.length,
          answers: { home: `Secret of ${name}`, pickup: `${name} and Grandma` }, people: children.map(([child, age, gender, meds]) => ({ child, age, gender, ...(meds ? { meds } : {}) })) })
        assert.equal(sent.status, 201, JSON.stringify(sent.data))
        return Number(String(sent.data.reference).slice(2))
      }
      const ivanov = await signUp('Ivanov', [['Mark', 7, 'Boy', 'Inhaler'], ['Anna', 8, 'Girl', 'EpiPen']])

      // No teams yet: nothing about leaders on the form, and the organizer starts from a guess.
      assert.equal((await call('/community/calendar/events/:id/registration', 'get', null, id)).data.leadersSee, null)
      const empty = (await call('/community/manage/events/:id/teams', 'get', 'Organizer', id)).data
      assert.deepEqual([empty.teams, empty.waiting, empty.coming, empty.ages, empty.settings.genderQuestion], [[], [], 2, [7, 8], 'gender'])

      // Only those who choose the event's organizers set up teams: naming a leader opens sign-ups to them.
      const setup = { settings: { ...empty.settings, leadersSee: ['meds', '@phone'] }, teams: [
        { name: 'Boys 6–9', gender: 'Boy', ageFrom: 6, ageTo: 9, size: 2, leaders: [boysLeader.person.id] },
        { name: 'Girls 6–9', gender: 'Girl', ageFrom: 6, ageTo: 9, size: null, leaders: [girlsLeader.person.id] }] }
      for (const who of ['Helper', 'Boris', 'Planner', 'Outsider']) assert.equal((await call('/community/manage/events/:id/teams', 'put', who, id, setup)).status, 403, who)
      const saved = await call('/community/manage/events/:id/teams', 'put', 'Organizer', id, setup)
      assert.equal(saved.status, 200, JSON.stringify(saved.data))
      const members = (view: any) => Object.fromEntries(view.teams.map((team: any) => [team.name, team.members.map((member: any) => member.name)]))
      assert.deepEqual(members(saved.data), { 'Boys 6–9': ['Mark'], 'Girls 6–9': ['Anna'] })
      const [boys, girls] = saved.data.teams.map((team: any) => team.id)

      // New families land in a team by themselves; a full team leaves someone waiting, with the reason.
      const petrov = await signUp('Petrov', [['Paul', 9, 'Boy'], ['Peter', 6, 'Boy']])
      const helperView = (await call('/community/manage/events/:id/teams', 'get', 'Helper', id)).data
      assert.deepEqual(members(helperView), { 'Boys 6–9': ['Mark', 'Paul'], 'Girls 6–9': ['Anna'] })
      assert.deepEqual(helperView.waiting.map((item: any) => [item.name, item.reason]), [['Peter', 'Every team for them is full']])
      assert.deepEqual([helperView.canSetUp, helperView.people], [false, []])
      const moved = await call('/community/manage/events/:id/teams/place', 'post', 'Helper', id, { registration: petrov, person: 1, team: boys })
      assert.deepEqual(members(moved.data)['Boys 6–9'], ['Mark', 'Paul', 'Peter'], 'by hand, a team can go over its size')
      assert.equal((await call('/community/manage/events/:id/teams/place', 'post', 'Boris', id, { registration: ivanov, person: 1, team: boys })).status, 403)
      const again = await call('/community/manage/events/:id/teams/again', 'post', 'Organizer', id)
      assert.deepEqual([members(again.data)['Boys 6–9'], again.data.waiting.map((item: any) => item.name)], [['Mark', 'Peter'], ['Paul']], 'and keeps that place when everyone is placed again')
      await call('/community/manage/events/:id/teams/place', 'post', 'Helper', id, { registration: petrov, person: 0, team: boys })

      // The boys' leader: their boys, what the organizers chose, and nothing of anyone else.
      const own = await call('/community/events/:id/my-teams', 'get', 'Boris', id)
      assert.equal(own.status, 200)
      assert.deepEqual([own.data.preview, own.data.teams.map((team: any) => team.name)], [false, ['Boys 6–9']])
      const mark = own.data.teams[0].members.find((member: any) => member.name === 'Mark')
      assert.deepEqual(mark, { registration: ivanov, person: 0, name: 'Mark', age: 7, gender: 'Boy',
        details: [{ id: 'meds', label: 'Medications', value: 'Inhaler' }, { id: 'pickup', label: 'Who may pick up your child?', value: 'Ivanov and Grandma' }],
        contact: { name: 'Ivanov', phone: '555-010-0100', email: null } })
      for (const hidden of ['Secret', 'Anna', 'EpiPen', '@family.invalid']) assert.ok(!JSON.stringify(own.data).includes(hidden), hidden)
      assert.equal((await call('/community/events/:id/my-teams', 'get', 'Boris', id, null, `?team=${girls}`)).status, 404)
      assert.equal((await call('/community/manage/events/:id/teams', 'get', 'Boris', id)).status, 403)
      assert.equal((await call('/community/manage/events/:id/registrations', 'get', 'Boris', id)).status, 403)
      assert.equal((await call('/community/calendar/events/:id/registrations.csv', 'get', 'Boris', id)).status, 403)
      assert.equal((await call('/community/manage/registrations/:id', 'patch', 'Boris', { id: String(ivanov) }, { paid: true })).status, 403)
      assert.deepEqual((await payload.find({ collection: 'event-registrations', overrideAccess: false, user: boysLeader.user, depth: 0 }).catch(() => ({ docs: [] }))).docs, [])
      for (const who of ['Planner', 'Outsider']) for (const path of ['my-teams', 'check-in', 'messages']) assert.equal((await call(`/community/events/:id/${path}`, 'get', who, id)).status, 403, `${who} ${path}`)
      // An organizer sees a team as its leaders do.
      const preview = await call('/community/events/:id/my-teams', 'get', 'Organizer', id, null, `?team=${boys}`)
      assert.equal(preview.data.preview, true)
      assert.deepEqual(preview.data.teams, own.data.teams)
      // The event page and the Serving tab lead there.
      assert.deepEqual((await call('/community/calendar/events/:id', 'get', 'Boris', id)).data.can, { edit: false, form: null, signups: false, team: true, organizers: false })
      assert.deepEqual((await call('/community/my-teams', 'get', 'Boris')).data, { teams: [{ event: { id: camp.id, title: 'Детский лагерь', date: '2027-07-31' }, teams: ['Boys 6–9'] }] })
      assert.deepEqual((await call('/community/my-teams', 'get', 'Outsider')).data, { teams: [] })

      // Parents read what leaders will see before they sign up.
      assert.deepEqual((await call('/community/calendar/events/:id/registration', 'get', null, id)).data.leadersSee, { questions: ['child', 'age', 'gender', 'meds', 'pickup'], phone: true, email: false })

      // Check-in: a leader's own team, by day; organizers, everyone.
      const list = (await call('/community/events/:id/check-in', 'get', 'Boris', id)).data
      assert.deepEqual([list.day, list.days.length, list.all, list.people.map((item: any) => item.name)], ['2027-07-31', 5, false, ['Mark', 'Paul', 'Peter']])
      const mark0 = { registration: ivanov, person: 0, day: '2027-07-31' }
      const arrived = await call('/community/events/:id/check-in', 'post', 'Boris', id, { ...mark0, action: 'in' })
      assert.deepEqual([arrived.status, arrived.data.mark.inBy, arrived.data.mark.outAt], [200, 'Boris', null])
      assert.equal((await call('/community/events/:id/check-in', 'post', 'Boris', id, { registration: ivanov, person: 1, day: '2027-07-31', action: 'in' })).status, 404, 'not their team')
      assert.equal((await call('/community/events/:id/check-in', 'post', 'Boris', id, { ...mark0, day: '2027-08-09', action: 'in' })).status, 400)
      assert.equal((await call('/community/events/:id/check-in', 'post', 'Helper', id, { ...mark0, action: 'out' })).status, 400, 'who picked them up?')
      const left = await call('/community/events/:id/check-in', 'post', 'Helper', id, { ...mark0, action: 'out', pickedUpBy: '  Grandma  ' })
      assert.deepEqual([left.data.mark.outBy, left.data.mark.pickedUpBy], ['Helper', 'Grandma'])
      assert.equal((await call('/community/events/:id/check-in', 'post', 'Boris', id, { ...mark0, action: 'out', pickedUpBy: 'Someone' })).status, 409, 'already gone')
      const everyone = (await call('/community/events/:id/check-in', 'get', 'Organizer', id, null, '?day=2027-07-31')).data
      assert.deepEqual(everyone.people.map((item: any) => [item.name, item.team, item.mark?.pickedUpBy ?? null]), [['Anna', 'Girls 6–9', null], ['Mark', 'Boys 6–9', 'Grandma'], ['Paul', 'Boys 6–9', null], ['Peter', 'Boys 6–9', null]])
      assert.equal((await call('/community/events/:id/check-in', 'get', 'Organizer', id, null, '?day=2027-08-01')).data.people.some((item: any) => item.mark), false, 'each day on its own')
      await call('/community/events/:id/check-in', 'post', 'Helper', id, { ...mark0, action: 'undo' })
      assert.equal((await call('/community/events/:id/check-in', 'post', 'Helper', id, { ...mark0, action: 'undo' })).data.mark, null)

      // Where people stay overnight, one check-in lasts until the pickup, whichever day that is.
      const camping = (await call('/community/manage/events/:id', 'get', 'Organizer', id)).data
      assert.deepEqual([camping.overnight, camping.form.checkIn], [true, 'daily'])
      const { checkIn: _checkIn, ...before } = camping.form
      assert.equal((await call('/community/manage/events/:id', 'patch', 'Organizer', id, { form: { ...before, checkIn: 'stay' } })).data.form.checkIn, 'stay')
      assert.equal((await call('/community/manage/events/:id', 'patch', 'Organizer', id, { form: before })).data.form.checkIn, 'stay', 'a page that does not know the choice leaves it')
      const act = (day: string, action: string, more: object = {}, person = 0) => call('/community/events/:id/check-in', 'post', 'Helper', id, { registration: ivanov, person, day: `2027-0${day}`, action, ...more })
      const on = async (day: string, name = 'Mark') => {
        const { people, stays } = (await call('/community/events/:id/check-in', 'get', 'Boris', id, null, `?day=2027-0${day}`)).data, { mark } = people.find((item: any) => item.name === name)
        assert.equal(stays, true)
        return !mark ? 'away' : mark.outAt ? `gone:${mark.pickedUpBy}` : `here:${mark.day.slice(6)}${mark.leftOn ? `>${mark.leftOn.slice(6)}` : ''}`
      }
      const days = ['7-31', '8-01', '8-02', '8-03', '8-04'], week = async () => { const list: string[] = []; for (const day of days) list.push(await on(day)); return list }
      await act('8-01', 'in')
      assert.deepEqual(await week(), ['away', 'here:8-01', 'here:8-01', 'here:8-01', 'here:8-01'], 'here to the last day, until picked up')
      assert.equal((await act('8-03', 'in')).data.mark.day, '2027-08-01', 'already here')
      assert.equal((await act('8-03', 'undo')).status, 409, 'undone on its own day only')
      assert.equal((await act('7-31', 'out', { pickedUpBy: 'Mom' })).status, 409, 'not here yet')
      assert.equal((await act('8-02', 'out', { pickedUpBy: 'Mom' })).data.mark.outDay, '2027-08-02')
      assert.deepEqual(await week(), ['away', 'here:8-01>8-02', 'gone:Mom', 'away', 'away'])
      assert.equal((await act('8-01', 'undo')).status, 409, 'picked up later')
      assert.equal((await act('8-03', 'out', { pickedUpBy: 'Mom' })).status, 409, 'already gone')
      await act('8-03', 'in')
      assert.deepEqual(await week(), ['away', 'here:8-01>8-02', 'gone:Mom', 'here:8-03', 'here:8-03'], 'back again')
      assert.equal((await act('8-03', 'undo')).data.mark, null)
      assert.equal((await act('8-02', 'undo')).data.mark.outAt, null)
      assert.deepEqual(await week(), ['away', 'here:8-01', 'here:8-01', 'here:8-01', 'here:8-01'])
      assert.equal((await act('8-04', 'out', { pickedUpBy: 'Dad' })).data.mark.pickedUpBy, 'Dad')
      // Back to a day camp: each day on its own, with what was written down.
      await call('/community/manage/events/:id', 'patch', 'Organizer', id, { form: { ...before, checkIn: 'daily' } })
      const daily = (await call('/community/events/:id/check-in', 'get', 'Boris', id, null, '?day=2027-08-02')).data
      assert.deepEqual([daily.stays, daily.people.some((item: any) => item.mark)], [false, false])
      await pool.query('DELETE FROM event_check_ins')

      // Messages: a leader writes to their own team's parents without seeing the addresses.
      process.env.SMTP_HOST = 'localhost'
      const choices = (await call('/community/events/:id/messages', 'get', 'Boris', id)).data
      assert.deepEqual(choices.audiences, [{ kind: 'team', team: boys, name: 'Boys 6–9', families: 2, madeUp: 0 }])
      const note = { subject: 'Welcome', body: 'See you Saturday.' }
      assert.equal((await call('/community/events/:id/messages', 'post', 'Boris', id, { ...note, kind: 'all' })).status, 403)
      assert.equal((await call('/community/events/:id/messages', 'post', 'Boris', id, { ...note, kind: 'team', team: girls })).status, 403)
      assert.equal((await call('/community/events/:id/messages', 'post', 'Boris', id, { ...note, body: ' ', kind: 'team', team: boys })).status, 400)
      mail.length = 0
      const posted = await call('/community/events/:id/messages', 'post', 'Boris', id, { ...note, kind: 'team', team: boys })
      assert.equal(posted.status, 202, JSON.stringify(posted.data))
      const until = async (done: () => Promise<boolean>) => { for (let tries = 0; tries < 60 && !await done(); tries++) await new Promise(resolve => setTimeout(resolve, 100)) }
      await until(async () => (await call('/community/events/:id/messages', 'get', 'Boris', id)).data.messages[0].finished)
      assert.deepEqual(mail.map(message => [message.to, message.replyTo]).sort(), [['ivanov@family.invalid', 'boris@example.invalid'], ['petrov@family.invalid', 'boris@example.invalid']])
      const [written] = (await call('/community/events/:id/messages', 'get', 'Organizer', id)).data.messages
      assert.deepEqual([written.to, written.from, written.total, written.sent, written.failed], ['Boys 6–9', 'Boris', 2, 2, 0])
      assert.deepEqual((await call('/community/events/:id/messages', 'get', 'Galina', id)).data.messages, [], 'another team’s messages are theirs')
      const unpaid = (await call('/community/events/:id/messages', 'get', 'Organizer', id)).data.audiences
      assert.deepEqual(unpaid.map((item: any) => [item.kind, item.families]), [['all', 2], ['unpaid', 2], ['team', 2], ['team', 1]])

      // A canceled sign-up leaves the team; back on the list, it returns there.
      await call('/community/manage/registrations/:id', 'patch', 'Organizer', { id: String(ivanov) }, { status: 'cancelled' })
      assert.deepEqual((await call('/community/events/:id/my-teams', 'get', 'Boris', id)).data.teams[0].members.map((item: any) => item.name), ['Paul', 'Peter'])
      assert.deepEqual((await call('/community/events/:id/my-teams', 'get', 'Galina', id)).data.teams[0].members, [])
      await call('/community/manage/registrations/:id', 'patch', 'Organizer', { id: String(ivanov) }, { status: 'confirmed' })
      assert.equal((await call('/community/events/:id/my-teams', 'get', 'Boris', id)).data.teams[0].members.length, 3)

      // A payment Stripe took but could not report is found when organizers look at the list; a refund stays one.
      const stripe = { communityId: Number(church.id), key: 'rk_test_disposable' }
      const asked: string[] = []
      const fetchStripe = (async (address: string) => { asked.push(address); return Response.json({ id: 'cs_test_1', payment_status: 'paid', payment_intent: 'pi_1', metadata: { registrationId: String(ivanov) } }) }) as never
      const rowsNow = async () => (await payload.find({ collection: 'event-registrations', overrideAccess: true, depth: 0, sort: 'id' })).docs
      const req: any = await createLocalReq({}, payload)
      assert.equal(await confirmCheckouts(req, stripe, await rowsNow(), { fetch: fetchStripe }), false, 'nobody opened a payment page')
      for (const registration of [ivanov, petrov]) await pool.query(`UPDATE event_registrations SET stripe_checkout_id = $2 WHERE id = $1`, [registration, `cs_test_${registration}`])
      assert.equal(await confirmCheckouts(req, stripe, await rowsNow(), { fetch: fetchStripe }), true)
      assert.equal(asked.length, 2)
      assert.deepEqual((await rowsNow()).map((row: any) => [row.paid, row.paidNote]), [[true, 'Paid online (Stripe)'], [false, null]], 'a page for someone else’s sign-up pays nothing')
      await pool.query('UPDATE event_registrations SET paid = false WHERE id = $1', [ivanov])
      asked.length = 0
      await confirmCheckouts(req, stripe, await rowsNow(), { fetch: fetchStripe })
      assert.equal((await rowsNow())[0].paid, false)
      assert.equal(asked.length, 1)

      // "Add to calendar" works for a title in Russian.
      const file = await call('/community/calendar/events/:id/event.ics', 'get', null, id)
      assert.equal(file.status, 200)
      assert.match(String(file.data), /SUMMARY:Детский лагерь/)
      assert.match(file.headers.get('content-disposition')!, /filename="event\.ics"; filename\*=UTF-8''%D0%B4/)

      // Two weeks after the last day, leaders no longer open their team; organizers still can.
      await pool.query(`UPDATE events SET starts_at = now() - interval '18 days', ends_at = now() - interval '13 days' WHERE id = $1`, [camp.id])
      assert.equal((await call('/community/events/:id/my-teams', 'get', 'Boris', id)).status, 200)
      await pool.query(`UPDATE events SET ends_at = now() - interval '15 days' WHERE id = $1`, [camp.id])
      assert.equal((await call('/community/events/:id/my-teams', 'get', 'Boris', id)).status, 403)
      assert.equal((await call('/community/manage/events/:id/teams', 'get', 'Organizer', id)).status, 200)
      await pool.query(`UPDATE events SET starts_at = $2, ends_at = $3 WHERE id = $1`, [camp.id, camp.startsAt, camp.endsAt])

      // Teams, Check-in and Messages are there only while the event's Form settings have them; what is in them is kept.
      const manage = '/community/manage/events/:id', sentBefore = mail.length
      const form = (await call(manage, 'get', 'Organizer', id)).data.form
      assert.deepEqual(form.tools, ['teams', 'check-in', 'messages'])
      const without = await call(manage, 'patch', 'Organizer', id, { form: { ...form, tools: ['messages'] } })
      assert.deepEqual(without.data.pages, ['sign-ups', 'messages'])
      assert.equal((await call('/community/manage/events/:id/teams', 'get', 'Organizer', id)).status, 404)
      assert.equal((await call('/community/events/:id/check-in', 'get', 'Organizer', id)).status, 404)
      assert.equal((await call('/community/events/:id/messages', 'get', 'Organizer', id)).status, 200)
      assert.deepEqual((await call('/community/my-teams', 'get', 'Boris')).data, { teams: [] })
      for (const [path, method, body] of [['/community/events/:id/my-teams', 'get'], ['/community/events/:id/check-in', 'get'], ['/community/events/:id/messages', 'get'],
        ['/community/events/:id/messages', 'post', { to: 'mine', subject: 'Hello', message: 'Hello' }]] as Array<[string, string, any?]>)
        assert.ok([403, 404].includes((await call(path, method, 'Boris', id, body ?? null)).status), `${method} ${path} without teams`)
      assert.equal(mail.length, sentBefore)
      const withAll = await call(manage, 'patch', 'Organizer', id, { form })
      assert.deepEqual(withAll.data.pages, ['sign-ups', 'teams', 'check-in', 'messages'])
      const kept = (await call('/community/manage/events/:id/teams', 'get', 'Organizer', id)).data
      assert.ok(kept.teams.some((team: any) => team.members.length), 'the teams are as they were')
      assert.deepEqual((await call('/community/my-teams', 'get', 'Boris')).data.teams.length, 1)

      // Events from before these were choices: with teams they keep all three; others keep what was used, or none.
      const plain = await payload.create({ collection: 'events', overrideAccess: true, data: { community: church.id, title: 'Old picnic', startsAt: '2027-08-01T16:00:00.000Z', timeZone: 'America/Los_Angeles',
        visibility: 'public', recurrence: 'none', registration: { enabled: true, questions: [] } } })
      await pool.query(`UPDATE events SET registration = registration - 'tools' WHERE id = ANY($1)`, [[camp.id, plain.id]])
      await eventTools.up({ db } as never)
      const toolsOf = async (event: number) => (await pool.query('SELECT registration->$2 AS tools FROM events WHERE id = $1', [event, 'tools'])).rows[0].tools
      assert.deepEqual([await toolsOf(camp.id), await toolsOf(plain.id)], [['teams', 'check-in', 'messages'], []])

      // A leader taken off the team, or out of the directory, sees it no more. A deleted team lets its people go.
      const off = await call('/community/manage/events/:id/teams', 'put', 'Organizer', id, { settings: setup.settings, teams: [{ ...setup.teams[0], id: boys, leaders: [] }, { ...setup.teams[1], id: girls }] })
      assert.deepEqual(off.data.teams.map((team: any) => team.id), [boys, girls])
      assert.equal((await call('/community/events/:id/my-teams', 'get', 'Boris', id)).status, 403)
      await payload.delete({ collection: 'people', id: girlsLeader.person.id, overrideAccess: true })
      assert.equal((await call('/community/events/:id/my-teams', 'get', 'Galina', id)).status, 403)
      const one = await call('/community/manage/events/:id/teams', 'put', 'Organizer', id, { settings: setup.settings, teams: [{ name: 'All', leaders: [] }] })
      assert.equal(one.data.teams[0].members.length, 4)
      assert.equal((await call('/community/manage/events/:id/teams', 'put', 'Organizer', id, { settings: setup.settings, teams: [{ name: 'All', leaders: [999999] }] })).status, 400)
      // The event goes, and everything about its teams with it.
      await payload.delete({ collection: 'events', id: camp.id, overrideAccess: true }).catch(() => null)
    } finally {
      if (smtp === undefined) delete process.env.SMTP_HOST; else process.env.SMTP_HOST = smtp
      await payload?.db?.destroy?.()
      await pool.end()
    }
  })
