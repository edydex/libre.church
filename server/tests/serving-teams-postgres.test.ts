import assert from 'node:assert/strict'
import test from 'node:test'
import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { createLocalReq, getPayload, type PayloadRequest } from 'payload'
import config from '../src/payload.config.ts'
import { migrations } from '../src/migrations/index.ts'
import { servingEndpoints } from '../src/endpoints/serving.ts'
import { servicesBetween, teamsOn, usualTeams } from '../src/lib/serving.ts'
import { separateDateResponse } from '../src/endpoints/eventDates.ts'
import { assertDisposableLiveDatabase } from './lib/disposableLiveDatabase.ts'
import { addDays, localDate } from '../packages/calendar-core/index.js'

const url = process.env.SERVING_TEST_DATABASE_URL

function endpoint(path: string) {
  const found = servingEndpoints.find(item => item.path === `/community/serving/${path}` && item.method === 'post')
  assert.ok(found, path)
  return found.handler
}

test('serving: teams per event, taking turns, one-date changes and team leaders',
  { skip: !url, timeout: 180_000 }, async () => {
    assertDisposableLiveDatabase({ databaseUrl: url, expectedDatabase: 'heritage_serving_test',
      expectedMarker: 'heritage-serving-test-v1', variableName: 'SERVING_TEST_DATABASE_URL' })
    const pool = new Pool({ connectionString: url })
    const db = drizzle(pool)
    let payload: any
    const smtpHost = process.env.SMTP_HOST
    try {
      await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
      for (const migration of migrations) await migration.up({ db } as never)
      const resolved = await config
      resolved.db = postgresAdapter({ pool: { connectionString: url }, push: false }) as typeof resolved.db
      resolved.typescript.autoGenerate = false
      payload = await getPayload({ config })
      payload.sendEmail = async () => {}
      process.env.SMTP_HOST = 'smtp.example.invalid'

      const church = await payload.create({ collection: 'communities', overrideAccess: true, data: { name: 'Disposable church', slug: 'local-church',
        timeZone: 'America/Los_Angeles', joinPolicy: 'invite', calendarDefaultVisibility: 'members' } })
      const password = 'disposable-local-test-password'
      const account = async (email: string, role: string) => {
        const user = await payload.create({ collection: 'users', overrideAccess: true, data: { displayName: email.split('@')[0], email, password,
          systemRole: 'member', accountProtection: 'email', syncGeneration: 1 } })
        await payload.create({ collection: 'memberships', overrideAccess: true, data: { community: church.id, user: user.id, role, joinedAt: new Date().toISOString() } })
        return user
      }
      const owner = await account('owner@example.invalid', 'owner')
      const wendyAccount = await account('wendy@example.invalid', 'member')
      const plain = await account('plain@example.invalid', 'member')
      const person = (data: Record<string, unknown>) => payload.create({ collection: 'people', overrideAccess: true, data: { community: church.id, ...data } })
      // Joining the church gave her account its own directory entry.
      const wendy = (await payload.find({ collection: 'people', overrideAccess: true, depth: 0, where: { user: { equals: wendyAccount.id } } })).docs[0]
        ?? await person({ firstName: 'Wendy', lastName: 'Leads', email: 'wendy@example.invalid', user: wendyAccount.id })
      const anna = await person({ firstName: 'Anna', lastName: 'Sings', email: 'anna@example.invalid' })
      const boris = await person({ firstName: 'Boris', lastName: 'Plays' })
      const carl = await person({ firstName: 'Carl', lastName: 'Cameras' })
      const team = (name: string, data: Record<string, unknown>) => payload.create({ collection: 'teams', overrideAccess: false, user: owner,
        data: { name, positions: [{ name: 'Vocals', needed: 1 }], ...data } })
      const worshipA = await team('Worship A', { members: [anna.id], leaders: [wendy.id] })
      const worshipB = await team('Worship B', { members: [boris.id] })
      const media = await team('Media', { members: [carl.id] })

      // Two worship teams take turns each week from the first date; media serves every week.
      const today = localDate(new Date(), 'America/Los_Angeles')
      const event = await payload.create({ collection: 'events', overrideAccess: true, data: { community: church.id, title: 'Sunday service',
        startsAt: new Date(`${addDays(today, -7)}T17:30:00Z`).toISOString(), timeZone: 'America/Los_Angeles', recurrence: 'weekly', repeatInterval: 1 } })
      const [first, second, third] = servicesBetween([event], today, 21)
      assert.ok(first && second && third)
      const series = await payload.update({ collection: 'events', id: event.id, overrideAccess: true, depth: 0,
        data: { servingTeams: [{ teams: [worshipA.id, worshipB.id], turnEvery: 1, turnsFrom: first.date }, { teams: [media.id] }] } })
      assert.deepEqual([first, second, third].map(day => usualTeams(series, day.date)),
        [[worshipA.id, media.id], [worshipB.id, media.id], [worshipA.id, media.id]])
      assert.deepEqual(usualTeams(series, addDays(first.date, -7)), [worshipB.id, media.id], 'turns run backwards too')
      assert.deepEqual(usualTeams({ ...series, servingTeams: [{ teams: [worshipA.id, worshipB.id], turnEvery: 2, turnsFrom: first.date }] }, third.date),
        [worshipB.id], 'two dates each')

      // Wendy is an ordinary member who leads Worship A: she sees and schedules only that team.
      assert.deepEqual((await payload.find({ collection: 'teams', overrideAccess: false, user: wendyAccount })).docs.map((row: any) => row.name), ['Worship A'])
      await assert.rejects(payload.find({ collection: 'teams', overrideAccess: false, user: plain }), /not allowed/)
      const schedule = (data: Record<string, unknown>, user: unknown = wendyAccount) =>
        payload.create({ collection: 'serving-assignments', overrideAccess: false, user, depth: 0, data })
      const vocalsA = worshipA.positions[0].id, vocalsB = worshipB.positions[0].id
      const annaFirst = await schedule({ event: event.id, date: first.date, team: worshipA.id, positionId: vocalsA, person: anna.id })
      assert.equal(annaFirst.scheduledBy, wendyAccount.id)
      await assert.rejects(schedule({ event: event.id, date: second.date, team: worshipB.id, positionId: vocalsB, person: boris.id }), /teams you lead/)
      await assert.rejects(schedule({ event: event.id, date: second.date, team: worshipA.id, positionId: vocalsA, person: anna.id }), /not serving/)
      await assert.rejects(schedule({ event: event.id, date: first.date, team: worshipA.id, positionId: vocalsA, person: boris.id }, plain), /not allowed/)
      const borisSecond = await schedule({ event: event.id, date: second.date, team: worshipB.id, positionId: vocalsB, person: boris.id }, owner)
      assert.equal((await payload.find({ collection: 'serving-assignments', overrideAccess: false, user: wendyAccount })).docs.length, 1, 'only her team’s rows')
      await assert.rejects(payload.update({ collection: 'serving-assignments', id: borisSecond.id, overrideAccess: false, user: wendyAccount,
        data: { status: 'accepted' } }), /not allowed|not found/i)

      // She changes who is on her team, but not its name, positions or leaders.
      const edited = await payload.update({ collection: 'teams', id: worshipA.id, overrideAccess: false, user: wendyAccount, depth: 0,
        data: { name: 'Renamed', leaders: [], members: [anna.id, carl.id] } })
      assert.equal(edited.name, 'Worship A')
      assert.deepEqual(edited.leaders, [wendy.id])
      assert.deepEqual(edited.members, [anna.id, carl.id])
      await assert.rejects(payload.update({ collection: 'teams', id: worshipB.id, overrideAccess: false, user: wendyAccount, data: { members: [] } }), /not allowed|not found/i)

      // One date: she may take her team off or put it on, but not move other teams.
      const plan = (data: Record<string, unknown>, user: unknown = wendyAccount) =>
        payload.create({ collection: 'serving-date-teams', overrideAccess: false, user, depth: 0, data: { event: event.id, ...data } })
      await assert.rejects(plan({ date: second.date, teams: [worshipA.id, media.id] }), /teams you lead/)
      const extra = await plan({ date: second.date, teams: [worshipB.id, media.id, worshipA.id] })
      const plans = (await payload.find({ collection: 'serving-date-teams', overrideAccess: true, depth: 0 })).docs
      assert.deepEqual(teamsOn(series, second.date, plans), { teams: [worshipB.id, media.id, worshipA.id], usual: [worshipB.id, media.id], changed: true, planId: extra.id })
      const annaSecond = await schedule({ event: event.id, date: second.date, team: worshipA.id, positionId: vocalsA, person: anna.id })
      await assert.rejects(plan({ date: second.date, teams: [media.id] }), /just changed/)
      await assert.rejects(payload.update({ collection: 'serving-date-teams', id: extra.id, overrideAccess: false, user: wendyAccount,
        data: { teams: [worshipA.id, media.id] } }), /teams you lead/)
      const swapped = await payload.update({ collection: 'serving-date-teams', id: extra.id, overrideAccess: false, user: owner, depth: 0,
        data: { teams: [worshipA.id, media.id] } })
      assert.deepEqual(swapped.teams, [worshipA.id, media.id])
      await assert.rejects(payload.delete({ collection: 'serving-date-teams', id: extra.id, overrideAccess: false, user: wendyAccount }), /teams you lead/)
      const off = await plan({ date: third.date, teams: [media.id] })
      await payload.delete({ collection: 'serving-date-teams', id: off.id, overrideAccess: false, user: wendyAccount })

      // Requests and links: only for her team's people.
      let ip = 0
      const request = async (body: unknown, headers: Record<string, string> = {}) => {
        const req: any = await createLocalReq({}, payload)
        req.headers = new Headers({ 'cf-connecting-ip': `198.51.100.${++ip % 250}`, ...headers })
        req.url = 'http://localhost/api/test'
        req.user = null
        req.text = async () => JSON.stringify(body)
        return req as PayloadRequest
      }
      const login = async (email: string) => ({ Authorization: `JWT ${(await payload.login({ collection: 'users', data: { email, password } })).token}` })
      const wendyAuth = await login('wendy@example.invalid')
      const sent = await (await endpoint('send')(await request({ service: second.key }, wendyAuth))).json()
      assert.deepEqual(sent.sent, ['Anna Sings'])
      assert.equal((await pool.query('SELECT requested_at FROM serving_assignments WHERE id = $1', [borisSecond.id])).rows[0].requested_at, null, 'Worship B is not hers to ask')
      assert.equal((await endpoint('send')(await request({ service: second.key }, await login('plain@example.invalid')))).status, 403)
      assert.equal((await endpoint('link')(await request({ personId: carl.id }, wendyAuth))).status, 200)
      assert.equal((await endpoint('link')(await request({ personId: boris.id }, wendyAuth))).status, 403)
      assert.equal((await endpoint('reset-link')(await request({ personId: anna.id }, wendyAuth))).status, 403, 'new links stay with managers')

      // The church app's "Teams you lead": an overview of her team's dates, and the same changes as the Serving screen.
      const lead = async (body: Record<string, unknown> = {}, auth = wendyAuth) => endpoint('lead')(await request(body, auth))
      const meFor = async (auth: Record<string, string>) => (await (await endpoint('me')(await request({}, auth))).json()).schedules
      assert.equal(await meFor(wendyAuth), true, 'the app knows to show her teams')
      assert.equal(await meFor(await login('plain@example.invalid')), false)
      assert.equal((await lead({}, await login('plain@example.invalid'))).status, 403)
      let overview = await (await lead()).json()
      assert.equal(overview.manager, false)
      assert.deepEqual(overview.teams.map((row: any) => row.name), ['Worship A'])
      assert.deepEqual(overview.otherTeams.map((row: any) => row.name).sort(), ['Media', 'Worship B'])
      assert.deepEqual(overview.services.slice(0, 3).map((row: any) => row.date), [first.date, second.date, third.date])
      assert.ok(overview.services.every((row: any) => row.teams.includes(worshipA.id)), 'eight weeks of the dates her team serves')
      const onSecond = overview.services[1]
      assert.deepEqual(onSecond.assignments.map((row: any) => [row.person, row.team]), [[anna.id, worshipA.id]], 'only her team’s people')
      assert.equal(onSecond.mayReset, false, 'putting Worship B back is not hers to do')
      assert.deepEqual(overview.services[0].hints[anna.id], { away: false, sameDay: ['Worship A · Vocals'], recent: 0 }, 'already on that date')
      assert.equal(overview.services[0].hints[carl.id], undefined, 'nothing to say about Carl')
      assert.deepEqual(onSecond.hints[anna.id], { away: false, sameDay: ['Worship A · Vocals'], recent: 1 })
      overview = await (await lead({ action: 'assign', service: third.key, teamId: worshipA.id, positionId: vocalsA, personId: carl.id })).json()
      const carlThird = overview.services[2].assignments.find((row: any) => row.person === carl.id)
      assert.equal(carlThird.status, 'pending')
      overview = await (await lead({ action: 'answer', assignmentId: carlThird.id, status: 'accepted' })).json()
      assert.equal(overview.services[2].assignments[0].status, 'accepted')
      assert.ok([403, 404].includes((await lead({ action: 'answer', assignmentId: borisSecond.id, status: 'declined' })).status), 'not her team’s row')
      assert.equal((await lead({ action: 'assign', service: third.key, teamId: worshipB.id, positionId: vocalsB, personId: boris.id })).status, 403)
      overview = await (await lead({ action: 'date-teams', service: third.key, teams: [media.id] })).json()
      const third2 = overview.services.find((row: any) => row.date === third.date)
      assert.deepEqual([third2.teams, third2.changed, third2.mayReset], [[media.id], true, true], 'still listed: her team was taken off')
      assert.equal((await lead({ action: 'date-teams', service: third.key, teams: [worshipB.id, media.id] })).status, 403)
      overview = await (await lead({ action: 'date-teams', service: third.key, teams: [worshipA.id, media.id] })).json()
      assert.equal(overview.services[2].changed, false, 'choosing the usual teams again removes the change')
      overview = await (await lead({ action: 'remove', assignmentId: carlThird.id })).json()
      assert.equal(overview.services[2].assignments.length, 0)
      overview = await (await lead({ action: 'members', teamId: worshipA.id, members: [anna.id, carl.id, boris.id] })).json()
      assert.deepEqual(overview.teams[0].members, [anna.id, carl.id, boris.id])
      assert.ok([403, 404].includes((await lead({ action: 'members', teamId: worshipB.id, members: [] })).status), 'not her team')
      assert.equal((await lead({ action: 'explode' })).status, 400)

      // Giving the date its own page keeps the teams chosen for it, and the people scheduled.
      const ownerAuth = await login('owner@example.invalid')
      const separate: any = await createLocalReq({}, payload)
      separate.headers = new Headers(ownerAuth)
      separate.routeParams = { id: String(event.id), date: second.date }
      const moved = await (await separateDateResponse(separate)).json()
      assert.equal(moved.serving, 2)
      const single = await payload.findByID({ collection: 'events', id: moved.id, overrideAccess: true, depth: 0 })
      assert.deepEqual(single.servingTeams.map((row: any) => row.teams), [[worshipA.id], [media.id]])
      assert.equal((await payload.count({ collection: 'serving-date-teams', overrideAccess: true })).totalDocs, 0)
      assert.equal((await payload.findByID({ collection: 'serving-assignments', id: annaSecond.id, overrideAccess: true, depth: 0 })).event, moved.id)
    } finally {
      if (smtpHost === undefined) delete process.env.SMTP_HOST
      else process.env.SMTP_HOST = smtpHost
      if (payload) await payload.destroy()
      await pool.end()
    }
  })
