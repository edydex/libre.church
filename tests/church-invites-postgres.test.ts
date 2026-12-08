import assert from 'node:assert/strict'
import test from 'node:test'
import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { createLocalReq, getPayload, type PayloadRequest } from 'payload'
import config from '../src/payload.config.ts'
import { migrations } from '../src/migrations/index.ts'
import { churchInviteResponse } from '../src/endpoints/churchInvites.ts'
import { meEndpoints } from '../src/endpoints/me.ts'
import { canOpenWorkspace, workspaceRole } from '../src/lib/workspaceAccess.ts'
import { workspaceDoor } from '../src/lib/workspaceNavigation.ts'
import { assertDisposableLiveDatabase } from './lib/disposableLiveDatabase.ts'

const url = process.env.CHURCH_INVITES_TEST_DATABASE_URL

test('workspace door: owners, administrators and leaders open the admin panel; Basic members use the church app',
  { skip: !url, timeout: 240_000 }, async () => {
    assertDisposableLiveDatabase({ databaseUrl: url, expectedDatabase: 'heritage_church_invites_test',
      expectedMarker: 'heritage-church-invites-test-v1', variableName: 'CHURCH_INVITES_TEST_DATABASE_URL' })
    const pool = new Pool({ connectionString: url })
    const db = drizzle(pool)
    const mail: Array<{ to: unknown; subject?: string; text?: string; html?: string }> = []
    let payload: any
    try {
      await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
      for (const migration of migrations) await migration.up({ db } as never)
      const resolved = await config
      resolved.db = postgresAdapter({ pool: { connectionString: url }, push: false }) as typeof resolved.db
      resolved.typescript.autoGenerate = false
      // Invitation emails are captured, never sent.
      resolved.email = (() => ({ name: 'captured-test-mail', defaultFromAddress: 'church@example.invalid', defaultFromName: 'Test church',
        sendEmail: async (message: any) => { mail.push(message); return {} } })) as any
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
      const admin = await account('admin@example.invalid', 'admin')
      const leader = await account('leader@example.invalid', 'leader')
      const teamLeader = await account('teamlead@example.invalid', 'member')
      const plain = await account('plain@example.invalid', 'member')
      const outsider = await account('outsider@example.invalid', null)
      const server = await account('server@example.invalid', null, 'system-admin')
      const personFor = async (userId: number) => (await payload.find({ collection: 'people', overrideAccess: true, depth: 0, limit: 1, where: { user: { equals: userId } } })).docs[0]
      const leadPerson = await personFor(teamLeader.id), plainPerson = await personFor(plain.id)
      const team = (name: string, data: Record<string, unknown>) => payload.create({ collection: 'teams', overrideAccess: true,
        data: { community: church.id, name, positions: [{ name: 'Camera', needed: 1 }], ...data } })
      const media = await team('Media', { leaders: [leadPerson.id], members: [leadPerson.id] })
      const worship = await team('Worship', { members: [] })

      // The admin panel's door, and what each custom page does with an account the workspace is not for.
      const door = async (user: any) => {
        const req: any = await createLocalReq({ user: user ? { ...user, collection: 'users' } : undefined }, payload)
        return { role: await workspaceRole(req), open: await canOpenWorkspace({ req }) }
      }
      assert.deepEqual(await door(owner), { role: 'owner', open: true })
      assert.deepEqual(await door(admin), { role: 'admin', open: true })
      assert.deepEqual(await door(leader), { role: 'leader', open: true })
      assert.deepEqual(await door(server), { role: 'server', open: true })
      assert.deepEqual(await door(teamLeader), { role: null, open: false })
      assert.deepEqual(await door(plain), { role: null, open: false })
      assert.deepEqual(await door(outsider), { role: null, open: false })
      assert.deepEqual(await door(null), { role: null, open: false })
      const page = (user: unknown, canAccessAdmin: boolean) => ({ req: { user }, permissions: { canAccessAdmin } })
      assert.equal(workspaceDoor(page(null, false), '/admin/people'), '/admin/login?redirect=%2Fadmin%2Fpeople')
      assert.equal(workspaceDoor(page(plain, false), '/admin/people'), '/admin/unauthorized')
      assert.equal(workspaceDoor(page(leader, true), '/admin/people'), null)
      // A paired SyncShow window opens the planner without a workspace sign-in; a Basic sign-in still may not.
      assert.equal(workspaceDoor(page(null, false), '/admin/plan-service', {}, { signedOutAllowed: true }), null)
      assert.equal(workspaceDoor(page(plain, false), '/admin/plan-service', {}, { signedOutAllowed: true }), '/admin/unauthorized')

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
      const invite = async (body: Record<string, unknown>, headers: Record<string, string>) => {
        const response = await churchInviteResponse(await request(body, headers))
        return { status: response.status, body: await response.json() }
      }
      const profile = async (headers: Record<string, string>) => (await meEndpoints[0].handler(await request({}, headers) as never)).json()
      const leadAuth = await login('teamlead@example.invalid'), leaderAuth = await login('leader@example.invalid'), plainAuth = await login('plain@example.invalid')

      // The profile tells the app who may invite, and who also works in the workspace.
      assert.deepEqual(await profile(leaderAuth).then(row => [row.invite, Boolean(row.workspaceUrl)]), ['church', true])
      assert.deepEqual(await profile(leadAuth).then(row => [row.invite, row.workspaceUrl]), ['team', null])
      assert.deepEqual(await profile(plainAuth).then(row => [row.invite, row.workspaceUrl]), [null, null])

      // Who may invite.
      const nina = { name: 'Nina New', email: 'Nina@Example.invalid', language: 'en' }
      assert.equal((await invite(nina, {})).status, 401)
      assert.equal((await invite(nina, plainAuth)).status, 403)
      assert.equal((await invite(nina, leadAuth)).status, 403, 'a team leader invites onto their own team')
      assert.equal((await invite({ ...nina, teamId: worship.id }, leadAuth)).status, 403)
      assert.equal((await invite({ ...nina, email: 'not-an-email', teamId: media.id }, leadAuth)).status, 400)
      assert.equal((await invite({ ...nina, name: '', teamId: media.id }, leadAuth)).status, 400, 'a new person needs a name')
      assert.equal(mail.length, 0)

      // A team leader invites Nina onto Media: she is in the directory and on the team, with a Basic invitation for a week.
      const first = await invite({ ...nina, teamId: media.id }, leadAuth)
      assert.equal(first.status, 200, JSON.stringify(first.body))
      assert.equal(first.body.outcome, 'invited')
      assert.equal(first.body.team.name, 'Media')
      const ninaPerson = await payload.findByID({ collection: 'people', id: first.body.person.id, overrideAccess: true, depth: 0 })
      assert.deepEqual([ninaPerson.firstName, ninaPerson.lastName, ninaPerson.email], ['Nina', 'New', 'nina@example.invalid'])
      assert.ok((await payload.findByID({ collection: 'teams', id: media.id, overrideAccess: true, depth: 0 })).members.includes(ninaPerson.id))
      const ninaInvite = (await payload.find({ collection: 'community-invites', overrideAccess: true, depth: 0, where: { email: { equals: 'nina@example.invalid' } } })).docs[0]
      assert.deepEqual([ninaInvite.role, ninaInvite.active], ['member', true])
      assert.equal(mail.length, 1)
      assert.match(String(mail[0].text), /https:\/\/libre\.church\/callback\?server=/, 'a Basic invitation opens the church app')
      assert.match(String(mail[0].text), /works for 7 days/)
      assert.match(String(mail[0].text), /when you serve/)
      const challenge = (await pool.query(`SELECT c.expires_at FROM community_auth_challenges c JOIN users u ON u.id = c.user_id WHERE u.email = 'nina@example.invalid'`)).rows[0]
      const days = (new Date(challenge.expires_at).getTime() - Date.now()) / 86_400_000
      assert.ok(days > 6.9 && days <= 7, `the invitation link lasts a week, not ${days} days`)

      // Sending again resends; it never makes a second directory entry or a second team place.
      const again = await invite({ ...nina, teamId: media.id }, leadAuth)
      assert.equal(again.body.outcome, 'resent')
      assert.equal(again.body.person.id, ninaPerson.id)
      assert.equal(mail.length, 2)
      assert.equal((await payload.count({ collection: 'people', overrideAccess: true, where: { email: { equals: 'nina@example.invalid' } } })).totalDocs, 1)
      assert.equal((await payload.findByID({ collection: 'teams', id: media.id, overrideAccess: true, depth: 0 })).members.filter((id: number) => id === ninaPerson.id).length, 1)

      // Someone already in the church is added to the team and not emailed.
      const member = await invite({ name: 'whoever', email: 'plain@example.invalid', teamId: media.id }, leadAuth)
      assert.deepEqual([member.body.outcome, member.body.person.id], ['member', plainPerson.id])
      assert.ok((await payload.findByID({ collection: 'teams', id: media.id, overrideAccess: true, depth: 0 })).members.includes(plainPerson.id))
      assert.equal(mail.length, 2)

      // An invitation with more access that is still waiting is left alone: no downgrade, no email.
      await payload.create({ collection: 'community-invites', overrideAccess: true, context: { skipInvitationEmail: true },
        data: { community: church.id, email: 'future-admin@example.invalid', role: 'admin', active: true, sendEmailNow: false } })
      const waiting = await invite({ name: 'Future Admin', email: 'future-admin@example.invalid', teamId: media.id }, leadAuth)
      assert.equal(waiting.body.outcome, 'waiting')
      assert.equal((await payload.find({ collection: 'community-invites', overrideAccess: true, depth: 0, where: { email: { equals: 'future-admin@example.invalid' } } })).docs[0].role, 'admin')
      assert.equal(mail.length, 2)

      // A church leader invites anyone, onto any team or none, and still only with Basic access.
      const church1 = await invite({ name: 'Oleg Visitor', email: 'oleg@example.invalid', language: 'ru', role: 'admin' }, leaderAuth)
      assert.deepEqual([church1.status, church1.body.outcome, church1.body.team], [200, 'invited', null])
      assert.equal((await payload.find({ collection: 'community-invites', overrideAccess: true, depth: 0, where: { email: { equals: 'oleg@example.invalid' } } })).docs[0].role, 'member')
      assert.match(String(mail[2].text), /приложение церкви/)
      assert.match(String(mail[2].text), /7 дней/)
      assert.equal((await invite({ name: 'Wes Worship', email: 'wes@example.invalid', teamId: worship.id }, leaderAuth)).body.outcome, 'invited')

      // The same address cannot be emailed over and over.
      for (let index = 0; index < 2; index++) await invite({ name: 'Wes Worship', email: 'wes@example.invalid', teamId: worship.id }, leaderAuth)
      assert.equal((await invite({ name: 'Wes Worship', email: 'wes@example.invalid', teamId: worship.id }, leaderAuth)).status, 429)
    } finally {
      await payload?.destroy?.()
      await pool.end()
    }
  })
