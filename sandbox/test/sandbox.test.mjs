// Plays through the practice church in a real browser: the check that the sandbox still fits the app
// and the church server. Uses its own data and ports, so it can run beside a sandbox in use.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import pg from 'pg'
import { chromium } from 'playwright-core'
import { startSandbox } from '../sandbox.mjs'

const PORT = 5460
let sandbox, browser, desk, data
const problems = []
const at = (who, path = '/', site = 0) => `http://${who}.sandbox.localhost:${PORT + site}${path}`
/** One more window of this person's. Everyone keeps their own sign-in, as on the desk. */
async function visit(who, path, site) {
  const page = await desk.context().newPage()
  page.setDefaultTimeout(15_000)
  page.on('pageerror', error => problems.push(`${who}: ${error.message}`)); page.on('dialog', dialog => dialog.accept())
  await page.goto(at(who, path, site))
  return page
}
const activity = () => desk.locator('.feed li')

before(async () => {
  data = await mkdtemp(join(tmpdir(), 'libre-sandbox-'))
  sandbox = await startSandbox({ port: PORT, data, from: 'camp', builds: process.env.SANDBOX_BUILDS || undefined, tell: text => console.log(`# ${text}`) })
  browser = await chromium.launch({ channel: 'chrome', executablePath: process.env.CHROME_PATH || undefined })
  desk = await (await browser.newContext({ viewport: { width: 1500, height: 900 } })).newPage()
  desk.on('pageerror', error => problems.push(`desk: ${error.message}`))
  await desk.goto(sandbox.address)
}, { timeout: 420_000 })
after(async () => { await browser?.close(); await sandbox?.stop(); if (data) await rm(data, { recursive: true, force: true }) })

let camp
test('the desk opens everyone’s tab, signed in as themselves', { timeout: 60_000 }, async () => {
  for (const [who, letters] of [['guest', '?'], ['admin', 'PW'], ['event', 'AM'], ['lead1', 'ST'], ['lead2', 'GF']]) {
    await desk.waitForFunction(host => [...document.querySelectorAll('iframe')].some(frame => frame.src.includes(host)), `//${who}.`)
    const frame = desk.frameLocator(`iframe[src^="http://${who}."]`)
    await frame.getByText(letters, { exact: true }).first().waitFor({ state: 'attached' })
  }
  camp = (await desk.evaluate(() => fetch('/__sandbox/state').then(answer => answer.json()))).forms.find(form => /camp/i.test(form.title)).id
  assert.ok(camp)
})

test('a guest signs up and pays while the others watch', { timeout: 90_000 }, async () => {
  const [admin, leader, guest] = await Promise.all([visit('admin', `/events/${camp}/sign-ups`), visit('lead1', `/events/${camp}/my-team`), visit('guest', `/events/${camp}`)])
  await guest.getByLabel('Your name').fill('Vera Test')
  // Someone else signs up meanwhile: the list moves, and what the guest typed stays.
  const online = () => admin.locator('.signup').count()
  await admin.locator('.signup').first().waitFor()
  const count = await online()
  await desk.evaluate(event => fetch('/__sandbox/families', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event, count: 1 }) }), camp)
  await admin.waitForFunction(before => document.querySelectorAll('.signup').length > before, count)
  assert.equal(await guest.getByLabel('Your name').inputValue(), 'Vera Test')

  await guest.getByLabel('Email', { exact: true }).fill('vera@example.com'); await guest.getByLabel('Phone', { exact: true }).fill('206-555-0199')
  await guest.getByLabel('Child’s full name').fill('Timur Test'); await guest.getByLabel('Age on the first day').fill('9'); await guest.locator('input[name="person-0-gender"]').first().check()
  await guest.getByLabel('Allergies').fill('Peanuts'); await guest.getByLabel(/Emergency contact/).fill('Grandma, 206-555-0198'); await guest.getByLabel(/Who may pick up/).fill('Grandma'); await guest.getByLabel(/I give permission/).check()
  await guest.getByRole('button', { name: 'Sign up', exact: true }).click()
  await leader.getByText('Timur Test').waitFor()
  await admin.getByText('Vera Test').waitFor()

  const [card] = await Promise.all([guest.context().waitForEvent('page'), guest.getByRole('link', { name: /^Pay \$/ }).or(guest.getByRole('button', { name: /^Pay \$/ })).click()])
  await card.click('#fill'); await card.fill('[name=number]', '4111 1111 1111 1111'); await card.click('#pay')
  await card.getByText(/takes only test cards/).waitFor(); assert.equal(await card.inputValue('[name=number]'), '')
  await card.click('#fill'); await card.fill('[name=number]', '4000 0000 0000 0002'); await card.click('#pay')
  await card.getByText('Your card was declined.').waitFor()
  await card.click('#fill'); await card.click('#pay')
  await card.waitForURL(/payment=done/)
  await admin.locator('.signup', { hasText: 'Vera Test' }).getByText('Paid', { exact: true }).waitFor()
  await activity().filter({ hasText: /Guest paid \$150\.00 by card/ }).waitFor()

  const mail = await visit('guest', '/__sandbox/mail')
  await mail.locator('#list button').first().click()
  await mail.frameLocator('iframe').getByText('Vera Test').first().waitFor()
  await Promise.all([admin, leader, guest, card, mail].map(page => page.close()))
})

test('a leader checks a child in and out, and writes to the families', { timeout: 60_000 }, async () => {
  const [admin, leader] = await Promise.all([visit('admin', `/events/${camp}/check-in`), visit('lead1', `/events/${camp}/check-in`)])
  await leader.getByRole('button', { name: 'Check in Timur Test' }).click()
  await admin.getByRole('button', { name: 'Pick up Timur Test' }).waitFor()
  await leader.getByRole('button', { name: 'Pick up Timur Test' }).click()
  await leader.getByLabel(/Who is picking/).fill('Grandma'); await leader.getByRole('button', { name: 'Picked up' }).click()
  await admin.getByText(/Picked up by Grandma/).waitFor()
  await leader.goto(at('lead1', `/events/${camp}/messages`))
  await leader.getByLabel('Subject').fill('Water bottles'); await leader.getByLabel('Message').fill('Please send one.'); await leader.getByRole('button', { name: /^Send to/ }).click()
  await leader.getByText(/Sent to \d+ famil/).waitFor()
  await Promise.all([admin.close(), leader.close()])
})

test('at an overnight event people stay checked in; a change shows at once, and is undone when the church does not answer', { timeout: 60_000 }, async () => {
  const retreat = (await desk.evaluate(() => fetch('/__sandbox/state').then(answer => answer.json()))).forms.find(form => /retreat/i.test(form.title)).id
  const admin = await visit('admin', `/events/${retreat}/check-in`), days = admin.getByLabel('Day'), row = admin.locator('.checkin').first()
  let answers = 'slow', saved = 0
  await admin.route(/\/check-in$/, async route => {
    if (route.request().method() !== 'POST') return route.continue()
    if (answers === 'never') return undefined
    await new Promise(done => setTimeout(done, 1500)); saved++
    return route.continue()
  })
  await row.waitFor()
  const dates = await days.locator('option').evaluateAll(options => options.map(option => option.value))
  assert.equal(dates.length, 3)
  await days.selectOption(dates[0]); await admin.waitForFunction(() => !/Loading/.test(document.body.innerText))
  await row.getByRole('button', { name: /^Check in/ }).click()
  await row.getByText(/^Here since/).waitFor(); assert.equal(saved, 0, 'shown before it was sent')
  // The day opened next waits for the answer, so it has the person too.
  await days.selectOption(dates[2]); await row.getByText(/^Here since \w{3}, /).waitFor(); assert.equal(saved, 1)
  await admin.getByText(/^1 here/).waitFor(); assert.equal(await row.getByRole('button', { name: /^Undo/ }).count(), 0)
  answers = 'never'
  const next = admin.locator('.checkin').nth(1)
  await next.getByRole('button', { name: /^Check in/ }).click(); await next.getByText(/^Here since/).waitFor()
  await admin.locator('.toast', { hasText: /did not answer within 5 seconds. It has been undone/ }).waitFor()
  await next.getByRole('button', { name: /^Check in/ }).waitFor(); await admin.getByText(/^1 here/).waitFor()
  await admin.close()
})

test('the administrator adds an event, gives access and refunds', { timeout: 90_000 }, async () => {
  const [admin, guest, leader] = await Promise.all([visit('admin', '/events/new'), visit('guest', '/calendar'), visit('lead2', `/events/${camp}`)])
  await admin.getByLabel('Title').fill('Picnic'); await admin.getByLabel('Who can see it').selectOption('public'); await admin.getByLabel('People sign up on the event page').check()
  // Its form, built in the app: one question of its own, and only the extra page it needs.
  await admin.getByRole('button', { name: 'Next: the sign-up form' }).click()
  await admin.getByRole('button', { name: /A simple form/ }).click()
  await admin.getByRole('button', { name: '+ Add a question', exact: true }).click()
  await admin.getByLabel('Question', { exact: true }).fill('What will you bring?')
  await admin.getByRole('link', { name: 'Form settings' }).click()
  for (const name of [/Teams/, /Check-in/, /Messages/]) assert.equal(await admin.getByRole('checkbox', { name }).isChecked(), false)
  await admin.getByRole('checkbox', { name: /Messages/ }).check()
  await admin.getByRole('link', { name: 'Preview' }).click()
  await admin.getByLabel(/What will you bring/).waitFor()
  await admin.getByRole('button', { name: 'Save', exact: true }).click(); await admin.getByText('Saved', { exact: true }).waitFor()
  const picnic = /events\/(\d+)\/form/.exec(admin.url())[1]
  await admin.goto(at('admin', `/events/${picnic}/sign-ups`))
  const tabs = admin.getByRole('navigation', { name: 'People at this event' })
  await tabs.waitFor()
  assert.deepEqual(await tabs.getByRole('link').allTextContents(), ['Sign-ups', 'Messages'])
  await guest.getByText('Picnic').first().waitFor()
  const form = await visit('guest', `/events/${picnic}`)
  await form.getByLabel(/What will you bring/).waitFor(); await form.close()

  const work = await visit('admin', '/admin/people', 1)
  await work.getByLabel('Access for Galina Frost').selectOption('leader')
  await work.getByRole('dialog').getByLabel(/All sign-ups/).first().check(); await work.getByRole('button', { name: 'Save access' }).click()
  await leader.getByRole('link', { name: 'Sign-ups' }).waitFor()

  const stripe = await visit('admin', '/__sandbox/stripe', 1)
  await stripe.locator('tbody tr').first().getByRole('button', { name: 'Refund' }).click(); await stripe.locator('td form button.main').click()
  await stripe.getByText('Refunded', { exact: true }).nth(1).waitFor()
  await admin.goto(at('admin', `/events/${camp}/sign-ups`))
  await admin.locator('.signup', { hasText: 'Vera Test' }).getByText(/due|not paid|owed/i).first().waitFor()
  await Promise.all([admin, guest, leader, work, stripe].map(page => page.close()))
})

test('an invited person joins from the email', { timeout: 60_000 }, async () => {
  const admin = await visit('admin', '/me')
  await admin.getByRole('button', { name: 'Invite someone' }).click()
  await admin.getByLabel('Name').fill('New Helper'); await admin.getByLabel('Email', { exact: true }).fill('helper@example.com'); await admin.getByRole('button', { name: /send|invite/i }).last().click()
  await activity().filter({ hasText: 'invited helper@example.com' }).waitFor()
  const mail = await visit('gst02', '/__sandbox/mail')
  await mail.locator('#everyone input').check(); await mail.locator('#list button', { hasText: 'helper@example.com' }).click()
  await mail.frameLocator('iframe').getByRole('link', { name: /join/i }).click()
  await mail.getByText('NH', { exact: true }).first().waitFor()
  await Promise.all([admin.close(), mail.close()])
})

const ask = (host, port, path, headers = {}) => new Promise((resolve, reject) => { http.get({ host, port, path, headers }, answer => { answer.resume(); resolve(answer.statusCode) }).on('error', reject) })
test('the network gets in only when it is let in, and only as a guest', { timeout: 30_000 }, async t => {
  const post = (path, body) => desk.evaluate(([path, body]) => fetch(`/__sandbox/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(answer => answer.json()), [path, body])
  const { network, invitations } = await desk.evaluate(() => fetch('/__sandbox/state').then(answer => answer.json()))
  const [address] = network.addresses
  if (!address) return t.skip('This computer is not on a network.')
  await assert.rejects(ask(address, PORT, '/'))
  await post('network', { open: true })
  const html = { Accept: 'text/html' }
  assert.equal(await ask(address, PORT, '/calendar', html), 302)
  assert.equal(await ask(address, PORT, invitations.lead1), 200)
  assert.equal(await ask(address, PORT, '/__sandbox/enter?as=admin&k=guess'), 403)
  assert.equal(await ask(address, PORT + 1, '/__sandbox/stripe'), 403)
  assert.equal(await ask(address, PORT, '/__sandbox/state'), 404)
  assert.equal(await ask(address, PORT, '/', { Host: `admin.sandbox.localhost:${PORT}` }), 421, 'a name of this computer’s own does not help')
  await assert.rejects(ask(address, PORT + 3, '/'), 'the church server itself stays closed')
  await post('network', { open: false })
  await assert.rejects(ask(address, PORT, '/'))
})

test('keeping a point, an empty church, and coming back', { timeout: 120_000 }, async () => {
  const over = async name => { await desk.click('#over'); await desk.getByRole('button', { name: `Start over from ${name}` }).click(); await desk.locator('.toast', { hasText: `Started over: ${name}` }).waitFor({ timeout: 30_000 }) }
  await desk.click('#over'); await desk.fill('#keep input', 'Checked'); await desk.click('#keep button'); await desk.locator('.points b', { hasText: 'Checked' }).waitFor(); await desk.keyboard.press('Escape')
  await over('Empty church')
  await desk.getByText('What people do shows here').waitFor()
  // Nothing in it but the people with tabs, and what they need to set it up: the organizer adds an event, and cards can be taken.
  const client = new pg.Client({ connectionString: sandbox.database.url('church') }); await client.connect()
  const { rows: [has] } = await client.query(`SELECT ${['people', 'events', 'songs', 'teams', 'home_groups', 'event_registrations', 'serving_assignments', 'gifts'].map(table => `(SELECT count(*)::int FROM ${table}) AS ${table}`).join(', ')}`); await client.end()
  assert.deepEqual(has, { people: 6, events: 0, songs: 0, teams: 0, home_groups: 0, event_registrations: 0, serving_assignments: 0, gifts: 0 })
  const organizer = await visit('event', '/events/new')
  await organizer.getByLabel('Title').fill('Spring Camp'); await organizer.getByLabel('Who can see it').selectOption('public'); await organizer.getByLabel('People sign up on the event page').check()
  await organizer.getByRole('button', { name: 'Next: the sign-up form' }).click(); await organizer.getByRole('button', { name: /A children’s event/ }).click()
  await organizer.getByRole('link', { name: 'Form settings' }).click(); await organizer.getByRole('button', { name: 'Set a price' }).click(); await organizer.getByLabel(/^Price per person \(/).fill('150')
  await organizer.getByRole('button', { name: 'Add a way to pay' }).click(); assert.equal(await organizer.getByLabel('Way to pay 1').inputValue(), 'stripe')
  await organizer.getByRole('button', { name: 'Save', exact: true }).click(); await organizer.getByText('Saved', { exact: true }).waitFor(); await organizer.close()
  assert.equal((await desk.evaluate(() => fetch('/__sandbox/state').then(answer => answer.json()))).forms.length, 1)
  await over('Songs and weekly services')
  const guest = await visit('guest', '/songs')
  await guest.getByText('Amazing Grace').first().waitFor()
  await over('Checked')
  await activity().filter({ hasText: 'invited helper@example.com' }).waitFor()
  await guest.close()
})

test('a tab that signs in while the church is exchanged tries again by itself', { timeout: 60_000 }, async () => {
  const real = globalThis.fetch
  let asked = 0
  globalThis.fetch = (address, ...rest) => /heritage-community\.json$/.test(String(address)) && !asked++ ? Promise.reject(new Error('The church server is gone for a moment.')) : real(address, ...rest)
  // A browser that was never here, so it signs in.
  const fresh = await browser.newContext()
  try {
    const page = await fresh.newPage()
    await page.goto(at('guest', '/songs'))
    await page.getByText('Amazing Grace').first().waitFor()
    assert.equal(asked, 2, 'the first time failed, the second did not')
  } finally { globalThis.fetch = real; await fresh.close() }
})

test('a practice church from an older version is brought up to date', { timeout: 60_000 }, async () => {
  const ask = async (database, text) => { const client = new pg.Client({ connectionString: sandbox.database.url(database) }); await client.connect(); try { return (await client.query(text)).rows } finally { await client.end() } }
  const { saved: [point] } = await desk.evaluate(() => fetch('/__sandbox/state').then(answer => answer.json()))
  // As it was before events had teams.
  await ask(point.id, `DROP TABLE event_messages, event_check_ins, event_team_members, event_team_leaders, event_teams, event_team_settings; DELETE FROM payload_migrations WHERE name IN ('20261227_120000_event_teams', '20261229_120000_event_stays')`)
  await sandbox.startOver(point.id)
  assert.deepEqual(await ask('church', `SELECT count(*)::int AS teams FROM event_teams`), [{ teams: 0 }])
  assert.equal((await ask('church', `SELECT 1 FROM payload_migrations WHERE name = '20261227_120000_event_teams'`)).length, 1)

  // One that cannot be brought up to date (here: the tables are there already) is not opened as if it were fine.
  await ask(point.id, `DELETE FROM payload_migrations WHERE name = '20261227_120000_event_teams'`)
  await ask(point.id, `CREATE TABLE event_teams (id int)`).catch(() => {})
  await assert.rejects(sandbox.startOver(point.id), /church server/)
  await sandbox.startOver('camp')
  assert.ok((await ask('church', `SELECT count(*)::int AS teams FROM event_teams`))[0].teams > 0)
})

test('the samples go, and what someone added or changed stays', { timeout: 120_000 }, async () => {
  const ask = async text => { const client = new pg.Client({ connectionString: sandbox.database.url('church') }); await client.connect(); try { return (await client.query(text)).rows } finally { await client.end() } }
  const post = (path, body = {}) => desk.evaluate(([path, body]) => fetch(`/__sandbox/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(answer => answer.json()), [path, body])
  await sandbox.startOver('camp')
  // Someone adds an event with its own form and a family in it, needs one of the serving teams, and changes one sample.
  const admin = await visit('admin', '/events/new')
  await admin.getByLabel('Title').fill('My own camp'); await admin.getByLabel('Who can see it').selectOption('public'); await admin.getByLabel('People sign up on the event page').check()
  await admin.getByRole('button', { name: 'Next: the sign-up form' }).click(); await admin.getByRole('button', { name: /A children’s event/ }).click()
  await admin.getByRole('button', { name: 'Save', exact: true }).click(); await admin.getByText('Saved', { exact: true }).waitFor()
  const mine = Number(/events\/(\d+)\/form/.exec(admin.url())[1]), before = (await ask(`SELECT registration, title FROM events WHERE id = ${mine}`))[0]
  await post('families', { event: mine, count: 1 })
  await ask(`INSERT INTO events_rels (parent_id, path, teams_id) SELECT ${mine}, 'servingTeams.0.teams', id FROM teams WHERE name = 'Welcome'`)
  await ask(`UPDATE events SET description = 'Changed by hand', updated_at = created_at + interval '1 hour' WHERE title = 'Youth winter retreat'`)

  await desk.click('#over'); const asked = []; const answer = dialog => { asked.push(dialog.message()); dialog.accept() }; desk.once('dialog', answer)
  await desk.getByRole('button', { name: 'Remove…' }).click()
  await desk.locator('.toast', { hasText: 'The samples are gone.' }).waitFor({ timeout: 45_000 })
  assert.match(asked[0], /Sunday service[\s\S]*Kids Camp[\s\S]*Events that stay: .*“My own camp”/); assert.doesNotMatch(asked[0].split('Events that stay')[0], /My own camp|retreat/)

  assert.deepEqual((await ask('SELECT title FROM events ORDER BY title')).map(row => row.title), ['My own camp', 'Youth winter retreat'])
  assert.deepEqual((await ask(`SELECT registration, title FROM events WHERE id = ${mine}`))[0], before, 'the form is exactly as it was')
  assert.deepEqual(await ask('SELECT event_id FROM event_registrations'), [{ event_id: mine }], 'their family stays; the sample families are gone, also from the event that stays')
  assert.deepEqual((await ask('SELECT name FROM teams')).map(row => row.name), ['Welcome'], 'a team their event needs')
  assert.deepEqual((await ask(`SELECT (SELECT count(*)::int FROM songs) AS songs, (SELECT count(*)::int FROM home_groups) AS groups, (SELECT count(*)::int FROM gifts) AS gifts, (SELECT count(*)::int FROM serving_assignments) AS serving, (SELECT count(*)::int FROM people WHERE user_id IS NOT NULL) AS tabs, (SELECT count(*)::int FROM people p WHERE user_id IS NULL AND NOT EXISTS (SELECT 1 FROM teams_rels r WHERE r.people_id = p.id)) AS nobodys`))[0], { songs: 0, groups: 0, gifts: 0, serving: 0, tabs: 6, nobodys: 0 })
  // Everyone still gets in, the organizer can add events, and the next family signs up.
  await admin.goto(at('admin', `/events/${mine}/sign-ups`)); await admin.locator('.signup').first().waitFor(); await post('families', { event: mine, count: 1 }); await admin.locator('.signup').nth(1).waitFor()
  const organizer = await visit('event', '/calendar'); await organizer.getByRole('link', { name: 'New event' }).waitFor()
  const work = await visit('admin', '/admin/people', 1); await work.getByLabel('Access for Galina Frost').waitFor()
  await desk.click('#over'); await desk.locator('.points b', { hasText: 'Before removing the samples' }).waitFor(); assert.equal(await desk.locator('#samples').isVisible(), false, 'nothing is left to remove'); await desk.keyboard.press('Escape')
  await Promise.all([admin, organizer, work].map(page => page.close()))
})

test('nothing went wrong on any page', () => assert.deepEqual(problems, []))
