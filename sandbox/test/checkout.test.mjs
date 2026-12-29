// How a copy of the repository keeps itself up to date for npm run sandbox.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { installed, updateCheckout } from '../lib/checkout.mjs'

const work = mkdtempSync(join(tmpdir(), 'sandbox-checkout-'))
after(() => rmSync(work, { recursive: true, force: true }))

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
