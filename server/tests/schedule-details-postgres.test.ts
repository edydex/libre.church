import assert from 'node:assert/strict'
import test from 'node:test'
import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { createLocalReq, getPayload, type PayloadRequest } from 'payload'
import sharp from 'sharp'
import config from '../src/payload.config.ts'
import { migrations } from '../src/migrations/index.ts'
import { meEndpoints } from '../src/endpoints/me.ts'
import { servingEndpoints } from '../src/endpoints/serving.ts'
import { servicesBetween } from '../src/lib/serving.ts'
import { assertDisposableLiveDatabase } from './lib/disposableLiveDatabase.ts'
import { addDays, localDate } from '../packages/calendar-core/index.js'

const url = process.env.CHURCH_APP_TEST_DATABASE_URL

test('libre.church: a member’s profile photo, and one service date with its teams and order of service',
  { skip: !url, timeout: 240_000 }, async () => {
    assertDisposableLiveDatabase({ databaseUrl: url, expectedDatabase: 'heritage_church_app_test',
      expectedMarker: 'heritage-church-app-test-v1', variableName: 'CHURCH_APP_TEST_DATABASE_URL' })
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
      payload.collections['people-photos'].config.upload.staticDir = `/tmp/heritage-people-photos-test-${process.pid}`

      const church = await payload.create({ collection: 'communities', overrideAccess: true, data: { name: 'Disposable church', slug: 'local-church',
        timeZone: 'America/Los_Angeles', joinPolicy: 'invite', calendarDefaultVisibility: 'members' } })
      const password = 'disposable-local-test-password'
      const account = async (email: string, displayName: string, role: string) => {
        const user = await payload.create({ collection: 'users', overrideAccess: true, data: { displayName, email, password,
          systemRole: 'member', accountProtection: 'email', syncGeneration: 1 } })
        await payload.create({ collection: 'memberships', overrideAccess: true, data: { community: church.id, user: user.id, role, joinedAt: new Date().toISOString() } })
        return user
      }
      const owner = await account('owner@example.invalid', 'Olive Owner', 'owner')
      const anna = await account('anna@example.invalid', 'Anna Sings', 'member')
      await account('ben@example.invalid', 'Ben Plays', 'member')
      const personOf = async (user: { id: number }) => (await payload.find({ collection: 'people', overrideAccess: true, depth: 0, where: { user: { equals: user.id } } })).docs[0]
      const annaPerson = await personOf(anna)
      const login = async (email: string) => ({ Authorization: `JWT ${(await payload.login({ collection: 'users', data: { email, password } })).token}` })
      const annaAuth = await login('anna@example.invalid')

      let ip = 0
      const call = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
        const handler = [...meEndpoints, ...servingEndpoints].find(item => item.path === path && item.method === 'post')!.handler
        const req: any = await createLocalReq({}, payload)
        req.method = 'POST'
        req.headers = new Headers({ 'content-type': 'application/json', 'cf-connecting-ip': `198.51.100.${++ip}`, ...headers })
        req.url = `http://localhost/api${path}`
        req.user = null
        req.text = async () => JSON.stringify(body)
        const response = await handler(req as PayloadRequest)
        return { status: response.status, body: await response.json().catch(() => null) }
      }
      const upload = async (bytes: Buffer, type: string, headers: Record<string, string>) => {
        const form = new FormData()
        form.append('file', new Blob([new Uint8Array(bytes)], { type }), 'me.jpg')
        const request = new Request('http://localhost/api/community/me/photo', { method: 'POST', body: form })
        const req: any = await createLocalReq({}, payload)
        req.method = 'POST'
        req.headers = new Headers({ ...Object.fromEntries(request.headers), 'cf-connecting-ip': `198.51.100.${++ip}`, ...headers })
        req.body = request.body
        req.url = request.url
        req.user = null
        const handler = meEndpoints.find(item => item.path === '/community/me/photo')!.handler
        const response = await handler(req as PayloadRequest)
        return { status: response.status, body: await response.json().catch(() => null) }
      }
      const fetchPhoto = async (link: string) => {
        const target = new URL(link)
        const req: any = await createLocalReq({}, payload)
        req.url = target.href
        req.routeParams = { id: target.pathname.split('/').pop() }
        return meEndpoints.find(item => item.path === '/community/people-photos/:id')!.handler(req as PayloadRequest)
      }

      // The profile: name and initials; no photo yet. Signed out, nothing.
      assert.equal((await call('/community/me', {})).status, 401)
      let me = (await call('/community/me', {}, annaAuth)).body
      assert.deepEqual([me.name, me.initials, me.photoUrl, me.inDirectory], ['Anna Sings', 'AS', null, true])

      // Setting her own photo: a small square copy is made, and shown through a signed link.
      const jpeg = await sharp({ create: { width: 900, height: 600, channels: 3, background: { r: 40, g: 120, b: 90 } } }).jpeg().toBuffer()
      assert.equal((await upload(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml', annaAuth)).status, 415)
      const set = await upload(jpeg, 'image/jpeg', annaAuth)
      assert.equal(set.status, 200, JSON.stringify(set.body))
      assert.match(set.body.photoUrl, /\/api\/community\/people-photos\/\d+\?t=\d+\./)
      const shown = await fetchPhoto(set.body.photoUrl)
      assert.equal(shown.status, 200)
      assert.equal(shown.headers.get('content-type'), 'image/jpeg')
      const square = await sharp(Buffer.from(await shown.arrayBuffer())).metadata()
      assert.deepEqual([square.width, square.height], [256, 256], 'the small square version')
      assert.equal((await fetchPhoto(set.body.photoUrl.replace(/t=(\d+)\./, (_: string, at: string) => `t=${Number(at) + 1}.`))).status, 404, 'a changed link fails')
      const firstPhoto = Number(new URL(set.body.photoUrl).pathname.split('/').pop())
      // Replacing it deletes the old one.
      const again = await upload(jpeg, 'image/jpeg', annaAuth)
      assert.notEqual(Number(new URL(again.body.photoUrl).pathname.split('/').pop()), firstPhoto)
      assert.equal((await payload.count({ collection: 'people-photos', overrideAccess: true, where: { id: { equals: firstPhoto } } })).totalDocs, 0)
      // Members cannot reach the photo store directly; owners and administrators manage everyone's photos.
      await assert.rejects(payload.find({ collection: 'people-photos', overrideAccess: false, user: anna }), /not allowed/)
      const byOwner = await payload.create({ collection: 'people-photos', overrideAccess: false, user: owner, data: { community: church.id },
        file: { data: jpeg, mimetype: 'image/jpeg', name: 'ben.jpg', size: jpeg.length } })
      const ben = (await payload.find({ collection: 'people', overrideAccess: true, depth: 0, where: { fullName: { equals: 'Ben Plays' } } })).docs[0]
      await payload.update({ collection: 'people', id: ben.id, overrideAccess: false, user: owner, data: { photo: byOwner.id } })
      await payload.update({ collection: 'people', id: annaPerson.id, overrideAccess: false, user: owner, data: { photo: null } })
      me = (await call('/community/me', {}, annaAuth)).body
      assert.equal(me.photoUrl, null, 'an administrator removed it')
      assert.equal((await payload.count({ collection: 'people-photos', overrideAccess: true })).totalDocs, 1, 'only Ben’s photo is left')
      const removed = await call('/community/me/photo/remove', {}, annaAuth)
      assert.equal(removed.body.photoUrl, null)

      // One service date: its teams with who serves, and the order of service with songs linked.
      const today = localDate(new Date(), 'America/Los_Angeles')
      const event = await payload.create({ collection: 'events', overrideAccess: true, data: { community: church.id, title: 'Sunday service',
        startsAt: new Date(`${addDays(today, -7)}T17:30:00Z`).toISOString(), timeZone: 'America/Los_Angeles', recurrence: 'weekly', repeatInterval: 1, location: 'Main hall' } })
      const [, sunday] = servicesBetween([event], today, 14)
      const worship = await payload.create({ collection: 'teams', overrideAccess: true, data: { community: church.id, name: 'Worship',
        positions: [{ name: 'Vocals', needed: 2 }, { name: 'Keys', needed: 1 }], members: [annaPerson.id, ben.id] } })
      await payload.update({ collection: 'events', id: event.id, overrideAccess: true, data: { servingTeams: [{ teams: [worship.id] }] } })
      await payload.create({ collection: 'serving-assignments', overrideAccess: true, data: { event: event.id, date: sunday.date, team: worship.id,
        positionId: worship.positions[0].id, person: annaPerson.id, status: 'accepted' } })
      await payload.create({ collection: 'serving-assignments', overrideAccess: true, data: { event: event.id, date: sunday.date, team: worship.id,
        positionId: worship.positions[1].id, person: ben.id } })
      const hymn = await payload.create({ collection: 'songs', overrideAccess: true, data: { community: church.id, title: 'Holy, Holy, Holy', slug: 'holy-holy-holy',
        russianTitle: 'Свят, свят, свят', key: 'D', lyrics: 'Holy, holy, holy', songbookVisibility: 'published' } })
      await payload.create({ collection: 'songs', overrideAccess: true, data: { community: church.id, title: 'Workspace only', slug: 'workspace-only',
        lyrics: 'Private words', songbookVisibility: 'private' } })
      const item = (id: string, kind: string, title: string, extra: Record<string, unknown> = {}) => [id, { id, kind, title, ...extra }]
      const project = { items: Object.fromEntries([
        item('welcome', 'sermon', 'Welcome'),
        item('g1', 'group', 'Holy, Holy, Holy / Свят', { childIds: ['s1', 'b1'] }), item('s1', 'song', 'Holy, Holy, Holy / Свят', { operatorNotes: 'From Community song holy-holy-holy v2.' }), item('b1', 'blank', 'Blank'),
        item('g2', 'group', 'John 3:16 · LSB / SYNO-W', { childIds: ['r1'] }), item('r1', 'bible', 'John 3:16'),
        item('g3', 'group', 'Sermon title', { childIds: ['m1', 'm2'] }), item('m1', 'sermon', 'Love that gives'), item('m2', 'sermon', 'Main point'),
        item('g4', 'group', 'Workspace only', { childIds: ['s2'] }), item('s2', 'song', 'Workspace only', { operatorNotes: 'From Community song workspace-only v1.' }),
      ]), rootItemIds: ['welcome', 'g1', 'g2', 'g3', 'g4'] }
      await pool.query(`INSERT INTO service_documents (community_id, title, service_date, status, document_source, sync_id, sync_version, revision, changed_at, purpose)
        VALUES ($1, 'Sunday Morning Service', $2, 'planning', $3, 'service-test', 1, 'r1', now(), 'service')`,
        [church.id, `${sunday.date}T00:00:00.000Z`, JSON.stringify({ id: 'service-test', kind: 'heritage-service-document', schemaVersion: 1, project })])

      assert.equal((await call('/community/serving/service', { service: sunday.key })).status, 401)
      const page = (await call('/community/serving/service', { service: sunday.key }, annaAuth)).body
      assert.equal(page.title, 'Sunday service')
      assert.equal(page.location, 'Main hall')
      assert.deepEqual(page.mine.map((row: any) => [row.position, row.status]), [['Vocals', 'accepted']])
      const mine = (await call('/community/serving/me', {}, annaAuth)).body
      assert.equal(mine.assignments.find((row: any) => row.date === sunday.date).service, sunday.key, 'each of my dates opens its page')
      assert.equal(page.schedules, false)
      assert.deepEqual(page.teams.map((team: any) => [team.name, team.mine, team.positions.map((position: any) => [position.name, position.needed,
        position.people.map((person: any) => [person.name, person.initials, person.status, person.me, Boolean(person.photoUrl)])])]),
        [['Worship', true, [['Vocals', 2, [['Anna Sings', 'AS', 'accepted', true, false]]], ['Keys', 1, [['Ben Plays', 'BP', 'pending', false, true]]]]]])
      assert.deepEqual(page.order, [
        { kind: 'other', title: 'Welcome', songId: null, key: null },
        { kind: 'song', title: 'Holy, Holy, Holy / Свят, свят, свят', songId: String(hymn.id), key: 'D' },
        { kind: 'scripture', title: 'John 3:16', songId: null, key: null },
        { kind: 'sermon', title: 'Love that gives', songId: null, key: null },
        { kind: 'song', title: 'Workspace only', songId: null, key: null },
      ], 'a Private song is listed but not opened')
      const other = (await call('/community/serving/service', { service: servicesBetween([event], addDays(sunday.date, 7), 1)[0].key }, annaAuth)).body
      assert.equal(other.order, null, 'no plan made for that date yet')
      assert.equal((await call('/community/serving/service', { service: `${event.id}:${addDays(sunday.date, 1)}` }, annaAuth)).status, 404)
    } finally {
      if (payload) await payload.destroy()
      await pool.end()
    }
  })
