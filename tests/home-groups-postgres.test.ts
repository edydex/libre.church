import assert from 'node:assert/strict'
import test from 'node:test'
import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { createLocalReq, getPayload, type PayloadRequest } from 'payload'
import config from '../src/payload.config.ts'
import { migrations } from '../src/migrations/index.ts'
import { homeGroupEndpoints } from '../src/endpoints/homeGroups.ts'
import { servingEndpoints } from '../src/endpoints/serving.ts'
import { servingLinkToken } from '../src/lib/servingLinks.ts'
import { upcomingMeetingDates } from '../src/lib/homeGroups.ts'
import { assertDisposableLiveDatabase } from './lib/disposableLiveDatabase.ts'
import { addDays, localDate } from '../packages/calendar-core/index.js'

const url = process.env.HOME_GROUPS_TEST_DATABASE_URL

function endpoint(list: typeof homeGroupEndpoints, path: string, method = 'post') {
  const found = list.find(item => item.path === path && item.method === method)
  assert.ok(found, `${method} ${path}`)
  return found.handler
}

test('home groups: leaders answer each week from their private link, the website shows it, and visit requests reach the leaders',
  { skip: !url, timeout: 180_000 }, async () => {
    assertDisposableLiveDatabase({ databaseUrl: url, expectedDatabase: 'heritage_home_groups_test',
      expectedMarker: 'heritage-home-groups-test-v1', variableName: 'HOME_GROUPS_TEST_DATABASE_URL' })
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
      process.env.SMTP_HOST = 'smtp.example.invalid'
      const emails: any[] = []
      payload.sendEmail = async (message: any) => { emails.push(message) }

      const church = await payload.create({ collection: 'communities', overrideAccess: true, data: { name: 'Disposable church', slug: 'local-church',
        timeZone: 'America/Los_Angeles', joinPolicy: 'invite', calendarDefaultVisibility: 'members' } })
      const other = await payload.create({ collection: 'communities', overrideAccess: true, data: { name: 'Other church', slug: 'other-church',
        timeZone: 'UTC', joinPolicy: 'invite', calendarDefaultVisibility: 'members' } })
      const password = 'disposable-local-test-password'
      const account = async (email: string, role: string) => {
        const user = await payload.create({ collection: 'users', overrideAccess: true, data: { displayName: email.split('@')[0], email, password,
          systemRole: 'member', accountProtection: 'email', syncGeneration: 1 } })
        await payload.create({ collection: 'memberships', overrideAccess: true, data: { community: church.id, user: user.id, role, joinedAt: new Date().toISOString() } })
        return user
      }
      await account('owner@example.invalid', 'owner')
      // Home groups are church administration: an administrator sets them up (Custom access cannot).
      const leader = await account('leader@example.invalid', 'admin')
      const custom = await account('custom@example.invalid', 'leader')
      const member = await account('member@example.invalid', 'member')
      const person = (data: Record<string, unknown>) => payload.create({ collection: 'people', overrideAccess: true, data: { community: church.id, ...data } })
      const pavel = await person({ firstName: 'Pavel', lastName: 'L', email: 'pavel@example.invalid', phone: '(206) 555-0101' })
      const ivan = await person({ firstName: 'Ivan', lastName: 'K', phone: '(253) 555-0102' })
      const anna = await person({ firstName: 'Anna', lastName: 'S', email: 'anna@example.invalid' })
      const stranger = await payload.create({ collection: 'people', overrideAccess: true, data: { community: other.id, firstName: 'Far', lastName: 'Away' } })

      // Church leaders set up groups; members cannot read them through the API.
      const create = (data: Record<string, unknown>) => payload.create({ collection: 'home-groups', overrideAccess: false, user: leader, data })
      await assert.rejects(create({ name: 'Wrong', weekday: 'tuesday', leaders: [stranger.id] }), /this church’s directory/)
      await assert.rejects(payload.create({ collection: 'home-groups', overrideAccess: false, user: custom, data: { name: 'Not mine', weekday: 'monday', leaders: [pavel.id] } }), /not allowed/)
      const tacoma = await create({ name: ' Tacoma ', weekday: 'tuesday', leaders: [pavel.id] })
      assert.equal(tacoma.name, 'Tacoma')
      const teens = await create({ name: 'Teens', weekday: 'friday', audience: 'teens', leaders: [ivan.id] })
      await create({ name: 'Hidden', weekday: 'monday', leaders: [anna.id], showOnWebsite: false })
      await create({ name: 'Break', weekday: 'thursday', leaders: [anna.id], active: false })
      await assert.rejects(payload.find({ collection: 'home-groups', overrideAccess: false, user: member }), /not allowed/)

      let ip = 0
      const request = async (body: unknown, extra: { headers?: Record<string, string>; params?: Record<string, string> } = {}) => {
        const req: any = await createLocalReq({}, payload)
        req.headers = new Headers({ 'cf-connecting-ip': `203.0.113.${++ip % 250}`, ...extra.headers })
        req.url = 'http://localhost/api/test'
        req.routeParams = extra.params || {}
        req.user = null
        req.text = async () => body === undefined ? '' : JSON.stringify(body)
        return req as PayloadRequest
      }
      const list = async () => (await (await endpoint(homeGroupEndpoints, '/community/groups', 'get')(await request(undefined))).json())
      const today = localDate(new Date(), 'America/Los_Angeles')
      const nextTuesday = upcomingMeetingDates('tuesday', today, 1)[0]

      // The website lists visible, active groups with leaders' names only: no phones, emails or private fields.
      const first = await list()
      assert.deepEqual(first.groups.map((group: any) => group.name), ['Tacoma', 'Teens'])
      assert.deepEqual(first.groups[0].leaders, ['Pavel L'])
      assert.deepEqual(first.groups[0].next, { date: nextTuesday, status: 'unknown', note: null })
      assert.doesNotMatch(JSON.stringify(first), /555-01|@example\.invalid/)

      // Pavel answers from his private link (the same link as his serving schedule).
      const token = servingLinkToken(pavel.id, 1)
      const call = async (path: string, body: Record<string, unknown>, value = token) => endpoint(servingEndpoints, `/community/serving/${path}`)(await request({ token: value, ...body }))
      const page = await (await call('me', {})).json()
      assert.deepEqual(page.groups.map((group: any) => [group.name, group.dates[0].date, group.dates[0].status]), [['Tacoma', nextTuesday, 'unknown']])
      assert.equal(page.groups[0].dates.length, 4)
      await call('group-week', { groupId: tacoma.id, date: nextTuesday, status: 'meeting', note: '  Pavel’s house,   7pm ' })
      assert.deepEqual((await list()).groups[0].next, { date: nextTuesday, status: 'meeting', note: 'Pavel’s house, 7pm' })
      await call('group-week', { groupId: tacoma.id, date: nextTuesday, status: 'not-meeting', note: '' })
      assert.deepEqual((await list()).groups[0].next, { date: nextTuesday, status: 'not-meeting', note: null })
      assert.equal((await call('group-week', { groupId: tacoma.id, date: addDays(nextTuesday, 1), status: 'meeting' })).status, 400, 'only the group’s own days')
      assert.equal((await call('group-week', { groupId: teens.id, date: upcomingMeetingDates('friday', today, 1)[0], status: 'meeting' })).status, 404, 'only groups they lead')
      await call('group-week', { groupId: tacoma.id, date: nextTuesday, status: null })
      assert.equal((await list()).groups[0].next.status, 'unknown')

      // Church managers can answer from the workspace; members cannot.
      const login = async (email: string) => ({ Authorization: `JWT ${(await payload.login({ collection: 'users', data: { email, password } })).token}` })
      const week = endpoint(homeGroupEndpoints, '/community/groups/:id/week')
      const nextFriday = upcomingMeetingDates('friday', today, 1)[0]
      assert.equal((await week(await request({ date: nextFriday, status: 'meeting' }, { headers: await login('member@example.invalid'), params: { id: String(teens.id) } }))).status, 403)
      assert.equal((await week(await request({ date: nextFriday, status: 'meeting', note: 'Church basement' }, { headers: await login('leader@example.invalid'), params: { id: String(teens.id) } }))).status, 200)
      assert.deepEqual((await list()).groups[1].next, { date: nextFriday, status: 'meeting', note: 'Church basement' })

      // Visit requests go to the group's leaders, or to the church's owners when no leader has an email.
      const visit = endpoint(homeGroupEndpoints, '/community/groups/:id/visit')
      const ask = async (groupId: number, body: Record<string, unknown>) => visit(await request(body, { params: { id: String(groupId) } }))
      assert.equal((await ask(tacoma.id, { name: 'Bot', contact: 'bot@example.invalid', website: 'http://spam' })).status, 400)
      assert.equal((await ask(tacoma.id, { name: 'Visitor', contact: 'soon' })).status, 400)
      assert.equal((await ask(tacoma.id, { name: 'Visitor Smith', contact: 'visitor@example.invalid', message: 'Can I bring my kids?' })).status, 200)
      assert.equal(emails.length, 1)
      assert.equal(emails[0].to, 'pavel@example.invalid')
      assert.equal(emails[0].replyTo, 'visitor@example.invalid')
      assert.match(emails[0].text, /Visitor Smith would like to visit your Tuesday home group \(Tacoma\)/)
      assert.match(emails[0].text, /Can I bring my kids\?/)
      assert.equal((await ask(teens.id, { name: 'Parent', contact: '(206) 555-0199' })).status, 200)
      assert.equal(emails.at(-1).to, 'owner@example.invalid', 'Ivan has no email, so the owner hears about it')
      const hidden = (await payload.find({ collection: 'home-groups', overrideAccess: true, where: { name: { equals: 'Hidden' } } })).docs[0]
      assert.equal((await ask(hidden.id, { name: 'Visitor', contact: 'visitor@example.invalid' })).status, 404)

      // A group's weeks go with it; a removed leader leaves the group.
      await call('group-week', { groupId: tacoma.id, date: nextTuesday, status: 'meeting' })
      await payload.delete({ collection: 'people', id: pavel.id, overrideAccess: true })
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM home_groups_rels WHERE people_id = $1', [pavel.id])).rows[0].n, 0)
      await payload.delete({ collection: 'home-groups', id: tacoma.id, overrideAccess: true })
      assert.equal((await pool.query('SELECT count(*)::int AS n FROM home_group_weeks WHERE group_id = $1', [tacoma.id])).rows[0].n, 0)
    } finally {
      if (smtpHost === undefined) delete process.env.SMTP_HOST
      else process.env.SMTP_HOST = smtpHost
      if (payload) await payload.destroy()
      await pool.end()
    }
  })
