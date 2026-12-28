// The sandbox's own parts, without starting anything.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { describe } from '../lib/activity.mjs'
import { inventFamily } from '../lib/families.mjs'
import { readMessage, startMailServer } from '../lib/mail.mjs'
import { fromHouse, HOUSE, isHere, PEOPLE, readHost, toHouse } from '../lib/places.mjs'
import { cardProblem, feeOf, money, TEST_CARDS } from '../lib/stripe.mjs'

test('each address belongs to one person, and only this computer has names', () => {
  assert.equal(readHost('admin.sandbox.localhost:4400').person.key, 'admin')
  assert.equal(readHost('gst07.sandbox.localhost:4400').person.label, 'Guest 7')
  assert.equal(readHost('sandbox.localhost:4400').kind, 'desk')
  assert.equal(readHost('192.168.0.50:4400').kind, 'network')
  assert.ok(isHere('127.0.0.1')); assert.ok(isHere('::ffff:127.0.0.1')); assert.ok(!isHere('192.168.0.50'))
  for (const host of ['example.com', 'nobody.sandbox.localhost', '', undefined]) assert.ok(!['person', 'desk'].includes(readHost(host)?.kind), String(host))
})
test('names are the same length, so the server’s answers keep their shape', () => {
  for (const key of Object.keys(PEOPLE)) assert.equal(`${key}.sandbox.localhost`.length, HOUSE.length, key)
})
test('addresses are changed on the way out and back on the way in', () => {
  assert.equal(fromHouse(`http://${HOUSE}:4401/x http%3A%2F%2F${HOUSE}%3A4401`, 'admin.sandbox.localhost'), 'http://admin.sandbox.localhost:4401/x http%3A%2F%2Fadmin.sandbox.localhost%3A4401')
  assert.equal(fromHouse(`https://${HOUSE}:4400/callback`, '192.168.0.50'), 'http://192.168.0.50:4400/callback')
  assert.equal(toHouse('http://admin.sandbox.localhost:4400', 'admin.sandbox.localhost'), `http://${HOUSE}:4400`)
})
test('what happened is said in plain words', async () => {
  const look = { event: async () => '“Camp”', registration: async () => 'Olga', person: async () => 'Sam', team: async () => 'Boys', child: async () => 'Misha' }
  const say = (method, path, sent = {}, got = {}) => describe({ method, path, sent, got }, look)
  assert.equal(await say('POST', '/api/community/calendar/events/5/registration', {}, { partySize: 2, status: 'confirmed' }), 'signed up 2 people for “Camp”')
  assert.equal(await say('POST', '/api/community/calendar/events/5/registration', {}, { partySize: 1, status: 'waitlisted' }), 'signed up 1 person for “Camp” (waitlist)')
  assert.equal(await say('POST', '/api/community/events/5/check-in', { action: 'out', pickedUpBy: 'Grandma' }), 'noted that Misha was picked up by Grandma')
  assert.equal(await say('POST', '/api/songs', {}, { doc: { title: 'Amazing Grace' } }), 'added the song “Amazing Grace”')
  assert.equal(await say('POST', '/api/community/me'), null, 'reading is not something that happened')
})
test('made-up families answer whatever a form asks', () => {
  const questions = [{ id: 'kid', label: 'Child’s full name', type: 'text', perPerson: true, required: true }, { id: 'age', label: 'Age', type: 'number', perPerson: true, required: true },
    { id: 'size', label: 'Shirt', type: 'choice', options: ['S', 'M'], perPerson: true, required: true }, { id: 'ok', label: 'I agree', type: 'checkbox', required: true }, { id: 'why', label: 'Something new', type: 'text', required: true }]
  for (let round = 0; round < 40; round++) {
    const family = inventFamily({ questions, maxPartySize: 6 })
    assert.match(family.email, /^[a-z.]+\d+@families\.test$/)
    assert.equal(family.people.length, family.partySize)
    assert.ok(family.answers.why && family.answers.ok === true)
    for (const person of family.people) { assert.ok(person.kid.includes(' ')); assert.ok(person.age >= 6); assert.ok(['S', 'M'].includes(person.size)) }
  }
})
test('money and card fees', () => { assert.equal(money(34500, 'usd'), '$345.00'); assert.equal(feeOf({ method: 'card', amount: 27000 }), 813) })

test('mail is read whatever its encoding, and kept', async () => {
  const raw = ['From: Church <church@practice.test>', 'Subject: =?UTF-8?B?0JvQsNCz0LXRgNGM?=', 'Content-Type: multipart/alternative; boundary="b"', '', '--b', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', 'Hi =E2=80=94 all=', ' good', '--b', 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '', Buffer.from('<p>Привет</p>').toString('base64'), '--b--'].join('\r\n')
  const message = readMessage(Buffer.from(raw).toString('latin1'))
  assert.equal(message.subject, 'Лагерь'); assert.match(message.text, /Hi — all good/); assert.equal(message.html.trim(), '<p>Привет</p>')

  let kept = null
  const server = await startMailServer({ port: 0, onMessage: async item => { kept = item } })
  await new Promise((resolve, reject) => {
    const socket = net.connect(server.address().port, '127.0.0.1'), lines = ['EHLO me', 'MAIL FROM:<church@practice.test>', 'RCPT TO:<Olga@families.test>', 'DATA', `${raw}\r\n.`, 'QUIT']
    socket.setEncoding('utf8'); socket.on('error', reject); socket.on('end', resolve)
    socket.on('data', text => { if (/^\d{3} /m.test(text) && lines.length) socket.write(`${lines.shift()}\r\n`) })
  })
  server.close()
  assert.deepEqual(kept.to, ['olga@families.test'])
})

test('the church server reaches nothing outside this computer', async () => {
  const stripe = http.createServer((req, res) => res.end(`stand-in ${req.url}`))
  await new Promise(resolve => stripe.listen(0, '127.0.0.1', resolve))
  const code = `import net from 'node:net'
    const get = url => fetch(url).then(answer => answer.text(), error => error.cause?.message || error.message)
    const direct = new Promise(resolve => net.connect(443, '1.1.1.1').on('connect', () => resolve('connected')).on('error', error => resolve(error.message)))
    console.log(JSON.stringify([await get('https://api.stripe.com/v1/x'), await get('https://example.com/'), await direct]))`
  const { stdout } = await promisify(execFile)(process.execPath, ['--import', pathToFileURL(join(import.meta.dirname, '..', 'lib', 'outbound.mjs')).href, '--input-type=module', '-e', code],
    { env: { PATH: process.env.PATH, SANDBOX_STRIPE: `http://127.0.0.1:${stripe.address().port}` }, timeout: 15_000 })
  stripe.close()
  const [toStripe, toWeb, direct] = JSON.parse(stdout)
  assert.equal(toStripe, 'stand-in /v1/x')
  assert.equal(toWeb, 'The sandbox does not contact example.com.')
  assert.equal(direct, 'The sandbox does not contact 1.1.1.1.')
})

test('the card page takes only test cards, with a date and a code', async () => {
  const now = new Date(2026, 11, 28), good = { number: '4242 4242 4242 4242', expires: '12 / 34', cvc: '123' }
  assert.equal(cardProblem(good, now), null)
  assert.equal(cardProblem({ ...good, expires: '12 / 26' }, now), null, 'good through the end of its month')
  assert.match(cardProblem({ ...good, expires: '11 / 26' }, now), /in the past/)
  assert.match(cardProblem({ ...good, expires: '13 / 30' }, now), /incomplete/)
  assert.match(cardProblem({ ...good, expires: '1' }, now), /incomplete/)
  assert.match(cardProblem({ ...good, cvc: '12' }, now), /security code is incomplete/)
  assert.match(cardProblem({ number: '3782 822463 10005', expires: '12 / 34', cvc: '123' }, now), /security code is incomplete/)
  assert.equal(cardProblem({ number: '3782 822463 10005', expires: '12 / 34', cvc: '1234' }, now), null)
  assert.match(cardProblem({ ...good, number: '4242 4242 4242 4241' }, now), /number is invalid/)
  assert.match(cardProblem({ ...good, number: '4000 0000 0000 0002' }, now), /declined/)
  // Passes the check digit as a real card would, and is still not taken.
  assert.match(cardProblem({ ...good, number: '4111 1111 1111 1111' }, now), /only test cards/)
  for (const number of TEST_CARDS) assert.doesNotMatch(cardProblem({ ...good, number, cvc: /^3[47]/.test(number) ? '1234' : '123' }, now) ?? '', /invalid|only test|incomplete/, number)
  // The page keeps any other number to itself, so its list must be this one.
  const page = await readFile(new URL('../pages/checkout.html', import.meta.url), 'utf8')
  assert.deepEqual(/TEST_CARDS = '([\d ]+)'/.exec(page)[1].split(' '), TEST_CARDS)
})
