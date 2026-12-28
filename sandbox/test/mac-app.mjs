// Opens the installed app as a person would and checks that it works and leaves nothing behind.
//   node test/mac-app.mjs "/Applications/libre.church sandbox.app/Contents/MacOS/Electron" [picture.png] [more arguments for the program]
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { _electron } from 'playwright-core'

const [executablePath, picture, ...args] = process.argv.slice(2), home = process.env.SANDBOX_HOME || join(homedir(), '.libre.church-sandbox')
const step = text => console.log(`✔ ${text}`)
const left = () => execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).split('\n').filter(line => line.includes(home) && !line.includes('mac-app.mjs') && !/^\s*\d+ (\/bin\/)?(ba|z)?sh /.test(line))

const program = await _electron.launch({ executablePath, args, timeout: 60_000 })
const desk = await program.firstWindow()
const problems = []
desk.on('pageerror', error => problems.push(error.message)); desk.on('dialog', dialog => dialog.accept())
await desk.waitForURL(/^http:\/\/sandbox\.localhost:/, { timeout: 180_000, waitUntil: 'load' })
step('it opens the practice church')

for (const [who, letters] of [['guest', '?'], ['admin', 'PW'], ['lead1', 'ST'], ['lead2', 'GF']]) await desk.frameLocator(`iframe[src^="http://${who}."]`).getByText(letters, { exact: true }).first().waitFor({ state: 'attached', timeout: 30_000 })
step('everyone’s tab is signed in')

const { forms } = await desk.evaluate(() => fetch('/__sandbox/state').then(answer => answer.json())), camp = forms.find(form => /camp/i.test(form.title)).id
await desk.evaluate(event => fetch('/__sandbox/families', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event, count: 1 }) }), camp)
await desk.locator('.feed li').first().waitFor({ timeout: 10_000 })
step('a sign-up shows in Activity')

// As a phone on the same network: let in while Phones is on, and only then.
const { network: { addresses: [address] } } = await desk.evaluate(() => fetch('/__sandbox/state').then(answer => answer.json()))
if (address) {
  const phones = open => desk.evaluate(open => fetch('/__sandbox/network', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ open }) }).then(answer => answer.json()), open)
  const visit = () => fetch(`http://${address}:${new URL(desk.url()).port}/calendar`, { headers: { Accept: 'text/html' }, redirect: 'manual', signal: AbortSignal.timeout(10_000) }).then(answer => answer.status)
  await assert.rejects(visit()); await phones(true)
  assert.equal(await visit(), 302); await phones(false)
  await assert.rejects(visit())
  step('phones get in while Phones is on, and only then')
} else console.log('- no network here, so phones were not tried')

const [box] = await Promise.all([program.waitForEvent('window'), desk.evaluate(() => { setTimeout(() => { window.answered = prompt('A note?', 'first') }, 50) })])
await box.locator('#answer').fill('On vacation'); await box.getByRole('button', { name: 'OK' }).click()
await desk.waitForFunction(() => window.answered === 'On vacation', null, { timeout: 10_000 })
step('pages can ask for a note')

const [more] = await Promise.all([program.waitForEvent('window'), desk.evaluate(() => { window.open(document.querySelector('iframe[src^="http://admin."]').src) })])
await more.getByText('PW', { exact: true }).first().waitFor({ state: 'attached', timeout: 20_000 })
await more.close()
step('a tab opens in a window of its own')
const agent = await desk.evaluate(() => navigator.userAgent)
assert.doesNotMatch(agent, /Electron|sandbox/i)

await desk.locator('button[data-view="4"]').click(); await desk.waitForTimeout(1500)
if (picture) await desk.screenshot({ path: picture })
assert.ok(left().length > 0)
await program.close()
for (let tries = 0; tries < 20 && left().length; tries++) await new Promise(done => setTimeout(done, 500))
assert.deepEqual(left(), [])
step('quitting stops everything')
assert.deepEqual(problems, [])
