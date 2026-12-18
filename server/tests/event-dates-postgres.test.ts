import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { createLocalReq, getPayload, type PayloadRequest } from 'payload'
import config from '../src/payload.config.ts'
import { migrations } from '../src/migrations/index.ts'
import { calendarEndpoints } from '../src/endpoints/calendar.ts'
import { separateDateResponse } from '../src/endpoints/eventDates.ts'
import { assertDisposableLiveDatabase } from './lib/disposableLiveDatabase.ts'

const url = process.env.EVENT_DATES_TEST_DATABASE_URL

test('Event dates: one date of a repeating event gets its own page, taking its files and serving people, and comes back if that page is deleted',
  { skip: !url, timeout: 240_000 }, async () => {
    assertDisposableLiveDatabase({ databaseUrl: url, expectedDatabase: 'heritage_event_dates_test',
      expectedMarker: 'heritage-event-dates-test-v1', variableName: 'EVENT_DATES_TEST_DATABASE_URL' })
    const pool = new Pool({ connectionString: url })
    const db = drizzle(pool)
    const folder = mkdtempSync(path.join(tmpdir(), 'heritage-event-dates-'))
    let payload: any
    try {
      await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
      for (const migration of migrations) await migration.up({ db } as never)
      const resolved = await config
      resolved.db = postgresAdapter({ pool: { connectionString: url }, push: false }) as typeof resolved.db
      resolved.typescript.autoGenerate = false
      ;(resolved.collections.find(collection => collection.slug === 'event-files')!.upload as { staticDir: string }).staticDir = folder
      payload = await getPayload({ config })

      const church = await payload.create({ collection: 'communities', overrideAccess: true, data: { name: 'Disposable church', slug: 'local-church',
        timeZone: 'America/Los_Angeles', joinPolicy: 'invite', calendarDefaultVisibility: 'public' } })
      const password = 'disposable-local-test-password'
      const account = async (email: string, role: string) => {
        const user = await payload.create({ collection: 'users', overrideAccess: true, data: { displayName: email.split('@')[0], email, password,
          systemRole: 'member', accountProtection: 'email', syncGeneration: 1 } })
        await payload.create({ collection: 'memberships', overrideAccess: true, data: { community: church.id, user: user.id, role, joinedAt: new Date().toISOString() } })
        return user
      }
      const leader = await account('leader@example.invalid', 'leader')
      await account('member@example.invalid', 'member')
      const login = async (email: string) => ({ Authorization: `JWT ${(await payload.login({ collection: 'users', data: { email, password } })).token}` })

      // Sunday School every Sunday; December 13 already has its own time, title and note.
      const series = await payload.create({ collection: 'events', overrideAccess: false, user: leader, data: { community: church.id, title: 'Sunday School',
        startsAt: '2026-12-06T18:00:00.000Z', endsAt: '2026-12-06T19:00:00.000Z', timeZone: 'America/Los_Angeles', visibility: 'public',
        recurrence: 'weekly', location: 'Room 4', address: '1 Church St', description: 'Classes for all ages.' } })
      await payload.update({ collection: 'events', id: series.id, overrideAccess: false, user: leader, data: { exceptions: [
        { date: '2026-12-13', startTime: '11:00', endTime: '12:30', title: 'Christmas program practice', note: 'Bring costumes.' },
        { date: '2026-12-27', cancelled: true },
      ] } })
      const pdfText = (name: string) => `%PDF-1.4\n% ${name}\nxref\n0 1\ntrailer << >>\nstartxref\n0\n%%EOF\n`
      const pdf = (name: string) => { const data = Buffer.from(pdfText(name)); return { data, mimetype: 'application/pdf', name, size: data.length } }
      const lesson = await payload.create({ collection: 'event-files', overrideAccess: false, user: leader, data: { event: series.id, visibility: 'event', date: '2026-12-13' }, file: pdf('script.pdf') })
      const always = await payload.create({ collection: 'event-files', overrideAccess: false, user: leader, data: { event: series.id, visibility: 'event' }, file: pdf('rules.pdf') })
      const anna = await payload.create({ collection: 'people', overrideAccess: true, data: { community: church.id, firstName: 'Anna', lastName: 'K' } })
      const team = await payload.create({ collection: 'teams', overrideAccess: false, user: leader, data: { name: 'Teachers', positions: [{ name: 'Teacher', needed: 1 }], members: [anna.id] } })
      const teacher = team.positions[0]
      await payload.update({ collection: 'events', id: series.id, overrideAccess: true, data: { servingTeams: [{ teams: [team.id] }] } })
      const serving = await payload.create({ collection: 'serving-assignments', overrideAccess: false, user: leader, data: { event: series.id, date: '2026-12-13',
        team: team.id, positionId: teacher.id, person: anna.id, status: 'accepted' } })
      const stays = await payload.create({ collection: 'serving-assignments', overrideAccess: false, user: leader, data: { event: series.id, date: '2026-12-20',
        team: team.id, positionId: teacher.id, person: anna.id } })

      const separate = async (headers: Record<string, string>, date: string, id = series.id) => {
        const req: any = await createLocalReq({}, payload)
        req.headers = new Headers(headers)
        req.routeParams = { id: String(id), date }
        req.user = null
        const response = await separateDateResponse(req as PayloadRequest)
        return { status: response.status, body: await response.json() }
      }
      const calendar = calendarEndpoints.find(item => item.path === '/community/calendar')!.handler
      const december = async () => {
        const req: any = await createLocalReq({}, payload)
        req.headers = new Headers()
        req.url = 'http://localhost/api/community/calendar?from=2026-12-01&to=2026-12-31'
        req.user = null
        const response = await calendar(req as PayloadRequest)
        assert.equal(response.status, 200)
        return ((await response.json()).events as any[]).map(item => `${item.date} ${item.title}${item.recurring ? ' (series)' : ''}`).sort()
      }

      // Only leaders and administrators; only real dates that are not cancelled.
      assert.equal((await separate({}, '2026-12-13')).status, 401)
      const refused = await separate(await login('member@example.invalid'), '2026-12-13')
      assert.equal(refused.status, 403)
      assert.match(refused.body.error, /leaders and administrators/)
      assert.equal((await payload.count({ collection: 'events', overrideAccess: true })).totalDocs, 1, 'nothing was created')
      const leaderHeaders = await login('leader@example.invalid')
      assert.equal((await separate(leaderHeaders, '2026-12-14')).status, 400, 'not a Sunday')
      assert.match((await separate(leaderHeaders, '2026-12-27')).body.error, /cancelled/)

      const made = await separate(leaderHeaders, '2026-12-13')
      assert.equal(made.status, 200)
      assert.deepEqual([made.body.files, made.body.serving], [1, 1])
      const own = await payload.findByID({ collection: 'events', id: made.body.id, overrideAccess: true, depth: 0 })
      assert.deepEqual([own.title, own.recurrence, own.startsAt, own.endsAt, own.location, own.address, own.visibility],
        ['Christmas program practice', 'none', '2026-12-13T19:00:00.000Z', '2026-12-13T20:30:00.000Z', 'Room 4', '1 Church St', 'public'])
      assert.equal(own.description, 'Classes for all ages.\n\nBring costumes.')
      // The date's file and the person serving that day moved; the rest stayed with the series.
      const movedFile = await payload.findByID({ collection: 'event-files', id: lesson.id, overrideAccess: true, depth: 0 })
      assert.deepEqual([Number(movedFile.event), movedFile.date], [own.id, null])
      assert.equal(Number((await payload.findByID({ collection: 'event-files', id: always.id, overrideAccess: true, depth: 0 })).event), series.id)
      const movedServing = await payload.findByID({ collection: 'serving-assignments', id: serving.id, overrideAccess: true, depth: 0 })
      assert.deepEqual([Number(movedServing.event), movedServing.date, movedServing.status], [own.id, '2026-12-13', 'accepted'])
      assert.equal(Number((await payload.findByID({ collection: 'serving-assignments', id: stays.id, overrideAccess: true, depth: 0 })).event), series.id)
      // An ordinary edit still cannot move someone's assignment or a file to another event.
      const kept = await payload.update({ collection: 'serving-assignments', id: stays.id, overrideAccess: false, user: leader, data: { event: own.id } })
      assert.equal(Number(kept.event?.id ?? kept.event), series.id)
      await assert.rejects(payload.update({ collection: 'event-files', id: always.id, overrideAccess: false, user: leader, data: { event: own.id } }))

      // The calendar shows the date once, as its own event; the series skips it.
      const after = await december()
      assert.ok(after.includes('2026-12-13 Christmas program practice'), after.join(' | '))
      assert.ok(!after.some(line => line.startsWith('2026-12-13') && line.endsWith('(series)')), after.join(' | '))
      assert.ok(after.includes('2026-12-20 Sunday School (series)'))
      assert.equal((await separate(leaderHeaders, '2026-12-13')).status, 409, 'already separate')

      // Saving the series keeps the link (the editor rebuilds single-date changes on every save).
      await payload.update({ collection: 'events', id: series.id, overrideAccess: false, user: leader, data: { description: 'Classes for every age.' } })
      const saved = await payload.findByID({ collection: 'events', id: series.id, overrideAccess: true, depth: 0 })
      assert.equal(Number(saved.exceptions.find((row: any) => row.date === '2026-12-13').separateEvent), own.id)

      // Deleting the separate event brings the date back to the series.
      await payload.delete({ collection: 'events', id: own.id, overrideAccess: true })
      const back = await december()
      assert.ok(back.includes('2026-12-13 Sunday School (series)'), back.join(' | '))
    } finally {
      if (payload) await payload.destroy()
      await pool.end()
      rmSync(folder, { recursive: true, force: true })
    }
  })
