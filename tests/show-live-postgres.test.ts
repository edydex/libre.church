import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { createLocalReq, getPayload, type PayloadRequest } from 'payload'
import config from '../src/payload.config.ts'
import { migrations } from '../src/migrations/index.ts'
import { resetShowLive, showLiveEndpoints } from '../src/endpoints/showLive.ts'
import serviceCore from '../packages/service-core/node.js'
import { assertDisposableLiveDatabase } from './lib/disposableLiveDatabase.ts'

const url = process.env.EVENT_REGISTRATION_TEST_DATABASE_URL

test('show live link: planners drive and watch a service they may plan; others cannot', { skip: !url, timeout: 180_000 }, async () => {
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
    resetShowLive()

    const church = await payload.create({ collection: 'communities', overrideAccess: true, data: { name: 'Disposable church', slug: 'local-church',
      timeZone: 'America/Los_Angeles', joinPolicy: 'invite', calendarDefaultVisibility: 'public' } })
    const password = 'disposable-local-test-password'
    const tokens = new Map<string, string>()
    for (const [name, role, permissions] of [['Planner', 'leader', ['services']], ['Member', 'member', null], ['Events', 'leader', ['events']]] as const) {
      const email = `${name.toLowerCase()}@example.invalid`
      const user = await payload.create({ collection: 'users', overrideAccess: true, data: { displayName: name, email, password, systemRole: 'member', accountProtection: 'email', syncGeneration: 1 } })
      await payload.create({ collection: 'memberships', overrideAccess: true, data: { community: church.id, user: user.id, role, ...(permissions ? { permissions } : {}), joinedAt: new Date().toISOString() } })
      tokens.set(name, (await payload.login({ collection: 'users', data: { email, password } })).token)
    }
    const project = { schemaVersion: 1, kind: 'syncshow-service-project', id: 'service-test-1', title: 'Sunday', serviceDate: '2027-01-03',
      createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z', revision: 1, preferredProfileId: 'main-sanctuary',
      channelIds: ['english', 'russian', 'media'], channels: { english: { id: 'english', label: 'English', language: 'en' },
        russian: { id: 'russian', label: 'Russian', language: 'ru' }, media: { id: 'media', label: 'Media', language: 'und' } },
      rootItemIds: [], items: {}, resources: {}, assets: {}, presetPack: { id: 'main-sanctuary', version: 1, sha256: null } }
    const documentSource = serviceCore.serializeHeritageServiceDocument(serviceCore.createHeritageServiceDocument(project))
    await payload.create({ collection: 'service-documents', overrideAccess: true, data: { community: church.id, purpose: 'service', title: 'Sunday',
      serviceDate: '2027-01-03', status: 'planning', documentSource, syncId: 'service-test-1', syncVersion: 1,
      revision: createHash('sha256').update(documentSource).digest('hex'), changedAt: new Date().toISOString() } })

    const call = async (method: 'get' | 'post', who: string | null, syncId = 'service-test-1', body: unknown = null, role = 'screen') => {
      const req: any = await createLocalReq({}, payload)
      req.headers = new Headers(who ? { Authorization: `JWT ${tokens.get(who)}` } : {})
      req.routeParams = { syncId }
      req.url = `http://localhost/api/community/show/${syncId}/live?role=${role}`
      req.user = who ? (await payload.auth({ headers: req.headers })).user : null
      req.text = async () => typeof body === 'string' ? body : JSON.stringify(body)
      return showLiveEndpoints.find(item => item.method === method)!.handler(req as PayloadRequest)
    }
    const read = async (response: Response, until: (text: string) => boolean) => {
      const reader = response.body!.getReader()
      const decoder = new TextDecoder()
      let text = ''
      const deadline = Date.now() + 5000
      while (!until(text) && Date.now() < deadline) {
        const { value, done } = await Promise.race([reader.read(), new Promise<{ value: undefined; done: true }>(resolve => setTimeout(() => resolve({ value: undefined, done: true }), 1000))])
        if (value) text += decoder.decode(value)
        if (done && !value) continue
      }
      return { text, reader }
    }

    // Nobody signed in, a Basic member, and "Events" alone: no.
    assert.equal((await call('get', null)).status, 401)
    assert.equal((await call('get', 'Member')).status, 403)
    assert.equal((await call('post', 'Events', 'service-test-1', { index: 1 })).status, 403)
    assert.equal((await call('get', 'Planner', 'service-missing')).status, 404)

    // A screen follows; the controller is told one screen is watching, and every change reaches the screen.
    const screen = await call('get', 'Planner')
    assert.equal(screen.status, 200)
    assert.match(screen.headers.get('content-type') || '', /text\/event-stream/)
    const controller = await call('get', 'Planner', 'service-test-1', null, 'controller')
    const seen = await read(controller, text => /"screens":1/.test(text))
    assert.match(seen.text, /event: presence\ndata: \{"screens":1\}/, 'the controller is not counted as a screen')
    const sent = await call('post', 'Planner', 'service-test-1', { index: 4, cueId: 'cue-a', blank: false, marks: { english: [{ id: 'm1', tool: 'highlight', from: 1, to: 3 }] } })
    assert.deepEqual(await sent.json(), { version: 1, screens: 1 })
    const got = await read(screen, text => /event: state/.test(text))
    assert.match(got.text, /event: state\ndata: \{"index":4,"cueId":"cue-a","blank":false,"marks":\{"english":\[\{"id":"m1","tool":"highlight","from":1,"to":3\}\]\},"version":1\}/)
    assert.equal((await call('post', 'Planner', 'service-test-1', 'not json')).status, 400)
    assert.equal((await call('post', 'Planner', 'service-test-1', 'x'.repeat(70_000))).status, 413)

    // Someone opening the screen later gets the latest state at once.
    const late = await call('get', 'Planner')
    assert.match((await read(late, text => /event: state/.test(text))).text, /"index":4/)
    for (const response of [screen, controller, late]) await response.body?.cancel().catch(() => {})
  } finally {
    await payload?.db?.destroy?.()
    await pool.end()
  }
})
