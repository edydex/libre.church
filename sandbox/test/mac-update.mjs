// The installed Mac app updating itself, with a stand-in for GitHub: a new version is prepared while
// the practice church stays open, is used after "Restart now", and one that does not start makes way
// for the one before it. Changes the app's folder for good: for a Mac (or a home) made for tests.
//   node test/mac-update.mjs "/Applications/libre.church sandbox.app/Contents/MacOS/Electron" [more arguments for the program]
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { campOf } from './camp.mjs'
import { commands, left } from './left.mjs'

const versions = createRequire(import.meta.url)('../mac/versions.cjs')
const [program, ...args] = process.argv.slice(2), home = process.env.SANDBOX_HOME || join(homedir(), '.libre.church-sandbox'), port = 9333
const step = text => console.log(`✔ ${text}`), wait = ms => new Promise(done => setTimeout(done, ms))
async function until(what, check, seconds = 120) { for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(500)) { const found = await Promise.resolve().then(check).catch(() => null); if (found) return found } throw new Error(`This did not happen: ${what}`) }
const mains = () => commands().filter(line => line.includes(program) && line.includes(`--remote-debugging-port=${port}`) && !line.includes('--type=') && !line.includes('mac-update.mjs')).map(line => Number(line.trim().split(' ')[0]))

/** A version made from the installed one, with some files changed. */
const work = mkdtempSync(join(tmpdir(), 'sandbox-update-'))
function version(commit, changes) {
  const from = join(versions.folder(home, versions.read(home).current), 'source'), to = join(work, commit, 'libre.church')
  cpSync(from, to, { recursive: true, filter: path => !/\/(node_modules|\.next|\.data)$/.test(path) })
  for (const [path, before, after] of changes) {
    const text = readFileSync(join(to, path), 'utf8'); assert.ok(text.includes(before), `${path} has changed: update this test`)
    writeFileSync(join(to, path), text.replace(before, after))
  }
  execFileSync('tar', ['-czf', join(work, `${commit}.tar.gz`), '-C', join(work, commit), 'libre.church'])
}
const NEW = randomBytes(20).toString('hex'), BROKEN = randomBytes(20).toString('hex')
let offered = null, asked = []
const github = createServer((request, answer) => {
  asked.push(request.url)
  const json = body => answer.setHeader('Content-Type', 'application/json').end(JSON.stringify(body))
  if (request.url.includes('/actions/workflows/sandbox.yml/runs?')) return json({ workflow_runs: offered ? [{ head_sha: offered }] : [] })
  if (request.url.includes('/compare/')) return json({ status: 'ahead' })
  const archive = /\/tar\.gz\/([0-9a-f]{40})$/.exec(request.url)
  if (archive) return answer.end(readFileSync(join(work, `${archive[1]}.tar.gz`)))
  answer.writeHead(404).end()
})
await new Promise(done => github.listen(0, '127.0.0.1', done))

const open = () => spawn(program, [...args, `--remote-debugging-port=${port}`], { stdio: 'ignore', detached: true, env: { ...process.env, SANDBOX_GITHUB: `http://127.0.0.1:${github.address().port}` } }).unref()
/** The open window, once it shows the practice church. */
async function desk() {
  const mine = url => url.startsWith('http://sandbox.localhost:')
  await until('the practice church opens', async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).some(item => mine(item.url)), 180)
  // Playwright loses track of pages that are still loading when it connects.
  await wait(6000)
  const browser = await until('the window answers', () => chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 10_000 }), 60)
  const page = await until('its page is there', () => browser.contexts().flatMap(context => context.pages()).find(item => mine(item.url())), 30)
  await page.waitForLoadState('load')
  return { page, notice: page.locator('#sandbox-notice'), leave: () => browser.close() }
}
async function quit() {
  for (const pid of mains()) process.kill(pid, 'SIGTERM')
  await until('everything stops', () => left(home).length === 0 && mains().length === 0, 40).catch(error => { console.log('Still running:', mains(), left(home)); throw error })
}
/** Only for looking at: a window behind others may not be drawn. */
const picture = async (page, name = '') => process.env.PICTURE && page.screenshot({ path: process.env.PICTURE.replace('.png', `${name}.png`), timeout: 10_000 }).catch(error => console.log(`- no picture: ${error.message.split('\n')[0]}`))
const state = page => page.evaluate(() => fetch('/__sandbox/state').then(answer => answer.json()))

try {
  open()
  let app = await desk()
  // One that was just installed is in use from here on.
  const first = versions.read(home).current
  version(NEW, [['src/App.jsx', '<small>libre.church</small>', '<small>libre.church, newer</small>']])
  await app.leave(); await quit()
  offered = NEW
  const before = Date.now()
  open(); app = await desk()
  const camp = await campOf(app.page), { run } = await state(app.page)
  await app.page.evaluate(event => fetch('/__sandbox/families', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event, count: 1 }) }), camp)
  const line = await app.page.locator('.feed li').first().innerText({ timeout: 15_000 })
  await until('a new version is ready', () => versions.read(home).next, 900)
  await app.notice.getByText('A new version is ready.').waitFor({ timeout: 10_000 })
  assert.equal(versions.read(home).current, first); assert.equal((await state(app.page)).run, run)
  assert.ok(asked.every(path => !/@|sandbox\.localhost/.test(path)))
  step(`a new version was prepared in ${Math.round((Date.now() - before) / 1000)} seconds after opening, and the practice church stayed open`)
  await picture(app.page)

  await app.notice.getByRole('button', { name: 'Restart now' }).click()
  await app.leave()
  await until('the new version opens', () => { const now = versions.read(home); return now.current !== first && now.previous === first && now.tries === 0 }, 180)
  app = await desk()
  await app.page.frameLocator('iframe[src^="http://admin."]').getByText('libre.church, newer').waitFor({ state: 'attached', timeout: 30_000 })
  assert.equal((await state(app.page)).run, run)
  await app.page.locator('.feed li', { hasText: line.split('\n').at(-1) }).first().waitFor({ timeout: 15_000 })
  step('after “Restart now” the new version is used, with the same practice church')

  // The next one builds, but does not start, and spoils the data on the way.
  const second = versions.read(home).current, kept = readFileSync(join(home, 'data', 'state.json'), 'utf8')
  version(BROKEN, [['sandbox/start.mjs', '  const sandbox = await startSandbox(', "  await (await import('node:fs/promises')).writeFile(join(data, 'state.json'), '{}')\n  throw new Error('Broken on purpose.')\n  const sandbox = await startSandbox("]])
  offered = BROKEN
  await app.leave(); await quit(); open(); app = await desk()
  await app.notice.getByRole('button', { name: 'Later' }).click({ timeout: 900_000 })
  assert.equal(versions.read(home).current, second)
  await app.leave(); await quit()
  step('“Later” leaves everything as it is')
  open()
  await until('the version before it is back', () => { const now = versions.read(home); return now.current === second && now.troubles[BROKEN] }, 180)
  app = await desk()
  await app.notice.getByText('The new version did not start').waitFor({ timeout: 30_000 })
  await picture(app.page, '-back')
  assert.equal(readFileSync(join(home, 'data', 'state.json'), 'utf8'), kept); assert.equal((await state(app.page)).run, run)
  // Two whole versions are removed here, which takes a slow Mac a while; only then does it look for a new one.
  await until('the versions no longer needed are gone', () => readdirSync(join(home, 'versions')).length <= 2, 90)
  await wait(6000)
  assert.equal(versions.read(home).next, null); assert.ok(readdirSync(join(home, 'versions')).length <= 2)
  step('a version that does not start makes way for the one before it, and is not tried again')
  await app.leave(); await quit()
  step('quitting stops everything')
} finally {
  for (const pid of mains()) try { process.kill(pid, 'SIGKILL') } catch { /* already gone */ }
  github.close(); rmSync(work, { recursive: true, force: true })
}
