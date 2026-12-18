import assert from 'node:assert/strict'
import test from 'node:test'
import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { createLocalReq, getPayload, type PayloadRequest } from 'payload'
import config from '../src/payload.config.ts'
import { migrations } from '../src/migrations/index.ts'
import { cancelInviteResponse, changeRoleResponse, inviteResponse } from '../src/endpoints/peopleAccess.ts'
import { assertDisposableLiveDatabase } from './lib/disposableLiveDatabase.ts'

const url = process.env.PEOPLE_ACCESS_TEST_DATABASE_URL

test('People access: church owners and administrators change roles and invite from the directory, within the rules',
  { skip: !url, timeout: 240_000 }, async () => {
    assertDisposableLiveDatabase({ databaseUrl: url, expectedDatabase: 'heritage_people_access_test',
      expectedMarker: 'heritage-people-access-test-v1', variableName: 'PEOPLE_ACCESS_TEST_DATABASE_URL' })
    const pool = new Pool({ connectionString: url })
    const db = drizzle(pool)
    const mail: Array<{ to: unknown; subject?: string }> = []
    let failMail = false
    let payload: any
    try {
      await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
      for (const migration of migrations) await migration.up({ db } as never)
      const resolved = await config
      resolved.db = postgresAdapter({ pool: { connectionString: url }, push: false }) as typeof resolved.db
      resolved.typescript.autoGenerate = false
      // Invitation emails are captured, never sent.
      resolved.email = (() => ({ name: 'captured-test-mail', defaultFromAddress: 'church@example.invalid', defaultFromName: 'Test church',
        sendEmail: async (message: any) => { if (failMail) throw new Error('private SMTP error'); mail.push(message); return {} } })) as any
      payload = await getPayload({ config })

      const church = await payload.create({ collection: 'communities', overrideAccess: true, data: { name: 'Disposable church', slug: 'local-church',
        timeZone: 'America/Los_Angeles', joinPolicy: 'invite', calendarDefaultVisibility: 'public' } })
      const password = 'disposable-local-test-password'
      const account = async (email: string, role: string | null, systemRole = 'member') => {
        const user = await payload.create({ collection: 'users', overrideAccess: true, data: { displayName: email.split('@')[0], email, password,
          systemRole, accountProtection: 'email', syncGeneration: 1 } })
        if (role) await payload.create({ collection: 'memberships', overrideAccess: true, data: { community: church.id, user: user.id, role, joinedAt: new Date().toISOString() } })
        return user
      }
      const owner = await account('owner@example.invalid', 'owner')
      await account('admin@example.invalid', 'admin')
      const admin2 = await account('admin2@example.invalid', 'admin')
      const leader = await account('leader@example.invalid', 'leader')
      const member = await account('member@example.invalid', 'member')
      const server = await account('server@example.invalid', null, 'system-admin')
      const login = async (email: string) => ({ Authorization: `JWT ${(await payload.login({ collection: 'users', data: { email, password } })).token}` })
      // Each new member got a directory entry; two more people are only in the directory.
      const personFor = async (userId: number) => (await payload.find({ collection: 'people', overrideAccess: true, depth: 0, limit: 1, where: { user: { equals: userId } } })).docs[0]
      const newcomer = await payload.create({ collection: 'people', overrideAccess: true, data: { community: church.id, firstName: 'Nina', lastName: 'New', email: 'Nina@Example.invalid', status: 'visitor' } })
      const noEmail = await payload.create({ collection: 'people', overrideAccess: true, data: { community: church.id, firstName: 'Ivan', lastName: 'Phone', status: 'attender' } })
      const roleOf = async (userId: number) => (await payload.find({ collection: 'memberships', overrideAccess: true, depth: 0, limit: 1,
        where: { and: [{ community: { equals: church.id } }, { user: { equals: userId } }] } })).docs[0]?.role

      const request = async (body: unknown, headers: Record<string, string>, params: Record<string, string>) => {
        const req: any = await createLocalReq({}, payload)
        req.headers = new Headers(headers)
        req.routeParams = params
        req.user = null
        req.text = async () => body === undefined ? '' : JSON.stringify(body)
        return req as PayloadRequest
      }
      const setRole = async (headers: Record<string, string>, personId: number, role: string) => {
        const response = await changeRoleResponse(await request({ role }, headers, { id: String(personId) }))
        return { status: response.status, body: await response.json() }
      }
      const invite = async (headers: Record<string, string>, personId: number, role: string) => {
        const response = await inviteResponse(await request({ role, language: 'en' }, headers, { id: String(personId) }))
        return { status: response.status, body: await response.json() }
      }

      const memberPerson = await personFor(member.id), leaderPerson = await personFor(leader.id), ownerPerson = await personFor(owner.id)
      const adminHeaders = await login('admin@example.invalid')
      const adminPerson = await personFor((await payload.find({ collection: 'users', overrideAccess: true, where: { email: { equals: 'admin@example.invalid' } } })).docs[0].id)

      // Only a workspace sign-in by an owner or administrator may change access.
      assert.equal((await setRole({}, memberPerson.id, 'leader')).status, 401)
      assert.equal((await setRole(await login('member@example.invalid'), memberPerson.id, 'leader')).status, 403)
      assert.equal((await setRole(await login('leader@example.invalid'), memberPerson.id, 'leader')).status, 403)
      assert.equal(await roleOf(member.id), 'member')

      // An administrator changes others, including other administrators, but never themselves or the owner.
      const promoted = await setRole(adminHeaders, memberPerson.id, 'leader')
      assert.deepEqual([promoted.status, promoted.body.access], [200, { state: 'account', role: 'leader', serverAdmin: false, self: false, permissions: ['schedule', 'invite', 'events', 'signups', 'songs', 'media', 'services', 'sermons', 'own-sermons', 'translation'] }])
      assert.equal(await roleOf(member.id), 'leader')
      assert.equal((await setRole(adminHeaders, leaderPerson.id, 'admin')).status, 200)
      assert.equal(await roleOf(leader.id), 'admin')
      assert.equal((await setRole(adminHeaders, (await personFor(admin2.id)).id, 'member')).status, 200)
      assert.equal(await roleOf(admin2.id), 'member')
      const self = await setRole(adminHeaders, adminPerson.id, 'member')
      assert.equal(self.status, 400)
      assert.match(self.body.error, /your own access/)
      const ownerChange = await setRole(adminHeaders, ownerPerson.id, 'member')
      assert.equal(ownerChange.status, 400)
      assert.match(ownerChange.body.error, /owner/)
      assert.equal(await roleOf(owner.id), 'owner')
      assert.equal((await setRole(adminHeaders, memberPerson.id, 'owner')).status, 400, 'nobody is made owner here')
      assert.equal(await roleOf(member.id), 'leader')
      assert.equal((await setRole(adminHeaders, noEmail.id, 'leader')).status, 409, 'no account yet: invite instead')
      assert.equal((await setRole(adminHeaders, 999999, 'leader')).status, 404)

      // The owner can take administrator access away.
      assert.equal((await setRole(await login('owner@example.invalid'), leaderPerson.id, 'leader')).status, 200)
      assert.equal(await roleOf(leader.id), 'leader')

      // Inviting from the directory sends the email and shows the invitation on the person.
      const leaderHeaders = await login('leader@example.invalid')
      assert.equal((await invite(leaderHeaders, newcomer.id, 'member')).status, 403)
      const invited = await invite(adminHeaders, newcomer.id, 'leader')
      assert.equal(invited.status, 200)
      assert.equal(invited.body.access.state, 'invited')
      assert.equal(invited.body.access.role, 'leader')
      assert.ok(invited.body.access.sentAt)
      assert.equal(mail.length, 1)
      assert.match(JSON.stringify(mail[0].to), /nina@example\.invalid/i)
      const saved = (await payload.find({ collection: 'community-invites', overrideAccess: true, where: { email: { equals: 'nina@example.invalid' } } })).docs
      assert.deepEqual([saved.length, saved[0].role, saved[0].active, saved[0].displayName], [1, 'leader', true, 'Nina New'])
      const resent = await invite(adminHeaders, newcomer.id, 'admin')
      assert.deepEqual([resent.status, resent.body.access.role, mail.length], [200, 'admin', 2], 'sending again resends, with the new access')
      assert.equal((await payload.find({ collection: 'community-invites', overrideAccess: true, where: { email: { equals: 'nina@example.invalid' } } })).totalDocs, 1)
      assert.equal((await invite(adminHeaders, noEmail.id, 'member')).status, 400, 'no email to send to')
      assert.equal((await invite(adminHeaders, memberPerson.id, 'member')).status, 409, 'already has an account')
      assert.equal((await invite(adminHeaders, newcomer.id, 'owner')).status, 400)

      // A mail failure saves nothing and says why.
      const another = await payload.create({ collection: 'people', overrideAccess: true, data: { community: church.id, firstName: 'Olga', email: 'olga@example.invalid', status: 'member' } })
      failMail = true
      const failed = await invite(adminHeaders, another.id, 'member')
      failMail = false
      assert.equal(failed.status, 503)
      assert.match(failed.body.error, /could not be sent/)
      assert.doesNotMatch(failed.body.error, /private SMTP/)
      assert.equal((await payload.find({ collection: 'community-invites', overrideAccess: true, where: { email: { equals: 'olga@example.invalid' } } })).totalDocs, 0)

      // Cancelling: owners and administrators only.
      const cancel = async (headers: Record<string, string>, id: number) => (await cancelInviteResponse(await request(undefined, headers, { id: String(id) }))).status
      assert.equal(await cancel(leaderHeaders, saved[0].id), 403)
      assert.equal(await cancel(adminHeaders, saved[0].id), 200)
      assert.equal((await payload.findByID({ collection: 'community-invites', id: saved[0].id, overrideAccess: true })).active, false)
      assert.equal(mail.length, 2, 'cancelling sends nothing')
      assert.equal(await cancel(adminHeaders, 999999), 404)

      // The server's administrator may change the owner too (they run the whole server).
      const serverHeaders = await login('server@example.invalid')
      assert.equal((await setRole(serverHeaders, ownerPerson.id, 'admin')).status, 200)
      assert.equal(await roleOf(owner.id), 'admin')
      assert.ok(server.id)
    } finally {
      if (payload) await payload.destroy()
      await pool.end()
    }
  })
