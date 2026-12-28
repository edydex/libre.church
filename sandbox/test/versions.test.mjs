// How the sandbox keeps itself up to date: choosing a version, trying it, and going back.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { installed, updateCheckout } from '../lib/checkout.mjs'
import { newer, update } from '../mac/update.mjs'

const versions = createRequire(import.meta.url)('../mac/versions.cjs')
const work = mkdtempSync(join(tmpdir(), 'sandbox-versions-'))
after(() => rmSync(work, { recursive: true, force: true }))
let count = 0
const OLD = '1'.repeat(40), NEW = '2'.repeat(40), NEWER = '3'.repeat(40)
/** The app's folder, with a practice church in it and these versions built. */
function homeWith(...commits) {
  const home = join(work, `home${count++}`), database = join(home, 'data', 'database')
  mkdirSync(database, { recursive: true }); chmodSync(database, 0o700); writeFileSync(join(database, 'PG_VERSION'), '17'); church(home, 'as it was')
  for (const commit of commits) built(home, commit)
  return home
}
const church = (home, text) => writeFileSync(join(home, 'data', 'state.json'), text), said = home => readFileSync(join(home, 'data', 'state.json'), 'utf8')
function built(home, commit) { const name = `v-${commit[0]}`; mkdirSync(versions.folder(home, name), { recursive: true }); writeFileSync(join(versions.folder(home, name), 'version.json'), JSON.stringify({ commit })); versions.add(home, name); return name }

async function github(t, { found = NEW, status = 'ahead', code = 200 } = {}) {
  const asked = [], server = http.createServer((request, answer) => {
    asked.push(request); answer.writeHead(code, { 'Content-Type': 'application/json' })
    answer.end(JSON.stringify(request.url.includes('/compare/') ? { status } : { workflow_runs: found ? [{ head_sha: found }] : [] }))
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done)); t.after(() => server.close())
  return { api: `http://127.0.0.1:${server.address().port}`, asked }
}

test('only a version that passed its checks and has everything this one has is taken', async t => {
  const ahead = await github(t)
  assert.equal(await newer({ commit: OLD, api: ahead.api }), NEW)
  assert.match(ahead.asked[0].url, /branch=main&event=push&status=success/)
  assert.ok(ahead.asked.every(request => !request.headers.authorization && !request.headers.cookie))
  assert.equal(await newer({ commit: NEW, api: ahead.api }), null, 'the same one')
  assert.equal(await newer({ commit: OLD, api: ahead.api, skip: commit => commit === NEW }), null, 'one that did not work')
  assert.equal(await newer({ commit: OLD, api: (await github(t, { found: null })).api }), null)
  for (const status of ['behind', 'diverged']) assert.equal(await newer({ commit: OLD, api: (await github(t, { status })).api }), null, status)
})
test('without a connection, or when GitHub says no, everything stays as it is', async t => {
  const home = homeWith(OLD), limited = (await github(t, { code: 403 })).api
  for (const api of ['http://127.0.0.1:9', limited]) assert.equal((await update({ home, from: { api, archive: api } })).type, 'offline')
  assert.equal(versions.read(home).current, 'v-1'); assert.deepEqual(versions.read(home).troubles, {})
})
test('a new version is used the next time, and stays once the practice church has opened', async () => {
  const home = homeWith(OLD, NEW)
  assert.equal(versions.read(home).current, 'v-1')
  assert.equal(versions.begin(home), 'v-2')
  assert.equal(statSync(join(home, 'data.before', 'database')).mode & 0o777, 0o700, 'PostgreSQL needs its permissions')
  versions.confirm(home); church(home, 'changed since')
  assert.ok(!existsSync(join(home, 'data.before')))
  assert.equal(versions.begin(home), 'v-2'); assert.equal(said(home), 'changed since')
  built(home, NEWER); assert.equal(versions.begin(home), 'v-3'); versions.confirm(home)
  await versions.tidy(home)
  assert.deepEqual(readdirSync(join(home, 'versions')).sort(), ['v-2', 'v-3'], 'the one before is kept, older ones are not')
})
test('a version that does not start makes way for the one before it, with the data as it was', () => {
  const home = homeWith(OLD, NEW)
  versions.begin(home); church(home, 'spoiled')
  assert.equal(versions.back(home).current, 'v-1')
  assert.equal(said(home), 'as it was'); assert.equal(statSync(join(home, 'data', 'database')).mode & 0o777, 0o700)
  assert.match(versions.read(home).note, /did not start/); assert.ok(versions.givenUp(home, NEW)); assert.ok(!versions.givenUp(home, NEWER))
  assert.equal(versions.begin(home), 'v-1')
})
test('a version that never opens is given up the third time', () => {
  const home = homeWith(OLD, NEW)
  assert.equal(versions.begin(home), 'v-2'); church(home, 'half done')
  assert.equal(versions.begin(home), 'v-2'); assert.equal(versions.begin(home), 'v-1')
  assert.equal(said(home), 'as it was')
})
test('a version that worked is never taken back', () => {
  const home = homeWith(OLD, NEW)
  versions.begin(home); versions.confirm(home); church(home, 'mine')
  assert.equal(versions.back(home).current, 'v-2'); assert.equal(said(home), 'mine')
  assert.equal(versions.begin(join(work, 'nothing here')), null)
})

test('a checkout of main gets the newest version; other branches and own changes are left alone', async () => {
  const origin = join(work, 'origin'), copy = join(work, 'copy')
  const git = (folder, ...args) => execFileSync('git', ['-C', folder, '-c', 'user.name=Test', '-c', 'user.email=test@practice.test', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  const commit = text => { writeFileSync(join(origin, 'file'), text); git(origin, 'add', '.'); git(origin, 'commit', '-qm', text) }
  mkdirSync(origin); execFileSync('git', ['init', '-q', '-b', 'main', origin]); commit('one')
  execFileSync('git', ['clone', '-q', origin, copy])
  assert.equal(await updateCheckout(copy), 0)
  commit('two'); commit('three')
  writeFileSync(join(copy, 'mine'), ''); assert.equal(await updateCheckout(copy), 0, 'own changes'); rmSync(join(copy, 'mine'))
  git(copy, 'switch', '-qc', 'other'); assert.equal(await updateCheckout(copy), 0, 'another branch'); git(copy, 'switch', '-q', 'main')
  assert.equal(readFileSync(join(copy, 'file'), 'utf8'), 'one')
  assert.equal(await updateCheckout(copy), 2); assert.equal(readFileSync(join(copy, 'file'), 'utf8'), 'three')
  rmSync(origin, { recursive: true }); assert.equal(await updateCheckout(copy), 0, 'no connection')
  assert.equal(await updateCheckout(work), 0, 'not a checkout')
})
test('packages are installed again when the ones asked for changed', async () => {
  const folder = join(work, 'packages'), lock = (path, packages) => writeFileSync(join(folder, path), JSON.stringify({ packages }))
  mkdirSync(join(folder, 'node_modules'), { recursive: true })
  lock('package-lock.json', { '': { dependencies: { one: '1' } }, 'node_modules/one': { version: '1.0.0' }, 'node_modules/for-windows': { version: '1.0.0', optional: true } })
  lock('node_modules/.package-lock.json', { 'node_modules/one': { version: '1.0.0' } })
  assert.equal(await installed(folder), true)
  lock('package-lock.json', { '': { dependencies: { one: '1' } }, 'node_modules/one': { version: '1.0.1' } }); assert.equal(await installed(folder), false)
  lock('package-lock.json', { '': { dependencies: { one: '1', two: '1' } }, 'node_modules/one': { version: '1.0.0' }, 'node_modules/two': { version: '1.0.0' } }); assert.equal(await installed(folder), false)
  assert.equal(await installed(work), false)
  for (const path of ['../..', '../../server', '..']) assert.equal(await installed(join(import.meta.dirname, path)), true, path)
})
