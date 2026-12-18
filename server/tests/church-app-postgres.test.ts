import assert from 'node:assert/strict'
import test from 'node:test'
import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { createLocalReq, getPayload, type PayloadRequest } from 'payload'
import config from '../src/payload.config.ts'
import { migrations } from '../src/migrations/index.ts'
import { authEndpoints } from '../src/endpoints/auth.ts'
import { servingEndpoints } from '../src/endpoints/serving.ts'
import { assertDisposableLiveDatabase } from './lib/disposableLiveDatabase.ts'

const url = process.env.CHURCH_APP_TEST_DATABASE_URL

test('libre.church: sign-in links open the church app, and a signed-in member answers for their own serving',
  { skip: !url, timeout: 240_000 }, async () => {
    assertDisposableLiveDatabase({ databaseUrl: url, expectedDatabase: 'heritage_church_app_test',
      expectedMarker: 'heritage-church-app-test-v1', variableName: 'CHURCH_APP_TEST_DATABASE_URL' })
    const pool = new Pool({ connectionString: url })
    const db = drizzle(pool)
    const mail: Array<{ to: unknown; html?: string; text?: string }> = []
    let payload: any
    try {
      await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
      for (const migration of migrations) await migration.up({ db } as never)
      const resolved = await config
      resolved.db = postgresAdapter({ pool: { connectionString: url }, push: false }) as typeof resolved.db
      resolved.typescript.autoGenerate = false
      resolved.email = (() => ({ name: 'captured-test-mail', defaultFromAddress: 'church@example.invalid', defaultFromName: 'Test church',
        sendEmail: async (message: any) => { mail.push(message); return {} } })) as any
      payload = await getPayload({ config })
      // The church app may call every church's server from its own address.
      assert.ok((resolved.cors as string[]).includes('https://libre.church'))

      const church = await payload.create({ collection: 'communities', overrideAccess: true, data: { name: 'Disposable church', slug: 'local-church',
        timeZone: 'America/Los_Angeles', joinPolicy: 'invite', calendarDefaultVisibility: 'public' } })
      const account = async (email: string, role: string) => {
        const user = await payload.create({ collection: 'users', overrideAccess: true, data: { displayName: email.split('@')[0], email,
          password: 'disposable-local-test-password', systemRole: 'member', accountProtection: 'email', syncGeneration: 1 } })
        await payload.create({ collection: 'memberships', overrideAccess: true, data: { community: church.id, user: user.id, role, joinedAt: new Date().toISOString() } })
        return user
      }
      const leader = await account('leader@example.invalid', 'leader')
      const anna = await account('anna@example.invalid', 'member')
      const annaPerson = (await payload.find({ collection: 'people', overrideAccess: true, where: { user: { equals: anna.id } } })).docs[0]
      assert.ok(annaPerson, 'every member has a directory entry')

      let ip = 0
      const call = async (endpoints: any[], path: string, body: unknown, headers: Record<string, string> = {}) => {
        const handler = endpoints.find(item => item.path === path)!.handler
        const req: any = await createLocalReq({}, payload)
        req.method = 'POST'
        req.headers = new Headers({ 'content-type': 'application/json', 'cf-connecting-ip': `198.51.100.${++ip}`, ...headers })
        req.url = `http://localhost/api${path}`
        req.user = null
        req.json = async () => body
        req.text = async () => JSON.stringify(body)
        const response = await handler(req as PayloadRequest)
        return { status: response.status, body: await response.json().catch(() => null) }
      }
      const device = { deviceId: 'libre-church-test-device-0001', deviceName: 'libre.church on a phone', platform: 'web' }
      const linkIn = (message: { html?: string; text?: string }) => String(message.text || message.html || '').match(/https?:\/\/[^\s"'<>]+callback\?[^\s"'<>]+/)?.[0]?.replaceAll('&amp;', '&') || ''

      // Unknown apps get the usual link, and reading sync stays in the Bible app.
      await call(authEndpoints, '/community/auth/magic-link', { email: 'anna@example.invalid', flow: 'community', app: 'https://evil.example', ...device })
      assert.match(linkIn(mail.at(-1)!), /^https:\/\/heritage\.faith\/#\/community\/callback\?/)
      await call(authEndpoints, '/community/auth/magic-link', { email: 'anna@example.invalid', flow: 'sync', app: 'church', ...device })
      assert.match(linkIn(mail.at(-1)!), /^https:\/\/heritage\.faith\/#\/community\/callback\?.*flow=sync/)
      // A sign-in link asked for by libre.church opens libre.church (a newer link replaces older ones).
      assert.equal((await call(authEndpoints, '/community/auth/magic-link', { email: 'anna@example.invalid', flow: 'community', app: 'church', ...device })).status, 202)
      const churchLink = new URL(linkIn(mail.at(-1)!))
      assert.equal(`${churchLink.origin}${churchLink.pathname}`, 'https://libre.church/callback')
      assert.equal(churchLink.searchParams.get('server'), 'http://127.0.0.1:3000')
      assert.equal(churchLink.searchParams.get('flow'), 'community')

      // The link from the church-app email becomes a session, like in the Bible app.
      const session = await call(authEndpoints, '/community/auth/session', { token: churchLink.searchParams.get('token') })
      assert.equal(session.status, 200)
      assert.ok(session.body.token)
      const signedIn = { Authorization: `Community ${session.body.token}` }

      // Something to serve on: Sunday service, Anna on the welcome team.
      const event = await payload.create({ collection: 'events', overrideAccess: false, user: leader, data: { community: church.id, title: 'Sunday service',
        startsAt: '2099-01-04T18:00:00.000Z', endsAt: '2099-01-04T19:30:00.000Z', timeZone: 'America/Los_Angeles', visibility: 'public', recurrence: 'weekly' } })
      const team = await payload.create({ collection: 'teams', overrideAccess: false, user: leader, data: { name: 'Welcome', positions: [{ name: 'Greeter', needed: 2 }], members: [annaPerson.id] } })
      await payload.update({ collection: 'events', id: event.id, overrideAccess: true, data: { servingTeams: [{ teams: [team.id] }] } })
      const assignment = await payload.create({ collection: 'serving-assignments', overrideAccess: false, user: leader, data: { event: event.id, date: '2099-01-11',
        team: team.id, positionId: team.positions[0].id, person: annaPerson.id } })

      // Signed in, Anna sees and answers her own serving; no private link needed.
      assert.equal((await call(servingEndpoints, '/community/serving/me', {})).status, 401)
      const mine = await call(servingEndpoints, '/community/serving/me', {}, signedIn)
      assert.equal(mine.status, 200)
      assert.deepEqual(mine.body.assignments.map((row: any) => [row.id, row.title, row.team, row.position, row.status]),
        [[assignment.id, 'Sunday service', 'Welcome', 'Greeter', 'pending']])
      const answered = await call(servingEndpoints, '/community/serving/respond', { assignmentId: assignment.id, answer: 'accepted' }, signedIn)
      assert.equal(answered.status, 200, JSON.stringify(answered.body))
      assert.equal(answered.body.assignments[0].status, 'accepted')
      const away = await call(servingEndpoints, '/community/serving/away', { startDate: '2099-02-01', endDate: '2099-02-08', reason: 'Trip' }, signedIn)
      assert.equal(away.status, 200, JSON.stringify(away.body))
      assert.deepEqual(away.body.away.map((row: any) => [row.startDate, row.endDate]), [['2099-02-01', '2099-02-08']])

      // Someone signed in but not in the directory is told what to do; a revoked session no longer works.
      const loner = await account('loner@example.invalid', 'member')
      await payload.delete({ collection: 'people', where: { user: { equals: loner.id } }, overrideAccess: true })
      await call(authEndpoints, '/community/auth/magic-link', { email: 'loner@example.invalid', flow: 'community', app: 'church', ...device, deviceId: 'libre-church-test-device-0002' })
      const lonerSession = await call(authEndpoints, '/community/auth/session', { token: new URL(linkIn(mail.at(-1)!)).searchParams.get('token') })
      const notListed = await call(servingEndpoints, '/community/serving/me', {}, { Authorization: `Community ${lonerSession.body.token}` })
      assert.equal(notListed.status, 404)
      assert.match(notListed.body.error, /church directory/)
      assert.equal((await call(authEndpoints, '/community/auth/logout', {}, signedIn)).status, 200)
      assert.equal((await call(servingEndpoints, '/community/serving/me', {}, signedIn)).status, 401)
    } finally {
      if (payload) await payload.destroy()
      await pool.end()
    }
  })
