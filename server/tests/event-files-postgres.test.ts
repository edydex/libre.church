import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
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
import { eventFileDownloadResponse } from '../src/endpoints/eventFiles.ts'
import { assertDisposableLiveDatabase } from './lib/disposableLiveDatabase.ts'

const url = process.env.EVENT_FILES_TEST_DATABASE_URL

test('Event files: leaders attach files, and each viewer downloads only what their level allows, on the right date',
  { skip: !url, timeout: 240_000 }, async () => {
    assertDisposableLiveDatabase({ databaseUrl: url, expectedDatabase: 'heritage_event_files_test',
      expectedMarker: 'heritage-event-files-test-v1', variableName: 'EVENT_FILES_TEST_DATABASE_URL' })
    const pool = new Pool({ connectionString: url })
    const db = drizzle(pool)
    const folder = mkdtempSync(path.join(tmpdir(), 'heritage-event-files-'))
    let payload: any
    try {
      await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
      for (const migration of migrations) await migration.up({ db } as never)
      const resolved = await config
      resolved.db = postgresAdapter({ pool: { connectionString: url }, push: false }) as typeof resolved.db
      resolved.typescript.autoGenerate = false
      // Uploads go to a throwaway folder, never into the project.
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
      const admin = await account('admin@example.invalid', 'admin')
      const leader = await account('leader@example.invalid', 'leader')
      const leader2 = await account('leader2@example.invalid', 'leader')
      const member = await account('member@example.invalid', 'member')
      const login = async (email: string) => ({ Authorization: `JWT ${(await payload.login({ collection: 'users', data: { email, password } })).token}` })

      // Sunday School every Sunday from December 6.
      const event = await payload.create({ collection: 'events', overrideAccess: false, user: leader, data: { community: church.id, title: 'Sunday School',
        startsAt: '2026-12-06T18:00:00.000Z', endsAt: '2026-12-06T19:00:00.000Z', timeZone: 'America/Los_Angeles', visibility: 'public', recurrence: 'weekly' } })
      // The smallest file Payload accepts as a real PDF (it checks the contents, not just the name).
      const pdfText = (name: string) => `%PDF-1.4\n% ${name}\nxref\n0 1\ntrailer << >>\nstartxref\n0\n%%EOF\n`
      const pdf = (name: string) => { const data = Buffer.from(pdfText(name)); return { data, mimetype: 'application/pdf', name, size: data.length } }
      const add = (user: any, name: string, data: Record<string, unknown>) => payload.create({ collection: 'event-files', overrideAccess: false, user,
        data: { event: event.id, ...data }, file: pdf(name) })
      const brochure = await add(leader, 'brochure.pdf', { visibility: 'event' })
      const lessons = await add(leader, 'lessons.pdf', { visibility: 'members', title: 'Lesson plan' })
      const roster = await add(leader, 'roster.pdf', { visibility: 'leaders' })
      const leaderPrivate = await add(leader, 'leader-notes.pdf', { visibility: 'private' })
      const adminPrivate = await add(admin, 'contract.pdf', { visibility: 'private' })
      const lesson13 = await add(leader, 'lesson-13.pdf', { visibility: 'event', date: '2026-12-13', title: 'Lesson for December 13' })
      assert.equal(brochure.title, 'brochure', 'the title comes from the file name')
      assert.equal(Number(brochure.uploadedBy?.id ?? brochure.uploadedBy), leader.id)
      assert.equal(Number(brochure.community?.id ?? brochure.community), church.id)
      assert.equal(readdirSync(folder).length, 6)

      // Members cannot add files; unsafe kinds of file are refused.
      await assert.rejects(add(member, 'x.pdf', { visibility: 'event' }))
      const html = Buffer.from('<script>alert(1)</script>')
      await assert.rejects(payload.create({ collection: 'event-files', overrideAccess: false, user: leader, data: { event: event.id, visibility: 'event' },
        file: { data: html, mimetype: 'text/html', name: 'page.html', size: html.length } }))

      // The Files tab list: leaders never see someone else's private file; administrators see all.
      const listFor = async (user: any) => (await payload.find({ collection: 'event-files', overrideAccess: false, user, depth: 0, limit: 50, sort: 'id' })).docs.map((doc: any) => doc.id)
      const all = [brochure, lessons, roster, leaderPrivate, adminPrivate, lesson13].map(doc => doc.id)
      assert.deepEqual(await listFor(admin), all)
      assert.deepEqual(await listFor(leader), all.filter(id => id !== adminPrivate.id))
      assert.deepEqual(await listFor(leader2), all.filter(id => id !== adminPrivate.id && id !== leaderPrivate.id))
      await assert.rejects(listFor(member), /not allowed/, 'members never list files directly')
      // ...and cannot change it, or claim a file as their own.
      await assert.rejects(payload.update({ collection: 'event-files', id: leaderPrivate.id, overrideAccess: false, user: leader2, data: { visibility: 'event' } }))
      const claimed = await payload.update({ collection: 'event-files', id: roster.id, overrideAccess: false, user: leader2, data: { uploadedBy: leader2.id } })
      assert.equal(Number(claimed.uploadedBy?.id ?? claimed.uploadedBy), leader.id, 'the uploader cannot be changed')
      await assert.rejects(payload.update({ collection: 'event-files', id: brochure.id, overrideAccess: false, user: leader, data: { event: 999999 } }))

      // The event page lists what each viewer may download, for the date shown.
      const detail = calendarEndpoints.find(item => item.path === '/community/calendar/events/:id')!.handler
      const filesOn = async (headers: Record<string, string>, date?: string) => {
        const req: any = await createLocalReq({}, payload)
        req.headers = new Headers(headers)
        req.routeParams = { id: String(event.id) }
        req.url = `http://localhost/api/community/calendar/events/${event.id}${date ? `?date=${date}` : ''}`
        req.user = null
        const response = await detail(req as PayloadRequest)
        assert.equal(response.status, 200)
        return (await response.json()).event.files as Array<{ id: number; url: string; title: string; visibility: string }>
      }
      const ids = (files: Array<{ id: number }>) => files.map(file => file.id).sort((a, b) => a - b)
      assert.deepEqual(ids(await filesOn({})), [brochure.id])
      assert.deepEqual(ids(await filesOn({}, '2026-12-13')), [brochure.id, lesson13.id], 'this date’s lesson shows on that date')
      assert.deepEqual(ids(await filesOn(await login('member@example.invalid'))), [brochure.id, lessons.id])
      assert.deepEqual(ids(await filesOn(await login('leader2@example.invalid'))), [brochure.id, lessons.id, roster.id])
      assert.deepEqual(ids(await filesOn(await login('leader@example.invalid'))), [brochure.id, lessons.id, roster.id, leaderPrivate.id])
      assert.deepEqual(ids(await filesOn(await login('admin@example.invalid'))), [brochure.id, lessons.id, roster.id, leaderPrivate.id, adminPrivate.id])

      // Each link downloads its own file as an attachment; a changed link does not.
      const [link] = (await filesOn(await login('member@example.invalid'))).filter(file => file.id === lessons.id)
      const download = async (address: string, id = String(new URL(address).pathname.split('/').at(-2))) => {
        const req: any = await createLocalReq({}, payload)
        req.url = address
        req.routeParams = { id }
        return eventFileDownloadResponse(req as PayloadRequest)
      }
      const file = await download(link.url)
      assert.equal(file.status, 200)
      assert.equal(await file.text(), pdfText('lessons.pdf'))
      assert.match(String(file.headers.get('content-disposition')), /^attachment; filename="Lesson plan\.pdf"/)
      assert.match(String(file.headers.get('content-security-policy')), /sandbox/)
      assert.equal(file.headers.get('cache-control'), 'private, no-store')
      assert.equal((await download(link.url, String(adminPrivate.id))).status, 404, 'a link opens only its own file')
      assert.equal((await download(link.url.replace(/t=\d+/, 't=9999999999'))).status, 404, 'a changed link fails')
      assert.equal((await download(link.url.replace(/t=.*$/, ''))).status, 404)

      // Deleting the event removes its files, from the disk too.
      await payload.delete({ collection: 'events', id: event.id, overrideAccess: true })
      assert.equal((await payload.find({ collection: 'event-files', overrideAccess: true, limit: 50 })).totalDocs, 0)
      assert.deepEqual(readdirSync(folder), [])
      assert.equal(existsSync(folder), true)
    } finally {
      if (payload) await payload.destroy()
      await pool.end()
      rmSync(folder, { recursive: true, force: true })
    }
  })
