// The parts of sandbox.libre.church that need neither Docker nor Cloudflare. online/test/online.mjs
// plays through the whole of it.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createCipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import pg from 'pg'
import { startDatabase } from '../lib/database.mjs'
import { PEOPLE } from '../lib/places.mjs'
import { bringUpToDate } from '../online/dates.mjs'
import { reseal } from '../online/own.mjs'
import { newCode, onlinePlaces, readName } from '../online/places.mjs'

const key = 'k'.repeat(43), code = 'abcdefghij', places = onlinePlaces({ code, key }), names = places.names(Object.keys(PEOPLE))
const hostOf = (who, site = 'app') => new URL(places.everyone[site].replace('*', names[who])).host

test('online, every address is one level under libre.church and belongs to one person', () => {
  for (const who of Object.keys(PEOPLE)) for (const site of ['app', 'church', 'show']) {
    const host = hostOf(who, site), read = places.read(host)
    assert.match(host, /^[a-z0-9-]{1,63}\.libre\.church$/)
    assert.deepEqual([read.kind, read.person.key, read.site], ['person', who, site])
    assert.equal(new URL(places.at(read, 'church')).host, hostOf(who, 'church'))
  }
  assert.equal(places.read(hostOf('gst02')).person.label, 'Guest 2')
  assert.equal(places.read('sandbox.libre.church').kind, 'desk')
  const phone = places.read(new URL(places.phone('ph007')).host)
  assert.deepEqual([phone.kind, phone.person.label, phone.person.email], ['phone', 'Phone 7', null])
  assert.deepEqual([places.read(new URL(places.phone('lead1')).host).kind, places.read(new URL(places.phone('lead1')).host).person.key], ['phone', 'lead1'])
})
test('online, an address cannot be turned into someone else’s', () => {
  const [, , guest] = hostOf('guest').split('-')
  assert.equal(places.read(`${code}-admin-${guest}-app-sandbox.libre.church`), null)
  assert.equal(places.read(new URL(places.phone('ph007')).host.replace('ph007', 'ph008')), null)
  assert.equal(onlinePlaces({ code, key: 'x'.repeat(43) }).read(hostOf('admin')), null, 'another church’s key')
  assert.equal(onlinePlaces({ code: 'bbbbbbbbbb', key }).read(hostOf('admin')), null, 'another church')
  for (const host of ['libre.church', 'www.libre.church', 'evil-sandbox.libre.church', `x.${hostOf('admin')}`, `${hostOf('admin')}.example.com`, '', undefined]) assert.equal(readName(host), null, String(host))
  assert.equal(places.invited(new URL(places.invitation('guest')).pathname), 'guest')
  assert.equal(places.invited(new URL(places.invitation('guest')).pathname.replace('/guest/', '/admin/')), null)
  assert.equal(places.kept(places.keep('ph003')), 'ph003'); assert.equal(places.kept(places.keep('ph003').replace('ph003', 'ph004')), null); assert.equal(places.kept(undefined), null)
  assert.equal(new Set(Array.from({ length: 500 }, newCode)).size, 500); assert.match(newCode(), /^[a-z2-7]{10}$/)
})
test('online, answers keep their length when the address is put in', () => {
  const host = places.read(hostOf('admin')), text = `x ${places.house('church')}/admin ${encodeURIComponent(places.house('app'))}`, given = places.fromHouse(text, host)
  assert.equal(given.length, text.length); assert.ok(given.includes(`https://${hostOf('admin', 'church')}/admin`)); assert.equal(places.toHouse(given, host), text)
})

test('a sealed setting opens with the church’s own secret, by the church server’s code', async () => {
  const [from, to] = ['f'.repeat(43), 't'.repeat(43)], purpose = 'stripe-restricted-key', iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(hkdfSync('sha256', from, 'heritage-integration-secrets-v1', purpose, 32)), iv)
  cipher.setAAD(Buffer.from(purpose))
  const body = Buffer.concat([cipher.update('practice value'), cipher.final()]), sealed = ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), body.toString('base64url')].join('.')
  const box = pathToFileURL(join(import.meta.dirname, '..', '..', 'server', 'src', 'lib', 'secretBox.ts')).href
  const open = async (secret, value) => JSON.parse((await promisify(execFile)(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', `import { openSecret } from ${JSON.stringify(box)}; console.log(JSON.stringify(openSecret(process.argv[1], ${JSON.stringify(purpose)})))`, value], { env: { PATH: process.env.PATH, PAYLOAD_SECRET: secret } })).stdout)
  assert.equal(await open(from, sealed), 'practice value')
  assert.equal(await open(to, reseal(sealed, purpose, from, to)), 'practice value')
  assert.equal(await open(from, reseal(sealed, purpose, from, to)), null)
})

test('weeks later, the dates of a starting point count from today again', { timeout: 60_000 }, async () => {
  const folder = await mkdtemp(join(tmpdir(), 'sandbox-dates-')), database = await startDatabase({ folder, port: 5479, password: 'only-here' })
  const client = new pg.Client({ connectionString: database.url('postgres') })
  await client.connect()
  try {
    const DAY = 86_400_000, zone = 'America/Los_Angeles', made = new Date(Date.now() - 17 * DAY), local = "at time zone 'America/Los_Angeles'"
    await client.query(`CREATE SCHEMA sandbox; CREATE TABLE events (id serial PRIMARY KEY, title text, recurrence text, starts_at timestamptz, ends_at timestamptz, form jsonb);
      CREATE TABLE plans (id serial PRIMARY KEY, day timestamptz UNIQUE, written varchar UNIQUE)`)
    await client.query(`INSERT INTO events (title, recurrence, starts_at, ends_at, form) VALUES
      ('Sunday service', 'weekly', $1::timestamptz - interval '56 days', $1::timestamptz - interval '56 days' + interval '2 hours', NULL),
      ('Game night', 'none', $1::timestamptz + interval '3 days', $1::timestamptz + interval '3 days 2 hours', '{"closesAt":"2026-11-20T18:00:00.000Z","label":"Room 2026-1","days":["2026-11-21"]}'),
      ('Camp', 'none', $1::timestamptz + interval '200 days', $1::timestamptz + interval '205 days', NULL)`, [made])
    await client.query(`INSERT INTO plans (day, written) SELECT $1::timestamptz + make_interval(days => week * 7), to_char(($1::timestamptz + make_interval(days => week * 7)) ${local}, 'YYYY-MM-DD') FROM generate_series(0, 3) AS week`, [made])
    const look = async () => (await client.query(`SELECT title, starts_at AS at, extract(dow FROM starts_at ${local})::int AS weekday, to_char(starts_at ${local}, 'HH24:MI') AS clock, form FROM events ORDER BY id`)).rows
    const before = await look()
    assert.equal(await bringUpToDate(client, { made, timeZone: zone }), 14)
    const after = await look()
    for (const [index, event] of after.entries()) assert.deepEqual([event.weekday, event.clock], [before[index].weekday, before[index].clock], `${event.title} stays on its weekday, at its hour`)
    assert.ok(after[0].at < new Date(), 'what was past is past'); assert.ok(after[1].at > new Date(), 'game night is still to come'); assert.equal(Math.round((after[2].at - before[2].at) / DAY), 14)
    assert.deepEqual(after[1].form, { closesAt: '2026-12-04T18:00:00.000Z', label: 'Room 2026-1', days: ['2026-12-05'] })
    const plans = (await client.query(`SELECT count(DISTINCT day)::int AS days, bool_and(to_char(day ${local}, 'YYYY-MM-DD') = written) AS same FROM plans`)).rows[0]
    assert.deepEqual(plans, { days: 4, same: true })
  } finally { await client.end(); await database.stop(); await rm(folder, { recursive: true, force: true }) }
})
