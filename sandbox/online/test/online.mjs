// Plays through sandbox.libre.church on this computer: the real Worker in "wrangler dev", real
// containers in Docker, and Chrome, which is told that every *.libre.church name is this computer.
// Nothing here reaches Cloudflare. Limits are minutes long there and seconds long here.
//   npm --prefix sandbox run test:online           (needs Docker; the first run builds the image)
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import https from 'node:https'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'

const PORT = Number(process.env.SANDBOX_ONLINE_PORT ?? 5480), ONLINE = resolve(import.meta.dirname, '..'), HOME = 'https://sandbox.libre.church'
// With a port and a name of its own, one half of these tests can run beside the other: see online/README.md.
const NAME = `libre-church-sandbox-${PORT}`, CONFIG = join(ONLINE, `.wrangler-test-${PORT}.jsonc`)
const LIMITS = { AWAKE_AT_ONCE: 2, HOURS_A_DAY: 1, IDLE_MINUTES: 0.75, SAVE_MINUTES: 0.1, LOOK_SECONDS: 5, KEEP_DAYS: 0.003, NEW_PER_VISITOR_A_DAY: 9 }
let folder, worker, said = ''
const browsers = [], problems = []
const until = async (what, work, seconds = 60) => { for (const end = Date.now() + seconds * 1000; ;) { const got = await work(); if (got) return got; if (Date.now() > end) throw new Error(`Waited too long: ${what}\n${said.slice(-3000)}`); await new Promise(done => setTimeout(done, 400)) } }
const containers = async () => (await promisify(execFile)('docker', ['ps', '--filter', `name=${NAME}-Church`, '--format', '{{.Names}}'])).stdout.trim().split('\n').filter(name => name && !/proxy/.test(name))

/** A browser of its own, as on another computer or phone. */
async function browser(options = {}) {
  const made = await chromium.launch({ channel: 'chrome', executablePath: process.env.CHROME_PATH || undefined, args: [`--host-resolver-rules=MAP *.libre.church 127.0.0.1:${PORT}`, '--ignore-certificate-errors'] })
  browsers.push(made)
  const page = await (await made.newContext({ viewport: { width: 1500, height: 900 }, ...options })).newPage()
  page.setDefaultTimeout(40_000)
  page.on('pageerror', error => problems.push(error.message)); page.on('dialog', dialog => dialog.accept())
  return page
}
/** Asks the Worker directly, without a browser. */
const ask = (address, { method = 'GET', headers = {}, body } = {}) => new Promise((done, failed) => {
  const url = new URL(address), request = https.request({ host: '127.0.0.1', port: PORT, servername: url.hostname, rejectUnauthorized: false, method, path: url.pathname + url.search, headers: { Host: url.host, ...headers } }, answer => { let text = ''; answer.setEncoding('utf8').on('data', part => { text += part }).on('end', () => done({ status: answer.statusCode, headers: answer.headers, text })) })
  request.on('error', failed); request.end(body)
})
const state = desk => desk.evaluate(() => fetch('/__sandbox/state').then(answer => answer.json()))
const addressOf = (all, who, site = 'app') => all.sites[site].replace('*', all.names[who])
const openChurch = async page => { await page.goto(HOME); await page.getByRole('button', { name: 'Open a practice church' }).click(); await opened(page) }
const post = (page, path, body = {}) => page.evaluate(([path, body]) => fetch(`/__sandbox/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(answer => answer.json()), [path, body])
/** A practice church starts empty. This one goes on with Kids Camp; gives the camp's number. */
const fillIn = async page => { assert.deepEqual(await post(page, 'start-over', { from: 'camp' }), { ok: true }); return (await state(page)).forms.find(form => /camp/i.test(form.title)).id }
/** The desk with its tabs. If it does not come, says what the page and the Worker said instead. */
const opened = page => page.locator('.tab').first().waitFor({ timeout: 90_000 }).catch(async error => { throw new Error(`${error.message}\nThe page: ${await page.locator('body').innerText().catch(() => 'closed')}\nThe Worker:\n${said.split('\n').filter(line => !/wrangler:info/.test(line)).slice(-15).join('\n')}`) })

before(async () => { folder = await mkdtemp(join(tmpdir(), 'sandbox-online-')); await serve() }, { timeout: 1_000_000 })
async function stop() {
  if (worker?.pid) { const ending = worker; worker = null; const ended = new Promise(done => ending.once('exit', done)); try { process.kill(-ending.pid, 'SIGINT') } catch { /* ended already */ } await Promise.race([ended, new Promise(done => setTimeout(done, 20_000))]) }
  await rm(CONFIG, { force: true })
}
/** Starts the Worker, or starts it again with other limits; what it keeps stays. */
async function serve(limits = {}) {
  await stop(); said = ''
  // Wrangler answers for the routes of a real deployment only; here every name must reach the Worker.
  const settings = JSON.parse((await readFile(join(ONLINE, 'wrangler.jsonc'), 'utf8')).replace(/^\s*\/\/.*$/gm, ''))
  settings.name = NAME; delete settings.routes; Object.assign(settings.vars, LIMITS, limits)
  await writeFile(CONFIG, JSON.stringify(settings))
  const [program, ...args] = (process.env.WRANGLER ?? 'npx --yes wrangler@4.177.0').split(' ')
  worker = spawn(program, [...args, 'dev', '--config', CONFIG, '--port', PORT, '--ip', '127.0.0.1', '--local-protocol', 'https', '--persist-to', folder, '--show-interactive-dev-session=false', '--inspector-port', '0'], { cwd: ONLINE, stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, WRANGLER_DOCKER_BIN: join(ONLINE, 'docker.sh'), WRANGLER_SEND_METRICS: 'false', CI: '1' } })
  for (const stream of [worker.stdout, worker.stderr]) stream.on('data', data => { said += data; if (process.env.SHOW) process.stdout.write(data) })
  await until('wrangler dev', () => Promise.race([ask(`${HOME}/robots.txt`), new Promise((_, failed) => setTimeout(failed, 5000))]).then(answer => answer.status === 200, () => { if (worker.exitCode !== null || /Build failed/.test(said)) throw new Error(`Wrangler stopped.\n${said.slice(-4000)}`) }), 900)
}
after(async () => {
  for (const item of browsers) await item.close().catch(() => {})
  await stop()
  if (folder) await rm(folder, { recursive: true, force: true })
})

let desk, all, camp, phone, other, otherAll
test('a visitor gets a practice church of their own', { timeout: 180_000 }, async () => {
  desk = await browser()
  await desk.goto(HOME)
  await desk.getByText('Please don’t enter real people’s names').waitFor()
  assert.equal((await containers()).length, 0, 'looking at the page starts nothing')
  await openChurch(desk)
  all = await state(desk)
  assert.equal(all.online, true)
  await desk.getByText('Practice church. Everyone in it is made up.').waitFor()
  for (const [who, letters] of [['guest', '?'], ['admin', 'PW'], ['event', 'AM'], ['lead1', 'ST'], ['lead2', 'GF']]) {
    const address = addressOf(all, who)
    assert.match(address, /^https:\/\/[a-z0-9-]{1,63}\.libre\.church$/, 'one level under libre.church')
    await desk.frameLocator(`iframe[src^="${address}"]`).getByText(letters, { exact: true }).first().waitFor({ state: 'attached' })
  }
  // It starts empty; the camp is one choice away.
  assert.deepEqual([all.start.from, all.forms, all.activity], ['empty', [], []])
  await desk.getByRole('button', { name: 'Start over' }).click(); await desk.getByRole('button', { name: 'Start over from Kids Camp, filled in' }).click()
  await desk.locator('.toast', { hasText: 'Started over: Kids Camp' }).waitFor({ timeout: 60_000 })
  all = await state(desk)
  camp = all.forms.find(form => /camp/i.test(form.title)).id
  if (process.env.PICTURES) await desk.screenshot({ path: join(process.env.PICTURES, 'desk.png') })
})

test('a phone joins by the code, from anywhere, and everyone sees what it does', { timeout: 120_000 }, async () => {
  await desk.getByRole('button', { name: 'Phones' }).click()
  const [, address] = /^Code for (https:\S+)$/.exec(await desk.locator('.qr svg').getAttribute('aria-label'))
  assert.match(address, /^https:\/\/sandbox\.libre\.church\/join\//)
  if (process.env.PICTURES) await desk.screenshot({ path: join(process.env.PICTURES, 'phones.png') })
  await desk.keyboard.press('Escape')

  phone = await browser({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true })
  await phone.goto(address)
  await phone.getByText('Please don’t enter real people’s details.').waitFor()
  if (process.env.PICTURES) await phone.screenshot({ path: join(process.env.PICTURES, 'join.png') })
  await phone.getByRole('button', { name: 'Open the app' }).click()
  await phone.waitForURL(/-ph001-[a-z2-7]{10}-app-sandbox\.libre\.church\/$/)
  const origin = new URL(phone.url()).origin
  const admin = await desk.context().newPage(); admin.setDefaultTimeout(40_000)
  await admin.goto(`${addressOf(all, 'admin')}/events/${camp}/sign-ups`)
  await admin.locator('.signup').first().waitFor()

  await phone.goto(`${origin}/events/${camp}`)
  await phone.getByLabel('Your name').fill('Vera Test'); await phone.getByLabel('Email', { exact: true }).fill('vera@example.com'); await phone.getByLabel('Phone', { exact: true }).fill('206-555-0199')
  await phone.getByLabel('Child’s full name').fill('Timur Test'); await phone.getByLabel('Age on the first day').fill('9'); await phone.locator('input[name="person-0-gender"]').first().check()
  await phone.getByLabel('Allergies').fill('Peanuts'); await phone.getByLabel(/Emergency contact/).fill('Grandma, 206-555-0198'); await phone.getByLabel(/Who may pick up/).fill('Grandma'); await phone.getByLabel(/I give permission/).check()
  await phone.getByRole('button', { name: 'Sign up', exact: true }).click()
  await admin.getByText('Vera Test').waitFor()
  await desk.locator('.feed li').filter({ hasText: /Phone 1.*signed up 1 person/ }).waitFor()

  const [card] = await Promise.all([phone.context().waitForEvent('page'), phone.getByRole('link', { name: /^Pay \$/ }).or(phone.getByRole('button', { name: /^Pay \$/ })).click()])
  await card.click('#fill'); await card.click('#pay')
  await card.waitForURL(/payment=done/)
  await admin.locator('.signup', { hasText: 'Vera Test' }).getByText('Paid', { exact: true }).waitFor()
  await card.close(); await admin.close()

  // The same code again: the same phone, not another one.
  await phone.goto(address); await phone.getByRole('button', { name: 'Open the app' }).click()
  await phone.waitForURL(url => url.origin === origin)
  assert.equal((await phone.evaluate(() => fetch('/__sandbox/mail.json?all=1').then(answer => answer.json()))).all, false, 'a phone does not read everyone’s mail')
})

test('nobody gets further than their address', { timeout: 60_000 }, async () => {
  const guest = new URL(phone.url()).hostname, admin = new URL(addressOf(all, 'admin')).hostname, [code, , mine] = guest.split('-')
  const refused = async (host, path = '/', headers) => { const answer = await ask(`https://${host}${path}`, { headers: { Accept: 'text/html', ...headers } }); assert.ok([403, 404].includes(answer.status), `${host}${path}: ${answer.status}`); assert.doesNotMatch(answer.text, /__SANDBOX__/) }
  await refused(`${code}-admin-${mine}-app-sandbox.libre.church`)
  await refused(`${code}-guest-${mine}-app-sandbox.libre.church`)
  await refused(`0000000000-house-0000000000-web-sandbox.libre.church`)
  await refused(`aaaaaaaaaa-admin-${admin.split('-')[2]}-app-sandbox.libre.church`)
  await refused('sandbox.libre.church', '/__sandbox/state')
  await refused('sandbox.libre.church', '/__sandbox/state', { 'x-sandbox-owner': '1', 'x-sandbox-key': mine })
  await refused('sandbox.libre.church', `/join/${code}/guest/${mine}`, { 'x-sandbox-owner': '1' })
  await refused('sandbox.libre.church', '/__sandbox/state', { Cookie: `sandbox_church=${code}.${mine}` })
  await refused('sandbox.libre.church', `/join/${code}/admin/${mine}`)
  const page = await ask(`https://${admin}/`, { headers: { Accept: 'text/html' } })
  assert.equal(page.headers['referrer-policy'], 'same-origin', 'the address does not leak to other websites'); assert.match(page.headers['x-robots-tag'], /noindex/)
})

test('the container reaches nothing outside', { timeout: 60_000 }, async () => {
  const [name] = await containers()
  const code = `const tryIt = url => fetch(url, { signal: AbortSignal.timeout(4000) }).then(answer => 'answered ' + answer.status, error => 'nothing'); console.log(await tryIt('https://example.com/'), await tryIt('http://1.1.1.1/'))`
  const { stdout } = await promisify(execFile)('docker', ['exec', name, 'node', '--input-type=module', '-e', code])
  assert.doesNotMatch(stdout, /answered 200/)
})

test('two visitors never meet, and there is a most at once', { timeout: 180_000 }, async () => {
  other = await browser(); await openChurch(other); otherAll = await state(other)
  assert.notEqual(addressOf(all, 'admin'), addressOf(otherAll, 'admin'))
  assert.ok(!otherAll.activity.some(item => /Phone 1/.test(item.who + item.label)), 'the other church knows nothing of this one')
  // The administrator of one church is nobody in the other, even with the same browser and cookies.
  const workspace = await other.context().newPage(); await workspace.goto(`${addressOf(otherAll, 'admin', 'church')}/admin`); await workspace.getByRole('navigation').first().waitFor()
  const token = (await other.context().cookies(addressOf(otherAll, 'admin', 'church'))).find(cookie => cookie.name === 'payload-token')
  assert.ok(token.secure && token.httpOnly && token.domain.startsWith(otherAll.names.admin), 'a sign-in belongs to one address')
  const me = async (address, cookie) => JSON.parse((await ask(`${address}/api/users/me`, { headers: { 'Sec-Fetch-Site': 'same-origin', Cookie: `payload-token=${cookie}` } })).text).user
  assert.ok(await me(addressOf(otherAll, 'admin', 'church'), token.value)); assert.equal(await me(new URL(phone.url()).origin.replace('-app-', '-web-'), token.value), null)
  await workspace.close()

  const third = await browser()
  await third.goto(HOME); await third.getByRole('button', { name: 'Open a practice church' }).click()
  await third.getByText('All practice churches are in use right now.').waitFor()
  assert.equal((await containers()).length, 2)
  await third.context().browser().close()
})

test('it goes to sleep when nobody uses it, and comes back as it was left', { timeout: 300_000 }, async () => {
  // Something kept, someone signed in to the workspace, and a tab left in the middle of something.
  await desk.evaluate(() => fetch('/__sandbox/keep', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Before sleeping' }) }).then(answer => answer.json()))
  await until('open again after keeping', async () => (await state(desk).catch(() => ({}))).saved?.length === 1)
  const before = await state(desk), workspace = await desk.context().newPage()
  await workspace.goto(`${addressOf(all, 'admin', 'church')}/admin`); await workspace.getByRole('navigation').first().waitFor()
  const signedIn = (await desk.context().cookies(addressOf(all, 'admin', 'church'))).find(cookie => cookie.name === 'payload-token').value
  await workspace.close()

  await desk.getByRole('heading', { name: 'The practice church is asleep' }).waitFor({ timeout: 120_000 })
  await phone.getByRole('button', { name: 'Wake it up' }).waitFor({ timeout: 60_000 })
  await until('no containers', async () => (await containers()).length === 0)
  if (process.env.PICTURES) await desk.screenshot({ path: join(process.env.PICTURES, 'asleep.png') })
  // Pages left open ask by themselves again and again; that does not wake it.
  await new Promise(done => setTimeout(done, 4000)); assert.equal((await containers()).length, 0)

  const began = Date.now()
  await desk.getByRole('button', { name: 'Wake it up' }).click()
  await desk.getByRole('heading', { name: 'The practice church is asleep' }).waitFor({ state: 'hidden', timeout: 90_000 })
  console.log(`# awake again after ${((Date.now() - began) / 1000).toFixed(1)} s`)
  const now = await state(desk)
  assert.equal(now.run, before.run, 'every tab goes on where it was'); assert.deepEqual(now.saved, before.saved)
  assert.deepEqual(now.activity.map(item => item.text), before.activity.map(item => item.text)); assert.deepEqual(now.unread, before.unread)
  const answer = JSON.parse((await ask(`${addressOf(all, 'admin', 'church')}/api/users/me`, { headers: { 'Sec-Fetch-Site': 'same-origin', Cookie: `payload-token=${signedIn}` } })).text)
  assert.ok(answer.user, 'the administrator is still signed in')
  // The phone wakes by itself, or by its own button.
  await phone.getByRole('button', { name: 'Wake it up' }).click(); await phone.getByRole('button', { name: 'Wake it up' }).waitFor({ state: 'hidden' })
  await phone.goto(`${new URL(phone.url()).origin}/events/${camp}`)
  const admin = await desk.context().newPage(); admin.setDefaultTimeout(40_000)
  await admin.goto(`${addressOf(all, 'admin')}/events/${camp}/sign-ups`)
  await admin.locator('.signup', { hasText: 'Vera Test' }).getByText('Paid', { exact: true }).waitFor()
  // Payments, which are sealed with the church's own secret, still work, and so does starting over.
  await desk.evaluate(event => fetch('/__sandbox/families', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event, count: 1 }) }), camp)
  await desk.evaluate(id => fetch('/__sandbox/start-over', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: id }) }), now.saved[0].id)
  await admin.locator('.signup', { hasText: 'Vera Test' }).waitFor(); await admin.close()
})

test('the desk opens on another computer with its link, and phones can be turned off', { timeout: 120_000 }, async () => {
  const { link } = await desk.evaluate(() => fetch('/__sandbox/link').then(answer => answer.json())), second = await browser()
  await second.goto(link); await second.waitForURL(`${HOME}/`); await second.locator('.tab').first().waitFor({ timeout: 90_000 })
  assert.equal((await state(second)).run, (await state(desk)).run)
  await second.evaluate(() => fetch('/__sandbox/network', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"open":false}' }))
  await phone.reload(); await phone.getByRole('heading', { name: 'Phones are turned off' }).waitFor()
  await second.context().browser().close()
})

test('deleting it removes everything, and what nobody visits is deleted by itself', { timeout: 420_000 }, async () => {
  await desk.getByRole('button', { name: 'Help' }).click(); await desk.getByRole('button', { name: 'Delete this practice church' }).click()
  await desk.getByRole('button', { name: 'Open a practice church' }).waitFor()
  const admin = addressOf(all, 'admin')
  assert.equal((await ask(admin, { headers: { Accept: 'text/html' } })).status, 404)
  // The other one fell asleep above; its days (seconds here) are over soon.
  await other.context().browser().close()
  await until('deleted', async () => (await ask(`${addressOf(otherAll, 'admin')}/__sandbox/live`)).status === 404, 360)
  await until('no containers', async () => (await containers()).length === 0)
  const { kept, awake, hoursInLast32Days } = await numbers()
  assert.deepEqual([kept, awake], [0, 0]); assert.ok(hoursInLast32Days > 0, 'the hours it used still count')
  assert.deepEqual(problems, [])
})

const numbers = async () => JSON.parse((await ask(`${HOME}/status.json`)).text)
test('one practice church has a most for a day, whoever is using it', { timeout: 180_000 }, async () => {
  await serve({ HOURS_A_DAY: 0.01, IDLE_MINUTES: 30, KEEP_DAYS: 1 })
  desk = await browser(); await openChurch(desk)
  const busy = setInterval(() => { desk.evaluate(() => fetch('/__sandbox/here', { method: 'POST' })).catch(() => {}) }, 2000)
  await desk.getByText(/It was awake for .* today, the most for one day/).waitFor({ timeout: 90_000 }); clearInterval(busy)
  await until('no containers', async () => (await containers()).length === 0)
  await desk.getByRole('button', { name: 'Wake it up' }).click(); await desk.getByText(/come back tomorrow/).waitFor()
  assert.equal((await containers()).length, 0)
})
test('when the month’s hours are used up, everything stops and new visitors are told so', { timeout: 180_000 }, async () => {
  const used = (await numbers()).hoursInLast32Days
  await serve({ HOURS_A_MONTH: used + 0.02, IDLE_MINUTES: 0.5, KEEP_DAYS: 1 })
  desk = await browser(); await openChurch(desk)
  const busy = setInterval(() => { desk.evaluate(() => fetch('/__sandbox/here', { method: 'POST' })).catch(() => {}) }, 2000)
  await desk.getByText(/their hours are used up/).waitFor({ timeout: 120_000 }); clearInterval(busy)
  await until('no containers', async () => (await containers()).length === 0)
  const now = await numbers(); assert.equal(now.full, 'Full this month'); assert.ok(now.hoursInLast32Days <= used + 0.03, `${now.hoursInLast32Days} of ${used + 0.02}`)
  const late = await browser(); await late.goto(HOME); await late.getByRole('heading', { name: 'Full this month' }).waitFor()
  if (process.env.PICTURES) await late.screenshot({ path: join(process.env.PICTURES, 'full.png') })
  assert.equal(await late.getByRole('button').count(), 0)
  assert.equal((await ask(`${HOME}/new`, { method: 'POST', headers: { Origin: HOME, Accept: 'text/html' } })).status, 503)
  assert.equal((await containers()).length, 0)
})
test('switched off, it stops what is awake and keeps it; switched on, it is all there', { timeout: 240_000 }, async () => {
  await serve({ KEEP_DAYS: 1, IDLE_MINUTES: 30 })
  await desk.getByRole('button', { name: 'Wake it up' }).click(); await desk.locator('#d-asleep').waitFor({ state: 'hidden', timeout: 90_000 })
  await desk.evaluate(event => fetch('/__sandbox/families', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event, count: 1 }) }), await fillIn(desk))
  const before = (await state(desk)).activity.map(item => item.text); assert.ok(before.length > 0)
  // Stopping wrangler also stops its containers at once, which Cloudflare does not do: wait until this was saved.
  const saves = said.split('was saved').length; await until('saved', () => said.split('was saved').length > saves)
  await serve({ KEEP_DAYS: 1, IDLE_MINUTES: 30, OPEN: 'no' })
  await until('no containers', async () => (await containers()).length === 0)
  assert.equal((await numbers()).open, false)
  const late = await browser(); await late.goto(HOME); await late.getByRole('heading', { name: 'Closed for now' }).waitFor()
  await serve({ KEEP_DAYS: 1, IDLE_MINUTES: 30 })
  await desk.goto(HOME); await desk.locator('.tab').first().waitFor({ timeout: 90_000 })
  assert.deepEqual((await state(desk)).activity.map(item => item.text), before)
})
test('when Cloudflare switches off the computer under it, it carries on in another container', { timeout: 180_000 }, async () => {
  await serve({ KEEP_DAYS: 1, IDLE_MINUTES: 30, SAVE_MINUTES: 30 })
  const mine = await browser(); await openChurch(mine)
  const event = await fillIn(mine)
  await mine.evaluate(id => fetch('/__sandbox/families', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event: id, count: 1 }) }), event)
  const before = await state(mine), docker = async (...args) => (await promisify(execFile)('docker', args)).stdout.trim(), [name] = await containers(), first = await docker('inspect', '-f', '{{.Id}}', name)
  assert.ok(before.activity.length > 0)
  await docker('kill', '--signal', 'TERM', name)
  await until('another container', () => docker('inspect', '-f', '{{.Id}}', name).then(id => id !== first, () => false), 90)
  const after = await until('open again', () => state(mine).then(now => now.run && now, () => null), 90)
  assert.equal(after.run, before.run); assert.deepEqual(after.activity.map(item => item.text), before.activity.map(item => item.text), 'nothing was lost, though it had not been saved before')
  // The samples can go here too; how it was is kept.
  assert.deepEqual(await post(mine, 'remove-samples'), { ok: true })
  const empty = await state(mine); assert.deepEqual([empty.forms, empty.saved.map(point => point.title)], [[], ['Before removing the samples']])
})
