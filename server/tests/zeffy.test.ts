import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'
import { zeffyForm } from '../packages/calendar-core/index.js'
import { openSecret, sealSecret, secretHint } from '../src/lib/secretBox.ts'
import { registrationFromPayment, verifyZeffySignature, ZEFFY_NOTES, type ZeffyPayment } from '../src/lib/zeffy.ts'
import { paidOutsideZeffy, suggestedCashRateIds } from '../src/lib/zeffyRates.ts'

const sign = (body: string, secret: string, t: number) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`

test('Zeffy links: page links, embed links and whole embed codes become one safe form; nothing else does', () => {
  assert.deepEqual(zeffyForm('https://www.zeffy.com/en-US/ticketing/church-retreat-2027'), { type: 'ticketing', slug: 'church-retreat-2027',
    url: 'https://www.zeffy.com/en-US/ticketing/church-retreat-2027', embedUrl: 'https://www.zeffy.com/en-US/embed/ticketing/church-retreat-2027' })
  assert.equal(zeffyForm('zeffy.com/ticketing/retreat')?.embedUrl, 'https://www.zeffy.com/embed/ticketing/retreat')
  assert.equal(zeffyForm('https://www.zeffy.com/embed/donation-form/give-12?x=1#top')?.url, 'https://www.zeffy.com/donation-form/give-12')
  const code = '<div><div data-zeffy-embed data-form-url="fr-ca/embed/donation-form/donner-431"></div><iframe data-zeffy-embed-src="https://www.zeffy.com/embed/donation-form/donner-431"></iframe></div>'
  assert.equal(zeffyForm(code)?.embedUrl, 'https://www.zeffy.com/fr-ca/embed/donation-form/donner-431')
  assert.deepEqual(zeffyForm('https://zeffy.com/en-CA/event/annual-gala-2025'), { type: 'event', slug: 'annual-gala-2025',
    url: 'https://www.zeffy.com/en-CA/event/annual-gala-2025', embedUrl: null }, 'other kinds open on zeffy.com')
  for (const bad of ['', 'https://evil.example/ticketing/x', 'https://www.zeffy.com.evil.example/ticketing/x', 'http://www.zeffy.com/ticketing/x',
    'https://user@www.zeffy.com/ticketing/x', 'https://www.zeffy.com:8443/ticketing/x', 'https://www.zeffy.com/ticketing/x/more', 'javascript:alert(1)',
    '<iframe src="https://evil.example/embed/ticketing/x"></iframe>', 'https://www.zeffy.com/ticketing/<b>', null, 42]) {
    assert.equal(zeffyForm(bad), null, String(bad))
  }
})

test('Zeffy notifications count only with a fresh signature over the exact bytes', () => {
  const secret = 'whsec_disposable_test_secret'
  const body = '{"id":"evt_1","type":"payment.completed","data":{"id":"p1"}}'
  const now = 1_800_000_000
  assert.equal(verifyZeffySignature(body, sign(body, secret, now), secret, now), true)
  assert.equal(verifyZeffySignature(body, `${sign(body, 'whsec_old', now)},${sign(body, secret, now).split(',')[1]}`, secret, now), true, 'any listed v1 may match')
  assert.equal(verifyZeffySignature(body.replace('p1', 'p2'), sign(body, secret, now), secret, now), false, 'changed body')
  assert.equal(verifyZeffySignature(JSON.stringify(JSON.parse(body), null, 1), sign(body, secret, now), secret, now), false, 're-serialized body')
  assert.equal(verifyZeffySignature(body, sign(body, 'whsec_someone_else', now), secret, now), false, 'wrong secret')
  assert.equal(verifyZeffySignature(body, sign(body, secret, now - 301), secret, now), false, 'older than five minutes')
  assert.equal(verifyZeffySignature(body, sign(body, secret, now + 301), secret, now), false, 'from the future')
  for (const header of [null, '', 't=abc,v1=00', `t=${now}`, `v1=${'0'.repeat(64)}`, `t=${now},v1=zz`]) assert.equal(verifyZeffySignature(body, header, secret, now), false, String(header))
})

test('integration secrets are sealed per purpose and cannot be read back with another purpose or after tampering', () => {
  const previous = process.env.PAYLOAD_SECRET
  process.env.PAYLOAD_SECRET = 'disposable-ci-payload-secret-at-least-thirty-two-characters'
  try {
    const sealed = sealSecret('zeffy_live_key_1234567890', 'zeffy-api-key')
    assert.doesNotMatch(sealed, /zeffy_live_key/)
    assert.notEqual(sealed, sealSecret('zeffy_live_key_1234567890', 'zeffy-api-key'), 'fresh nonce each time')
    assert.equal(openSecret(sealed, 'zeffy-api-key'), 'zeffy_live_key_1234567890')
    assert.equal(openSecret(sealed, 'zeffy-webhook-secret'), null)
    const parts = sealed.split('.')
    // Flip a real byte: the last base64 character can carry only padding bits that decoders ignore.
    const body = Buffer.from(parts[3], 'base64url'); body[0] ^= 1; parts[3] = body.toString('base64url')
    assert.equal(openSecret(parts.join('.'), 'zeffy-api-key'), null)
    process.env.PAYLOAD_SECRET = 'a-different-payload-secret-that-is-long-enough'
    assert.equal(openSecret(sealed, 'zeffy-api-key'), null, 'a changed PAYLOAD_SECRET asks for the key again')
    assert.equal(secretHint('zeffy_live_key_1234567890'), '…7890')
    assert.equal(secretHint('short'), null)
  } finally { process.env.PAYLOAD_SECRET = previous }
})

const order = (patch: Partial<ZeffyPayment> = {}): ZeffyPayment => ({
  id: 'pay-1', amount: 7500, currency: 'usd', status: 'succeeded', type: 'online', refund_status: 'none', refunds: [],
  payment_method: { type: 'card', brand: 'visa', last4: '4242' }, campaign_id: 'camp-1',
  buyer: { email: ' Anna@Example.invalid ', first_name: 'Anna', last_name: 'Smirnova' },
  buyer_questions: [{ question: 'Phone', type: 'phone', answer: '(206) 555-0100' }, { question: 'Allergies?', type: 'text', answer: 'Peanuts' }],
  items: [
    { type: 'ticket', amount: 3000, rate_id: 'adult', rate_title: 'Adult', questions: [{ question: 'Full name', type: 'name', answer: 'Anna Smirnova' }, { question: 'T-shirt', type: 'single_select', answer: 'M' }] },
    { type: 'ticket', amount: 3000, rate_id: 'adult', rate_title: 'Adult', questions: [{ question: 'Full name', type: 'name', answer: 'Ivan Smirnov' }] },
    { type: 'ticket', amount: 1500, rate_id: 'child', rate_title: 'Child', questions: [{ question: 'Full name', type: 'name', answer: 'Masha' }] },
    { type: 'ticket', amount: 0, rate_id: 'parking', rate_title: 'Parking pass', questions: [] },
    { type: 'additional_donation', amount: 500, rate_id: null },
  ],
  ...patch,
})

test('a Zeffy card order becomes one paid sign-up with its tickets, names and answers', () => {
  const row = registrationFromPayment(order(), { addOnRateIds: ['parking'] })!
  assert.equal(row.name, 'Anna Smirnova')
  assert.equal(row.email, 'anna@example.invalid')
  assert.equal(row.phone, '(206) 555-0100')
  assert.equal(row.partySize, 3, 'add-ons and donations are not people')
  assert.equal(row.amountDueCents, 7500)
  assert.equal(row.paid, true)
  assert.equal(row.cancelled, false)
  assert.equal(row.note, ZEFFY_NOTES.card)
  const answers = Object.fromEntries(row.answers.map(answer => [answer.id, answer.value]))
  assert.equal(answers['zeffy-tickets'], '2 × Adult, 1 × Child, 1 × Parking pass')
  assert.equal(answers['zeffy-attendees'], 'Anna Smirnova (Adult): T-shirt: M; Ivan Smirnov (Adult); Masha (Child)')
  assert.equal(answers['zeffy-question-allergies'], 'Peanuts')
  assert.equal(answers['zeffy-payment'], '$75.00 · card (visa •••• 4242)')
})

test('cash, pending, free, refunded and failed Zeffy orders get the right paid state and note', () => {
  const cash = registrationFromPayment(order({ amount: 0, payment_method: null, items: [{ type: 'ticket', amount: 0, rate_id: 'cash', rate_title: 'Pay cash at church' }] }), { cashRateIds: ['cash'] })!
  assert.deepEqual([cash.paid, cash.note, cash.amountDueCents, cash.partySize], [false, ZEFFY_NOTES.cash, null, 1])
  const mixed = registrationFromPayment(order(), { cashRateIds: ['child'] })!
  assert.deepEqual([mixed.paid, mixed.note], [false, ZEFFY_NOTES.cash], 'any cash ticket waits for a manager')
  const pending = registrationFromPayment(order({ status: 'pending' }))!
  assert.deepEqual([pending.paid, pending.note], [false, ZEFFY_NOTES.pending])
  const free = registrationFromPayment(order({ amount: 0, items: [{ type: 'ticket', amount: 0, rate_id: 'kids', rate_title: 'Kids (free)' }] }))!
  assert.deepEqual([free.paid, free.note, free.amountDueCents], [false, ZEFFY_NOTES.free, null])
  const refunded = registrationFromPayment(order({ refund_status: 'full', refunds: [{ amount: 7500, status: 'succeeded' }] }))!
  assert.deepEqual([refunded.paid, refunded.cancelled, refunded.note], [false, true, ZEFFY_NOTES.refunded])
  assert.match(String(refunded.answers.find(answer => answer.id === 'zeffy-payment')?.value), /refunded \$75\.00/)
  const partly = registrationFromPayment(order({ refund_status: 'partial', refunds: [{ amount: 1500, status: 'succeeded' }] }))!
  assert.deepEqual([partly.paid, partly.cancelled], [true, false])
  const failed = registrationFromPayment(order({ status: 'failed' }))!
  assert.deepEqual([failed.paid, failed.cancelled, failed.note], [false, true, ZEFFY_NOTES.failed])
  assert.equal(registrationFromPayment(order({ buyer: { email: 'not-an-email' } })), null, 'no usable email, no sign-up')
  const company = registrationFromPayment(order({ buyer: { email: 'office@example.invalid', is_corporate: true, company_name: 'Grace Bakery' } }))!
  assert.equal(company.name, 'Grace Bakery')
})

test('free ticket types named for cash, check or Zelle count as paid another way; other free tickets do not', () => {
  const free = (title: string, extra = {}) => ({ id: title, title, amount: 0, ...extra })
  for (const title of ['Cash/ Check/ Zelle Payment', 'Pay cash at church', 'Check or Zelle', 'Cheque', 'Venmo', 'Pay at the door',
    'Pay later', 'Pay in person', 'E-transfer', 'Наличные', 'Оплата наличными или чеком', 'Оплата на месте', 'Готівкою']) {
    assert.equal(paidOutsideZeffy(free(title)), true, title)
  }
  for (const title of ['Kids under 5', 'Free child ticket', 'Early check-in', 'Check in Friday', 'Checkout gift', 'Volunteer', 'Человек', 'Дети']) {
    assert.equal(paidOutsideZeffy(free(title)), false, title)
  }
  assert.equal(paidOutsideZeffy({ id: 'a', title: 'Cash', amount: 2000 }), false, 'paid on Zeffy')
  assert.equal(paidOutsideZeffy(free('Cash', { is_add_on: true })), false, 'add-ons are not tickets')
  assert.deepEqual(suggestedCashRateIds([{ id: 'online', title: 'Online Payment', amount: 20000 }, { id: 'cash', title: 'Cash/ Check/ Zelle Payment', amount: 0 },
    { id: 'kids', title: 'Kids under 5', amount: 0 }]), ['cash'])
  assert.deepEqual(suggestedCashRateIds(null), [])
})
