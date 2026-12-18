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
import { canOpenWorkspace, mayOpenPage, workspaceAccess, workspaceRole } from '../src/lib/workspaceAccess.ts'
import { communityRequestAccess } from '../src/lib/communityMemberRequest.ts'
import { grants, PERMISSIONS } from '../src/lib/churchPermissions.ts'
import { membershipGrantsSql } from '../src/lib/churchPermissionsSql.ts'
import { changeRoleResponse, inviteResponse } from '../src/endpoints/peopleAccess.ts'
import { sql } from 'drizzle-orm'
import serviceCore from '../packages/service-core/node.js'
import { managerServiceDocumentEndpoints } from '../src/endpoints/serviceDocuments.ts'
import { sermonPresentationEndpoints } from '../src/endpoints/sermonPresentations.ts'
import { serviceHistoryEndpoints } from '../src/endpoints/serviceHistory.ts'
import { importSermonPresentation } from '../src/components/importSermonPresentation.ts'
import { createTemplateSlide } from '../src/components/plannerTemplates.ts'
import { linkedSermonOrigin } from '../src/lib/linkedSermons.ts'
import { workspaceDoor } from '../src/lib/workspaceNavigation.ts'
import { assertDisposableLiveDatabase } from './lib/disposableLiveDatabase.ts'

const url = process.env.CHURCH_INVITES_TEST_DATABASE_URL

test('workspace door, Custom access checkboxes, and inviting from the church app',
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

      // ---- Custom access: checkboxes ----
      const custom = async (email: string, permissions: string[] | null) => {
        const user = await account(email, null)
        await payload.create({ collection: 'memberships', overrideAccess: true, data: { community: church.id, user: user.id, role: 'leader', permissions, joinedAt: new Date().toISOString() } })
        return { ...user, collection: 'users' }
      }
      const vlad = await custom('vlad@example.invalid', ['songs', 'invite', 'events', 'schedule'])
      const appOnly = await custom('apponly@example.invalid', ['schedule', 'invite'])
      const planner = await custom('planner@example.invalid', ['services'])
      const older = await custom('older@example.invalid', null)
      const asUser = (user: any) => ({ user, overrideAccess: false })
      const attempt = async (work: () => Promise<unknown>) => { try { await work(); return true } catch { return false } }
      const song = (user: any) => attempt(() => payload.create({ collection: 'songs', ...asUser(user), data: { community: church.id, title: `Song by ${user.email}` } }))
      const event = (user: any) => attempt(() => payload.create({ collection: 'events', ...asUser(user), data: { community: church.id, title: 'Picnic', startsAt: new Date().toISOString(), timeZone: 'America/Los_Angeles' } }))
      const group = (user: any) => attempt(() => payload.create({ collection: 'home-groups', ...asUser(user), data: { community: church.id, name: `Group ${user.email}`, weekday: 'tuesday', leaders: [leadPerson.id] } }))
      const plans = (user: any) => payload.find({ collection: 'service-documents', ...asUser(user), limit: 1 }).then(() => true, () => false)
      const plainUser = { ...plain, collection: 'users' }, adminUser = { ...admin, collection: 'users' }

      // Vlad: songs, events, inviting and scheduling, but not service slides.
      assert.equal(await song(vlad), true)
      assert.equal(await event(vlad), true)
      assert.equal(await song(planner), false, 'service slides alone do not add songs')
      assert.equal(await event(planner), false)
      assert.equal(await song(plainUser), false)
      assert.equal(await song(older), true, 'a leader saved before the checkboxes keeps every checkbox')
      // Home groups (and books, reading plans) are for administrators.
      assert.equal(await group(older), false)
      assert.equal(await group(adminUser), true)
      const serviceRules = (await import('../src/access.ts')).manageServiceDocuments
      const reqFor = async (user: any) => { const req: any = await createLocalReq({ user }, payload); return req }
      assert.equal(await serviceRules({ req: await reqFor(vlad) } as any), false, 'Vlad cannot open service plans')
      assert.ok(await serviceRules({ req: await reqFor(planner) } as any))
      assert.equal(await plans(vlad), false, 'Vlad cannot read service plans')
      assert.equal(await plans(planner), true)

      // The workspace: Vlad sees songs and events, not the planner; schedule/invite only stays in the app.
      const pages = async (user: any) => { const access = await workspaceAccess(await reqFor(user)); return ['/admin/collections/songs', '/admin/collections/events', '/admin/plan-service', '/admin/people', '/admin/serving'].filter(href => mayOpenPage(access, href)) }
      assert.deepEqual(await pages(vlad), ['/admin/collections/songs', '/admin/collections/events', '/admin/serving'])
      assert.deepEqual(await pages(planner), ['/admin/plan-service'])
      assert.deepEqual(await pages(appOnly), [], 'scheduling and inviting alone use the church app')
      assert.equal(await canOpenWorkspace({ req: await reqFor(appOnly) }), false)
      assert.deepEqual(await pages(adminUser), ['/admin/collections/songs', '/admin/collections/events', '/admin/plan-service', '/admin/people', '/admin/serving'])

      // The app profile and the request helper follow the checkboxes.
      const vladAuth = await login('vlad@example.invalid'), appOnlyAuth = await login('apponly@example.invalid'), plannerAuth = await login('planner@example.invalid')
      assert.deepEqual(await profile(vladAuth).then(row => [row.invite, Boolean(row.workspaceUrl)]), ['church', true])
      assert.deepEqual(await profile(appOnlyAuth).then(row => [row.invite, row.workspaceUrl]), ['church', null])
      assert.deepEqual(await profile(plannerAuth).then(row => [row.invite, Boolean(row.workspaceUrl)]), [null, true])
      const helper = await communityRequestAccess(payload, new Headers(vladAuth), church.id)
      assert.deepEqual([helper.can('songs'), helper.can('services'), helper.can('translation'), helper.administrator], [true, false, false, false])
      assert.equal((await invite({ name: 'Pia Planner', email: 'pia@example.invalid' }, plannerAuth)).status, 403, 'no "Invite people", no team: no inviting')
      assert.equal((await invite({ name: 'Ivy Invited', email: 'ivy@example.invalid' }, vladAuth)).body.outcome, 'invited')

      // The SQL version of the rule agrees with the code version for everyone and every checkbox.
      const rows = (await pool.query(`SELECT user_id, role, permissions FROM memberships WHERE community_id = $1`, [church.id])).rows
      for (const permission of PERMISSIONS) {
        const allowed = await payload.db.drizzle.execute(sql`SELECT "user_id" FROM "memberships" WHERE "community_id" = ${church.id} AND ${membershipGrantsSql([permission])}`)
        const sqlUsers = new Set((allowed.rows || []).map((row: any) => Number(row.user_id)))
        for (const row of rows) assert.equal(sqlUsers.has(Number(row.user_id)), grants({ role: row.role, permissions: row.permissions }, permission), `${row.role} ${JSON.stringify(row.permissions)} ${permission}`)
      }

      // People → Access: administrators choose Custom and its checkboxes; an invitation carries them.
      const adminAuth = await login('admin@example.invalid')
      const personOf = async (userId: number) => (await payload.find({ collection: 'people', overrideAccess: true, depth: 0, limit: 1, where: { user: { equals: userId } } })).docs[0]
      const plainPersonId = (await personOf(plain.id)).id
      const setAccess = async (body: unknown, headers: Record<string, string>, id: number) => {
        const req: any = await request(body, headers); req.routeParams = { id: String(id) }
        const response = await changeRoleResponse(req); return { status: response.status, body: await response.json() }
      }
      const changed = await setAccess({ role: 'leader', permissions: ['songs', 'media', 'nonsense'] }, adminAuth, plainPersonId)
      assert.equal(changed.status, 200, JSON.stringify(changed.body))
      assert.deepEqual([changed.body.access.role, changed.body.access.permissions], ['leader', ['songs', 'media']])
      assert.equal((await setAccess({ role: 'leader', permissions: ['songs'] }, vladAuth, plainPersonId)).status, 403, 'only owners and administrators change access')
      const newcomer = await payload.create({ collection: 'people', overrideAccess: true, data: { community: church.id, firstName: 'Ned', lastName: 'New', email: 'ned@example.invalid' } })
      const inviteReq: any = await request({ role: 'leader', permissions: ['own-sermons'], language: 'en' }, adminAuth); inviteReq.routeParams = { id: String(newcomer.id) }
      const invited = await (await inviteResponse(inviteReq)).json()
      assert.deepEqual([invited.access.state, invited.access.role, invited.access.permissions], ['invited', 'leader', ['own-sermons']])

      // ---- Preachers: "Own sermons", and services that follow a sermon ----
      const pete = await custom('pete@example.invalid', ['own-sermons'])
      await custom('paul@example.invalid', ['own-sermons'])
      const peteAuth = await login('pete@example.invalid'), paulAuth = await login('paul@example.invalid')
      const endpoints = [...managerServiceDocumentEndpoints, ...sermonPresentationEndpoints, ...serviceHistoryEndpoints]
      const call = async (method: string, path: string, headers: Record<string, string>, body?: unknown) => {
        const endpoint = endpoints.find(item => item.method === method && new RegExp(`^${item.path.replace(/:[a-zA-Z]+/g, '[^/]+')}$`).test(path))
        assert.ok(endpoint, `${method} ${path}`)
        const names = [...endpoint.path.matchAll(/:([a-zA-Z]+)/g)].map(match => match[1])
        const values = path.match(new RegExp(`^${endpoint.path.replace(/:[a-zA-Z]+/g, '([^/]+)')}$`))!.slice(1)
        const req: any = await request(body ?? {}, { ...headers, 'Content-Type': 'application/json' })
        req.routeParams = Object.fromEntries(names.map((name, index) => [name, decodeURIComponent(values[index])]))
        req.url = `http://localhost/api${path}`
        const response = await endpoint.handler(req)
        return { status: response.status, body: await response.json().catch(() => ({})) }
      }
      const today = new Date().toISOString().slice(0, 10)
      const draft = await call('post', '/community/sermon-drafts', peteAuth, { title: 'Walk in love', speaker: 'Pete', language: 'en', serviceDate: today, requestId: crypto.randomUUID() })
      assert.equal(draft.status, 201, JSON.stringify(draft.body))
      const sermonId = draft.body.syncId
      const petePerson = (await payload.find({ collection: 'people', overrideAccess: true, where: { user: { equals: pete.id } } })).docs[0]
      assert.equal(Number((await payload.findByID({ collection: 'sermons', id: draft.body.recordId, overrideAccess: true, depth: 0 })).preacher), petePerson.id, 'a preacher’s own sermon names them')
      assert.deepEqual((await call('get', '/community/sermon-presentations', peteAuth)).body.items.map((item: any) => item.syncId), [sermonId])
      assert.deepEqual((await call('get', '/community/sermon-presentations', paulAuth)).body.items, [], 'another preacher does not see it')
      assert.equal((await call('get', '/community/sermon-presentations', vladAuth)).status, 403)
      assert.equal((await call('get', `/community/sermon-presentations/${sermonId}`, paulAuth)).status, 404)
      assert.equal((await call('post', `/community/sermon-presentations/${sermonId}`, plannerAuth)).status, 403, 'service planners add sermons but do not prepare them')

      // Pete builds slides.
      const opened = await call('post', `/community/sermon-presentations/${sermonId}`, peteAuth)
      assert.equal(opened.status, 200, JSON.stringify(opened.body))
      const save = async (envelope: any, change: (project: any) => any, headers: Record<string, string>, status = envelope.status) => {
        const project = change(serviceCore.parseHeritageServiceDocumentSource(envelope.documentSource).project)
        const documentSource = serviceCore.serializeHeritageServiceDocument(serviceCore.createHeritageServiceDocument(project))
        return call('put', `/community/service-documents/${envelope.syncId}`, headers, { schemaVersion: 1, requestId: crypto.randomUUID(), syncId: envelope.syncId,
          baseSyncVersion: envelope.syncVersion, baseRevision: envelope.revision, documentSource, status, saveKind: 'manual' })
      }
      const point = (heading: string, body: string) => (project: any) => createTemplateSlide(project, { id: `p-${crypto.randomUUID()}`, template: 'point', english: { heading, body }, russian: { heading, body }, selectedId: null })
      let slides = await save(opened.body.serviceDocument, point('Love', 'Be patient'), peteAuth)
      assert.equal(slides.status, 200, JSON.stringify(slides.body))
      assert.equal((await save(slides.body.serviceDocument, point('Mine', 'Not yours'), paulAuth)).status, 403, 'another preacher cannot change it')

      // The service planner adds it to a service, following the preacher, and marks the service Ready.
      const created = await call('post', '/community/service-documents', plannerAuth, { schemaVersion: 1, requestId: crypto.randomUUID(), syncId: `service-${crypto.randomUUID()}`, title: 'Sunday', serviceDate: today })
      assert.ok([200, 201].includes(created.status), JSON.stringify(created.body))
      const picked = await call('get', `/community/sermon-presentations/${sermonId}`, plannerAuth)
      const deck = serviceCore.parseHeritageServiceDocumentSource(picked.body.serviceDocument.documentSource).project
      let service = await save(created.body.serviceDocument, project => importSermonPresentation(project, deck, picked.body.sermonDocument, null, undefined,
        { origin: linkedSermonOrigin(sermonId, picked.body.serviceDocument.revision) }).project, plannerAuth)
      assert.equal(service.status, 200, JSON.stringify(service.body))
      service = await save(service.body.serviceDocument, project => project, plannerAuth, 'ready')
      assert.equal(service.body.serviceDocument.status, 'ready')
      assert.equal((await save(service.body.serviceDocument, project => project, peteAuth)).status, 403, 'a preacher cannot change the service itself')

      // Pete saves again: the service's sermon section catches up and the service stays Ready.
      slides = await save(slides.body.serviceDocument, point('Hope', 'Hold fast'), peteAuth)
      assert.equal(slides.status, 200)
      let current: any
      for (let wait = 0; wait < 50; wait++) {
        current = (await call('get', `/community/service-documents/${service.body.serviceDocument.syncId}`, plannerAuth)).body.serviceDocument
        if (current.documentSource.includes('Hold fast')) break
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      assert.ok(current.documentSource.includes('Hold fast') && current.documentSource.includes('Be patient'), 'the service shows the preacher’s latest slides')
      assert.equal(current.status, 'ready', 'and keeps its Ready approval')
      const history = await call('get', `/community/service-documents/${current.syncId}/history`, plannerAuth)
      assert.equal(history.body.groups[0].savedBy, `${petePerson.fullName} (sermon)`, 'its history says whose sermon changed it')
    } finally {
      await payload?.destroy?.()
      await pool.end()
    }
  })
