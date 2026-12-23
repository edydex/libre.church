import assert from 'node:assert/strict'
import test from 'node:test'
import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { createLocalReq, getPayload } from 'payload'
import config from '../src/payload.config.ts'
import { migrations } from '../src/migrations/index.ts'
import serviceCore from '../packages/service-core/node.js'
import { buildSongReport } from '../src/lib/songReport.ts'
import { loadSongReport } from '../src/lib/songReportData.ts'
import { assertDisposableLiveDatabase } from './lib/disposableLiveDatabase.ts'

const url = process.env.EVENT_REGISTRATION_TEST_DATABASE_URL

test('song report data: this church’s own past services in the dates asked for, with the library’s songs', { skip: !url, timeout: 180_000 }, async () => {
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
    const make = (collection: string, data: Record<string, unknown>, context = {}) => payload.create({ collection, overrideAccess: true, data, context })
    const church = await make('communities', { name: 'Disposable church', slug: 'local-church', timeZone: 'America/Los_Angeles', joinPolicy: 'invite', calendarDefaultVisibility: 'public' })
    const other = await make('communities', { name: 'Other church', slug: 'other-church', timeZone: 'UTC', joinPolicy: 'invite', calendarDefaultVisibility: 'public' })
    const hymn = await make('songs', { community: church.id, title: 'Evening Hymn', russianTitle: 'Вечерний гимн', slug: 'evening-hymn', syncId: 'evening-hymn', authors: ['A. Writer'],
      ccliNumber: '111', rightsStatus: 'licensed', lyrics: 'Test words', songbookVisibility: 'private' })
    await make('songs', { community: other.id, title: 'Elsewhere', slug: 'elsewhere', syncId: 'elsewhere', lyrics: 'Test words', songbookVisibility: 'private' })

    const service = async (id: string, serviceDate: string, { community = church.id, status = 'planning' } = {}, context = {}) => {
      const empty = { schemaVersion: 1, kind: 'syncshow-service-project', id, title: id, serviceDate, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', revision: 1,
        preferredProfileId: 'main-sanctuary', channelIds: ['english', 'russian', 'media'], channels: { english: { id: 'english', label: 'English', language: 'en' },
          russian: { id: 'russian', label: 'Russian', language: 'ru' }, media: { id: 'media', label: 'Media', language: 'und' } },
        rootItemIds: [], items: {}, resources: {}, assets: {}, presetPack: { id: 'main-sanctuary', version: 1, sha256: null } }
      const added = (serviceCore.addSongResource as any)(empty, { schemaVersion: 1, id: 'evening-hymn', title: 'Evening Hymn', language: 'en',
        sections: [{ id: 'verse-1', label: 'Verse 1', marker: 'verse-1', slides: [{ id: 'slide-1', lines: ['Test words'] }] }], arrangement: ['verse-1'] },
      { provider: 'heritage-community', providerId: 'song-library', itemId: 'evening-hymn', revision: 'a'.repeat(64) })
      const variants = Object.fromEntries(['english', 'russian', 'media'].map(channel => [channel, { mode: 'content', resourceId: added.resourceId }]))
      const project = serviceCore.addProjectItem(added.project, { id: 'song-1', kind: 'song', title: 'Evening Hymn', operatorNotes: 'From Community song evening-hymn v1.', variants,
        arrangement: [{ id: 'arr-1', sectionId: 'verse-1' }], titlePresetId: 'wotbc-song-title', lyricsPresetId: 'wotbc-song-lyrics' } as any, { now: '2026-01-01T00:00:00.000Z' } as any)
      await make('service-documents', { community, title: id, serviceDate, status, documentSource: serviceCore.serializeHeritageServiceDocument(serviceCore.createHeritageServiceDocument(project)) }, context)
    }
    await service('before', '2026-02-28')
    await service('first-day', '2026-03-01')
    await service('last-day', '2026-03-31', { status: 'archived' })
    await service('after', '2026-04-01')
    await service('far-future', '2099-01-04')
    await service('other-church', '2026-03-08', { community: other.id })
    // The preacher's own slides are saved as a document too, but aren't a service.
    await service('sermon', '2026-03-15')
    await pool.query(`UPDATE service_documents SET purpose = 'sermon' WHERE sync_id = 'sermon'`)

    const req = await createLocalReq({}, payload)
    const march = await loadSongReport(req, church.id, { from: '2026-03-01', to: '2026-03-31' })
    assert.deepEqual(march.services.map(item => [item.syncId, item.date, item.status, item.songs]), [
      ['first-day', '2026-03-01', 'planning', [{ syncId: 'evening-hymn', title: 'Evening Hymn' }]],
      ['last-day', '2026-03-31', 'archived', [{ syncId: 'evening-hymn', title: 'Evening Hymn' }]],
    ])
    assert.equal(march.firstService, '2026-02-28')
    assert.deepEqual(march.songs, [{ id: hymn.id, syncId: 'evening-hymn', title: 'Evening Hymn', russianTitle: 'Вечерний гимн', alternateTitles: [], authors: ['A. Writer'],
      ccliNumber: '111', rightsStatus: 'licensed', archived: false }])
    assert.deepEqual(buildSongReport(march.services, march.songs).numbered.map(row => [row.ccliNumber, row.dates]), [['111', ['2026-03-01', '2026-03-31']]])

    // A later end date stops at today, so a service still being planned is not counted.
    const all = await loadSongReport(req, church.id, { from: '2026-01-01', to: '2099-12-31' })
    assert.equal(all.to, all.today)
    assert.deepEqual(all.services.map(item => item.syncId), ['before', 'first-day', 'last-day', 'after'])
  } finally {
    await payload?.destroy?.()
    await pool.end()
  }
})
