import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  asksForPayment, withEarlierChoices, keepRemovedAnswers, normalizeRegistrationSettings, normalizeSubmission, paymentDetails, publicForm, registrationAvailability, registrationsCsv,
  RegistrationError, settingsInLanguage, validateRegistrationField, type RegistrationSettings,
} from '../src/lib/eventRegistration'
import { localizedForm } from '../packages/calendar-ui/registrationLogic.js'
import { registrationEmailContent } from '../src/lib/eventRegistrationEmail'
import { editLiveField, followLiveField, startLiveField } from '../src/lib/liveField'
import { migrations } from '../src/migrations'

const base = {
  enabled: true, capacity: 10, waitlist: true, maxPartySize: 4, phone: 'optional', priceCents: 2500, currency: 'USD',
  paymentMethods: [
    { kind: 'zelle', handle: 'treasurer@example.church' }, { kind: 'cashapp', handle: '$GraceChurch' },
    { kind: 'venmo', handle: '@Grace-Church' }, { kind: 'paypal', handle: 'gracechurch' },
    { kind: 'other', handle: 'Cash or check at the welcome desk', label: 'In person' },
  ],
  questions: [
    { id: 'size', label: 'T-shirt size', type: 'choice', required: true, options: ['S', 'M', 'L'] },
    { id: 'meals', label: 'Meals', type: 'choices', options: ['Friday dinner', 'Saturday lunch'] },
    { id: 'allergies', label: 'Allergies', type: 'paragraph' },
    { id: 'photo', label: 'Photo consent', type: 'checkbox', required: true },
    { id: 'age', label: 'Age', type: 'number' },
  ],
}
const settings = normalizeRegistrationSettings(base) as RegistrationSettings

test('organizer settings normalize and reject unsafe or inconsistent values', () => {
  assert.equal(normalizeRegistrationSettings(null), null)
  assert.equal(settings.questions[0].options.length, 3)
  assert.equal(settings.paymentMethods[1].handle, '$GraceChurch')
  assert.equal(normalizeRegistrationSettings({ ...base, priceCents: 0 })?.priceCents, null)
  assert.throws(() => normalizeRegistrationSettings({ ...base, capacity: 0 }), RegistrationError)
  assert.throws(() => normalizeRegistrationSettings({ ...base, paymentMethods: [{ kind: 'cashapp', handle: 'not a tag!' }] }), /cashtag/)
  assert.throws(() => normalizeRegistrationSettings({ ...base, paymentMethods: [{ kind: 'zelle', handle: 'nope' }] }), /Zelle/)
  assert.throws(() => normalizeRegistrationSettings({ ...base, questions: [{ id: 'a', label: 'Pick', type: 'choice', options: [] }] }), /answer choice/)
  assert.throws(() => normalizeRegistrationSettings({ ...base, questions: [base.questions[0], base.questions[0]] }), /repeats/)
  assert.throws(() => normalizeRegistrationSettings({ ...base, opensAt: '2026-12-02T00:00:00Z', closesAt: '2026-12-01T00:00:00Z' }), /open before/)
  assert.match(String(validateRegistrationField(base, 'weekly')), /do not repeat/)
  assert.equal(validateRegistrationField(base, 'none'), true)
  assert.equal(validateRegistrationField({ ...base, enabled: false }, 'weekly'), true)
})

test('submissions are checked against the form, keep labels, and ignore unknown answers', () => {
  const result = normalizeSubmission(settings, {
    name: '  Anna Petrova ', email: 'Anna@Example.com', partySize: 2, language: 'ru',
    answers: { size: 'M', meals: ['Saturday lunch', 'Friday dinner', 'Saturday lunch'], photo: true, age: '34', injected: 'x' },
  })
  assert.equal(result.name, 'Anna Petrova')
  assert.equal(result.email, 'anna@example.com')
  assert.equal(result.language, 'ru')
  assert.deepEqual(result.answers.map(answer => [answer.id, answer.value]),
    [['size', 'M'], ['meals', ['Friday dinner', 'Saturday lunch']], ['photo', true], ['age', 34]])
  assert.equal(result.answers[0].label, 'T-shirt size')
  const field = (body: object) => { try { normalizeSubmission(settings, body); return 'ok' } catch (error) { return (error as RegistrationError).field } }
  const good = { name: 'A', email: 'a@b.co', answers: { size: 'S', photo: true } }
  assert.equal(field(good), 'ok')
  assert.equal(field({ ...good, email: 'not-an-email' }), 'email')
  assert.equal(field({ ...good, answers: { photo: true } }), 'size')
  assert.equal(field({ ...good, answers: { size: 'XL', photo: true } }), 'size')
  assert.equal(field({ ...good, answers: { size: 'S' } }), 'photo')
  assert.throws(() => normalizeSubmission(settings, { ...good, partySize: 5 }), /Number of people/)
  assert.throws(() => normalizeSubmission({ ...settings, phone: 'required' }, good), /Phone/)
})

test('availability follows opening, closing, capacity, waitlist and cancellation', () => {
  const event = { startsAt: '2026-12-05T18:00:00Z', cancelled: false }
  const now = Date.parse('2026-12-01T00:00:00Z')
  assert.equal(registrationAvailability(settings, event, 0, now).state, 'open')
  assert.equal(registrationAvailability(settings, event, 0, now).spotsLeft, 10)
  assert.equal(registrationAvailability(settings, event, 9, now, 2).state, 'waitlist')
  assert.equal(registrationAvailability({ ...settings, waitlist: false }, event, 10, now).state, 'full')
  assert.equal(registrationAvailability(settings, event, 0, Date.parse('2026-12-05T18:00:00Z')).state, 'closed')
  assert.equal(registrationAvailability({ ...settings, opensAt: '2026-12-02T00:00:00.000Z' }, event, 0, now).state, 'not-open-yet')
  assert.equal(registrationAvailability({ ...settings, capacity: null }, event, 500, now).spotsLeft, null)
  assert.equal(registrationAvailability(settings, { ...event, cancelled: true }, 0, now).state, 'cancelled')
})

test('payment details give direct links with the amount where the service supports it', () => {
  const payment = paymentDetails(settings, 2, 'R-7')!
  assert.equal(payment.amount, '$50.00')
  const byKind = Object.fromEntries(payment.options.map(option => [option.kind, option]))
  assert.equal(byKind.cashapp.url, 'https://cash.app/$GraceChurch/50.00')
  assert.equal(byKind.paypal.url, 'https://paypal.me/gracechurch/50.00')
  assert.equal(byKind.venmo.url, 'https://venmo.com/u/Grace-Church')
  assert.equal(byKind.zelle.url, null)
  assert.equal(byKind.other.url, null)
  assert.equal(byKind.other.label, 'In person')
  assert.equal(paymentDetails({ ...settings, priceCents: null }, 2, 'R-7'), null)
  assert.equal(publicForm(settings).price?.amount, '$25.00')
  assert.equal('paymentMethods' in publicForm(settings), false)
})

test('CSV export keeps removed questions, opens in Excel, and blocks spreadsheet formulas', () => {
  const csv = registrationsCsv(settings, [{
    id: 3, status: 'confirmed', name: '=HYPERLINK("http://evil")', email: 'a@b.co', partySize: 2, amountDueCents: 5000, paid: true,
    createdAt: '2026-11-17T00:00:00.000Z',
    answers: [{ id: 'size', label: 'T-shirt size', type: 'choice', value: 'M' }, { id: 'old', label: 'Old question', type: 'text', value: '+1' }],
  }])
  assert.ok(csv.startsWith('﻿'))
  const [header, row] = csv.slice(1).trim().split('\r\n')
  assert.match(header, /"T-shirt size".*"Old question"/)
  assert.match(row, /^"R-3","confirmed","'=HYPERLINK\(""http:\/\/evil""\)"/)
  assert.match(row, /"\$50\.00","Yes"/)
  assert.match(row, /"'\+1"$/)
})

test('emails escape church-entered text and only ask confirmed people to pay', () => {
  const common = { language: 'en', churchName: 'Grace <Church>', eventTitle: 'Retreat & <b>Fun</b>', when: 'Sat', name: 'Ann',
    partySize: 2, reference: 'R-9', payment: paymentDetails(settings, 2, 'R-9'), manageUrl: 'https://example.church/registrations/manage#abc' }
  const confirmed = registrationEmailContent({ ...common, kind: 'confirmed' })
  assert.match(confirmed.subject, /Retreat & <b>Fun<\/b>/)
  assert.ok(!confirmed.html.includes('<b>Fun</b>'))
  assert.match(confirmed.html, /Retreat &amp; &lt;b&gt;Fun/)
  assert.match(confirmed.text, /Amount due: \$50\.00/)
  assert.match(confirmed.text, /R-9 in the payment note/)
  const waitlisted = registrationEmailContent({ ...common, kind: 'waitlisted' })
  assert.doesNotMatch(waitlisted.text, /Amount due/)
  const russian = registrationEmailContent({ ...common, kind: 'promoted', language: 'ru' })
  assert.match(russian.subject, /Освободилось место/)
})

test('the migration is registered and the collection is not writable through its API', () => {
  assert.ok(migrations.some(migration => migration.name === '20261117_180000_event_registrations'))
  const migration = readFileSync(new URL('../src/migrations/20261117_180000_event_registrations.ts', import.meta.url), 'utf8')
  assert.match(migration, /ADD COLUMN IF NOT EXISTS "registration" jsonb/)
  assert.match(migration, /"payload_locked_documents_rels" ADD COLUMN "event_registrations_id"/)
  const collection = readFileSync(new URL('../src/collections/EventRegistrations.ts', import.meta.url), 'utf8')
  assert.match(collection, /create: \(\) => false/)
  // "All sign-ups", or the event's own organizers (tests/event-organizers-postgres.test.ts).
  assert.match(collection, /read: canSeeSignups/)
})

test('family pricing: each next person pays a set percent, the last step covers everyone after', async () => {
  const { personPrices, registrationAmountCents } = await import('../src/lib/eventRegistration')
  const { partyTotalCents } = await import('../packages/calendar-ui/registrationPricing.js')
  const camp = normalizeRegistrationSettings({ ...base, priceCents: 10000, groupPricing: [80, 50, 0] })!
  assert.deepEqual(camp.groupPricing, [80, 50, 0])
  assert.deepEqual(personPrices(camp, 5), [10000, 8000, 5000, 0, 0])
  assert.deepEqual([1, 2, 3, 4, 6].map(people => registrationAmountCents(camp, people)), [10000, 18000, 23000, 23000, 23000])
  // Without family pricing everyone pays the same, and an odd percent rounds to the cent.
  const plain = normalizeRegistrationSettings(base)!
  assert.deepEqual(plain.groupPricing, [])
  assert.equal(registrationAmountCents(plain, 3), 7500)
  assert.deepEqual(personPrices({ priceCents: 999, groupPricing: [33] }, 3), [999, 330, 330])

  // What people see: the steps before signing up, and the total with each person's price after.
  const price = publicForm(camp).price!
  assert.deepEqual(price.people.map(step => step.amount), ['$100.00', '$80.00', '$50.00', '$0.00'])
  assert.deepEqual([1, 3, 5].map(people => partyTotalCents(price, people)), [10000, 23000, 23000], 'the form’s total matches the server’s')
  assert.equal(partyTotalCents(publicForm(plain).price, 3), 7500)
  const details = paymentDetails(camp, 3, 'R-7')!
  assert.deepEqual([details.amountCents, details.amount, details.breakdown], [23000, '$230.00', '$100.00 + $80.00 + $50.00'])
  assert.equal(paymentDetails(plain, 3, 'R-7')!.breakdown, '', 'no breakdown when everyone pays the same')
  const email = registrationEmailContent({ kind: 'confirmed', language: 'en', churchName: 'Church', eventTitle: 'Kids camp', when: 'July 1',
    location: null, name: 'Anna', partySize: 3, reference: 'R-7', payment: details, confirmationMessage: '', manageUrl: 'https://church.example/registrations/manage#t' })
  assert.match(email.text, /Amount due: \$230\.00 \(\$100\.00 \+ \$80\.00 \+ \$50\.00\)/)

  // Organizers can only save whole percents from 0 to 100, at most ten steps.
  assert.throws(() => normalizeRegistrationSettings({ ...base, groupPricing: [120] }), /whole percent from 0 to 100/)
  assert.throws(() => normalizeRegistrationSettings({ ...base, groupPricing: [50.5] }), /person 2 must pay a whole percent/)
  assert.throws(() => normalizeRegistrationSettings({ ...base, groupPricing: Array(11).fill(50) }), /at most 10/)
  assert.deepEqual(normalizeRegistrationSettings({ ...base, groupPricing: ['80', 50] })!.groupPricing, [80, 50])
})

test('family pricing reads naturally in both languages', async () => {
  const { publicText } = await import('../packages/calendar-ui/registrationText.js')
  const steps = [{ amount: '$100.00' }, { amount: '$80.00' }, { amount: '$50.00' }, { amount: '$0.00', free: true }]
  assert.equal(publicText('en').priceSteps(steps), 'Price: $100.00 for the first person, $80.00 for the 2nd, $50.00 for the 3rd, free from the 4th on.')
  assert.equal(publicText('ru').priceSteps(steps), 'Цена: $100.00 за первого человека, $80.00 за 2-го, $50.00 за 3-го, с 4-го — бесплатно.')
  assert.equal(publicText('en').priceSteps([{ amount: '$20.00' }, { amount: '$10.00' }]), 'Price: $20.00 for the first person, $10.00 for the 2nd and each one after.')
  assert.equal(publicText('en').total('$230.00', 3), 'Total for 3 people: $230.00')
})

test('questions for each person: one set of answers per person, checked per person; organizers may leave things out', async () => {
  const { personSummary } = await import('../src/lib/eventRegistration')
  const camp = normalizeRegistrationSettings({ ...base, questions: [
    { id: 'allergies', label: 'Allergies', type: 'text', required: false, options: [], help: '' },
    { id: 'child', label: 'Name', type: 'text', required: true, options: [], help: '', perPerson: true },
    { id: 'age', label: 'Age', type: 'number', required: true, options: [], help: '', perPerson: true },
    { id: 'photo', label: 'Photos are OK', type: 'checkbox', required: false, options: [], help: '', perPerson: true },
  ] })!
  assert.deepEqual(camp.questions.map(question => question.perPerson), [false, true, true, true])
  const two = normalizeSubmission(camp, { name: 'Olga', email: 'Olga@Example.invalid', partySize: 2, answers: { allergies: 'Peanuts', child: 'ignored' },
    people: [{ child: 'Mark', age: '9', photo: true }, { child: 'Lena', age: 7 }, { child: 'Not counted', age: 1 }] })
  assert.deepEqual(two.answers.map(answer => answer.id), ['allergies'], 'per-person questions are not asked once')
  assert.deepEqual(two.people.map(personSummary), ['Mark · 9 · Photos are OK', 'Lena · 7'])
  assert.throws(() => normalizeSubmission(camp, { name: 'Olga', email: 'o@example.invalid', partySize: 2, people: [{ child: 'Mark', age: 9 }] }),
    (error: unknown) => error instanceof RegistrationError && error.field === 'people.1.child' && error.message === 'Person 2: Please answer “Name”.')
  assert.throws(() => normalizeSubmission(camp, { name: 'Olga', email: 'o@example.invalid', partySize: 1, people: [{ child: 'Mark', age: 'nine' }] }),
    (error: unknown) => error instanceof RegistrationError && error.field === 'people.0.age' && /Person 1: “Age” must be a number/.test(error.message))
  // Without per-person questions nothing is kept per person.
  assert.deepEqual(normalizeSubmission(normalizeRegistrationSettings(base)!, { name: 'A', email: 'a@example.invalid', partySize: 2, answers: { size: 'S', photo: true } }).people, [])

  // Organizers adding someone by hand: email and answers may be missing; a given email must still be valid.
  const byHand = normalizeSubmission(camp, { name: 'Walk-in', partySize: 2, people: [{ child: 'Ivan' }] }, { organizer: true })
  assert.deepEqual([byHand.email, byHand.people.map(personSummary)], ['', ['Ivan', '']])
  assert.throws(() => normalizeSubmission(camp, { name: 'Walk-in', email: 'nope' }, { organizer: true }), /valid email/)
  assert.throws(() => normalizeSubmission(camp, { email: 'a@example.invalid' }, { organizer: true }), /Name is required/)
})

test('the roster spreadsheet has one row per person; the sign-ups sheet lists each person’s answers in one column', () => {
  const camp = normalizeRegistrationSettings({ ...base, questions: [
    { id: 'child', label: 'Name', type: 'text', required: true, options: [], help: '', perPerson: true },
    { id: 'age', label: 'Age', type: 'number', required: true, options: [], help: '', perPerson: true },
    { id: 'size', label: 'T-shirt size', type: 'choice', required: false, options: ['S', 'M'], help: '' },
  ] })!
  const rows = [{ id: 3, status: 'confirmed' as const, name: 'Olga', email: 'olga@example.invalid', phone: null, partySize: 2, amountDueCents: 5000, paid: true,
    answers: [{ id: 'size', label: 'T-shirt size', type: 'choice' as const, value: 'M' }],
    people: [{ answers: [{ id: 'child', label: 'Name', type: 'text' as const, value: 'Mark' }, { id: 'age', label: 'Age', type: 'number' as const, value: 9 }] },
      { answers: [{ id: 'child', label: 'Name', type: 'text' as const, value: 'Lena' }, { id: 'age', label: 'Age', type: 'number' as const, value: 7 }] }],
    createdAt: '2026-12-09T10:00:00.000Z' }]
  const roster = registrationsCsv(camp, rows, 'USD', 'people').trim().split('\r\n')
  assert.deepEqual(roster.map(line => line.replace(/^﻿/, '')), [
    '"Reference","Person","Name","Age","Status","Paid","Signed up by","Email","Phone","T-shirt size"',
    '"R-3","1","Mark","9","confirmed","Yes","Olga","olga@example.invalid","","M"',
    '"R-3","2","Lena","7","confirmed","Yes","Olga","olga@example.invalid","","M"',
  ])
  const sheet = registrationsCsv(camp, rows).trim().split('\r\n')
  assert.match(sheet[0], /"Name \(each person\)","Age \(each person\)","T-shirt size"$/)
  assert.match(sheet[1], /"Mark; Lena","9; 7","M"$/)
})

test('follow-up questions: asked only after the chosen answer, and only pointing at an earlier choice or checkbox', async () => {
  const { questionShown, DEFAULT_PARTY_SIZE, emptyRegistrationSettings } = await import('../src/lib/eventRegistration')
  const form = normalizeRegistrationSettings({ ...base, questions: [
    { id: 'lodging', label: 'Need lodging?', type: 'choice', required: true, options: ['Yes', 'No'] },
    { id: 'roommate', label: 'Who would you like to share a room with?', type: 'text', required: true, showIf: { question: 'lodging', answer: 'Yes' } },
    { id: 'child', label: 'Name', type: 'text', required: true, perPerson: true },
    { id: 'allergy', label: 'Any allergies?', type: 'checkbox', perPerson: true },
    { id: 'which', label: 'Which ones?', type: 'text', required: true, perPerson: true, showIf: { question: 'allergy', answer: 'anything' } },
  ] })!
  assert.deepEqual(form.questions.map(question => question.showIf), [null, { question: 'lodging', answer: 'Yes' }, null, null, { question: 'allergy', answer: true }])
  // "No" lodging: the roommate question is not asked (though required) and its answer is dropped; per person likewise.
  const no = normalizeSubmission(form, { name: 'A', email: 'a@example.invalid', partySize: 2, answers: { lodging: 'No', roommate: 'Bob' },
    people: [{ child: 'Mark', allergy: true, which: 'Nuts' }, { child: 'Lena', which: 'dropped' }] })
  assert.deepEqual(no.answers.map(answer => answer.id), ['lodging'])
  assert.deepEqual(no.people.map(person => person.answers.map(answer => answer.id)), [['child', 'allergy', 'which'], ['child', 'allergy']])
  // Once the answer is chosen, a required follow-up must be answered.
  assert.throws(() => normalizeSubmission(form, { name: 'A', email: 'a@example.invalid', partySize: 1, answers: { lodging: 'Yes' }, people: [{ child: 'Mark' }] }),
    (error: unknown) => error instanceof RegistrationError && error.field === 'roommate')
  assert.throws(() => normalizeSubmission(form, { name: 'A', email: 'a@example.invalid', partySize: 1, answers: { lodging: 'No' }, people: [{ child: 'Mark', allergy: true }] }),
    (error: unknown) => error instanceof RegistrationError && error.field === 'people.0.which')
  // A follow-up of a hidden follow-up stays hidden.
  const chain = [{ id: 'a', type: 'checkbox' }, { id: 'b', type: 'choice', showIf: { question: 'a', answer: true as const } }, { id: 'c', type: 'text', showIf: { question: 'b', answer: 'x' } }]
  assert.equal(questionShown(chain[2], chain, { a: false, b: 'x' }), false)
  assert.equal(questionShown(chain[2], chain, { a: true, b: 'x' }), true)

  // Rules organizers cannot save.
  const questions = (...list: unknown[]) => () => normalizeRegistrationSettings({ ...base, questions: list })
  assert.throws(questions({ id: 'a', label: 'A', type: 'text', showIf: { question: 'b', answer: 'x' } }, { id: 'b', label: 'B', type: 'choice', options: ['x'] }), /must point to a question above it/)
  assert.throws(questions({ id: 'b', label: 'B', type: 'text' }, { id: 'a', label: 'A', type: 'text', showIf: { question: 'b', answer: 'x' } }), /works with choice and checkbox/)
  assert.throws(questions({ id: 'b', label: 'B', type: 'choice', options: ['x'] }, { id: 'a', label: 'A', type: 'text', showIf: { question: 'b', answer: 'y' } }), /one of “B”’s answers/)
  assert.throws(questions({ id: 'b', label: 'B', type: 'checkbox', perPerson: true }, { id: 'a', label: 'A', type: 'text', showIf: { question: 'b' } }), /cannot depend on a question asked for each person/)

  // New forms take a family of up to ten in one sign-up.
  assert.equal(DEFAULT_PARTY_SIZE, 10)
  assert.equal(emptyRegistrationSettings().maxPartySize, 10)
  assert.equal(normalizeRegistrationSettings({ enabled: true })!.maxPartySize, 10)
  assert.equal(normalizeRegistrationSettings({ enabled: true, maxPartySize: 1 })!.maxPartySize, 1)
})

test('the people count on phones: each key is the new number (0 means 10), larger limits take two digits', async () => {
  const { nextPeopleCount } = await import('../packages/calendar-ui/RegistrationQuestions.jsx')
  // A keypad replaces the selected number, or appends when it isn't selected: the last key wins either way.
  assert.deepEqual(['2', '12', '19', '0', '10', '1', '6'].map(text => nextPeopleCount(text, 10)), [2, 2, 9, 10, 10, 1, 6])
  assert.deepEqual(['8', '0', '3'].map(text => nextPeopleCount(text, 6)), [6, 6, 3], 'never above the event’s limit')
  assert.equal(nextPeopleCount('', 10), null, 'empty only while typing')
  assert.equal(nextPeopleCount('abc', 10), null)
  assert.deepEqual(['12', '20', '25', '3'].map(text => nextPeopleCount(text, 20)), [12, 20, 5, 3])
})

test('every built-in cover background has its drawing, shapes only', async () => {
  const { COVER_PRESETS, COVER_PRESET_LABELS, coverPresetPath, isCoverPreset } = await import('../src/lib/coverPresets')
  assert.deepEqual([...COVER_PRESETS], ['night', 'autumn', 'spring', 'summer', 'winter', 'sunny'])
  for (const preset of COVER_PRESETS) {
    const drawing = readFileSync(new URL(`../public${coverPresetPath(preset)}`, import.meta.url), 'utf8')
    assert.match(drawing, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="1600" height="900"/, preset)
    assert.doesNotMatch(drawing, /<script|<text|href=/i, `${preset} has no scripts, text or links`)
    assert.ok(COVER_PRESET_LABELS[preset].en && COVER_PRESET_LABELS[preset].ru)
  }
  assert.equal(isCoverPreset('autumn'), true)
  assert.equal(isCoverPreset('../secret'), false)
})

test('sections: forms saved before sections keep their layout; saved sections set who signs up and where questions go', () => {
  // An older form: About you, Who's coming (several people per sign-up), Questions, Payment (it has a price).
  assert.deepEqual(settings.sections.map(section => [section.id, section.kind]), [['about', 'about'], ['people', 'people'], ['questions', 'custom'], ['payment', 'payment']])
  assert.deepEqual(new Set(settings.questions.map(question => question.section)), new Set(['questions']))
  assert.deepEqual(publicForm(settings).sections, settings.sections)
  const free = normalizeRegistrationSettings({ enabled: true, maxPartySize: 1, questions: [] }) as RegistrationSettings
  assert.deepEqual(free.sections.map(section => section.kind), ['about'])

  // Saved sections: questions follow their section's order, so a follow-up stays below its question.
  const saved = normalizeRegistrationSettings({
    enabled: true, maxPartySize: 6,
    sections: [{ id: 'stay', kind: 'stay', title: '' }, { id: 'about', kind: 'about', title: '' }, { id: 'kids', kind: 'people', title: 'Your children' }],
    questions: [
      { id: 'name', section: 'kids', label: 'Name', type: 'text', perPerson: true },
      { id: 'lodging', section: 'stay', label: 'Need lodging?', type: 'choice', options: ['Yes', 'No'] },
      { id: 'room', section: 'stay', label: 'Stay with', type: 'text', showIf: { question: 'lodging', answer: 'Yes' } },
      { id: 'lost', section: 'gone', label: 'Notes', type: 'paragraph' },
    ],
  }) as RegistrationSettings
  assert.deepEqual(saved.sections.map(section => section.kind), ['about', 'stay', 'people'], 'About you always comes first')
  assert.equal(saved.sections[2].title, 'Your children')
  assert.deepEqual(saved.questions.map(question => [question.id, question.section]),
    [['lodging', 'stay'], ['room', 'stay'], ['name', 'kids'], ['lost', 'kids']], 'a question whose section is gone goes to the last section before Payment')
  assert.equal(saved.maxPartySize, 6)

  // No Who's coming section: each person signs up on their own. A price brings its Payment section.
  const alone = normalizeRegistrationSettings({ enabled: true, maxPartySize: 6, priceCents: 1500, sections: [{ id: 'about', kind: 'about' }], questions: [] }) as RegistrationSettings
  assert.equal(alone.maxPartySize, 1)
  assert.deepEqual(alone.sections.map(section => section.kind), ['about', 'payment'])

  // An older form whose question for each person hangs on a question asked once keeps that question above it,
  // so saving it with sections keeps every follow-up below its question.
  const older = { enabled: true, maxPartySize: 4, questions: [
    { id: 'bus', label: 'Taking the bus?', type: 'checkbox' },
    { id: 'seat', label: 'Seat', type: 'text', perPerson: true, showIf: { question: 'bus', answer: true } }] }
  const first = normalizeRegistrationSettings(older) as RegistrationSettings
  assert.deepEqual(first.sections.map(section => section.kind), ['about', 'custom', 'people'])
  const resaved = normalizeRegistrationSettings(JSON.parse(JSON.stringify(first))) as RegistrationSettings
  assert.deepEqual(resaved.questions.map(question => [question.id, question.section]), [['bus', 'questions'], ['seat', 'people']])

  // A follow-up cannot sit above its question, even across sections.
  assert.throws(() => normalizeRegistrationSettings({
    enabled: true, sections: [{ id: 'about', kind: 'about' }, { id: 'a', kind: 'custom' }, { id: 'b', kind: 'custom' }],
    questions: [{ id: 'q1', section: 'b', label: 'Bus?', type: 'checkbox' }, { id: 'q2', section: 'a', label: 'Seat', type: 'text', showIf: { question: 'q1', answer: true } }],
  }), /above it/)
  assert.throws(() => normalizeRegistrationSettings({ enabled: true, sections: [{ id: 'about', kind: 'about' }, { id: 'p', kind: 'payment' }, { id: 'p2', kind: 'payment' }] }), /only one “Payment”/)
  assert.throws(() => normalizeRegistrationSettings({ enabled: true, sections: [{ id: 'about', kind: 'about' }, { id: 'x', kind: 'raffle' }] }), /unknown kind/)
  assert.throws(() => normalizeRegistrationSettings({ enabled: true, sections: [{ id: 'about', kind: 'about' }, { id: 'about', kind: 'custom' }] }), /invalid id/)
  assert.throws(() => normalizeRegistrationSettings({ enabled: true, sections: Array.from({ length: 11 }, (_, i) => ({ id: `s${i}`, kind: i ? 'custom' : 'about' })) }), /at most 10 sections/)
})

test('section rules and prices by answer: Stay for guests, Payment for the church’s own people, members at their own price', async () => {
  const { amountDueCents, settingsFor, hasPrice } = await import('../src/lib/eventRegistration')
  const { priceFor } = await import('../packages/calendar-ui/registrationPricing.js')
  const raw = {
    enabled: true, maxPartySize: 4, phone: 'off', priceCents: 20000, groupPricing: [50], currency: 'USD', paymentMethods: [{ kind: 'zelle', handle: 'pay@example.church' }],
    priceBy: { question: 'from', prices: [{ answer: 'Member', priceCents: 15000 }, { answer: 'Gone', priceCents: 1 }, { answer: 'Attend', priceCents: '' }] },
    sections: [
      { id: 'about', kind: 'about', title: '' }, { id: 'people', kind: 'people', title: '' },
      { id: 'stay', kind: 'stay', title: '', showIf: { question: 'from', answers: ['Visiting', 'Gone'] } },
      { id: 'pay', kind: 'payment', title: '', showIf: { question: 'from', answers: ['Member', 'Attend'] } },
    ],
    questions: [
      { id: 'from', section: 'about', label: 'Are you from our church?', type: 'choice', required: true, options: ['Member', 'Attend', 'Visiting'] },
      { id: 'lodging', section: 'stay', label: 'Will you need lodging?', type: 'choice', required: true, options: ['Yes', 'No'] },
      { id: 'with', section: 'stay', label: 'Who would you like to stay with?', type: 'text', showIf: { question: 'lodging', answer: 'Yes' } },
      { id: 'name', section: 'people', label: 'Name', type: 'text', required: true, perPerson: true },
    ],
  }
  const settings = normalizeRegistrationSettings(raw) as RegistrationSettings
  assert.deepEqual(settings.sections.map(section => [section.id, section.showIf?.answers ?? null]),
    [['about', null], ['people', null], ['stay', ['Visiting']], ['pay', ['Member', 'Attend']]], 'answers the question no longer has are dropped')
  assert.deepEqual(settings.priceBy, { question: 'from', prices: [{ answer: 'Member', priceCents: 15000 }] }, 'blank prices use the main price')

  const people = [{ name: 'Anna' }, { name: 'Ivan' }]
  // A guest: Stay is asked (and required); nothing is due.
  assert.throws(() => normalizeSubmission(settings, { name: 'G', email: 'g@example.com', partySize: 2, answers: { from: 'Visiting' }, people }),
    (error: RegistrationError) => error.field === 'lodging')
  const guest = normalizeSubmission(settings, { name: 'G', email: 'g@example.com', partySize: 2, answers: { from: 'Visiting', lodging: 'Yes', with: 'Petrovs' }, people })
  assert.deepEqual(guest.answers.map(answer => answer.id), ['from', 'lodging', 'with'])
  assert.equal(amountDueCents(settings, guest.answers, 2), null)
  assert.equal(paymentDetails(settingsFor(settings, guest.answers), 2, 'R-1'), null)
  // A member: Stay is not asked, so its answers are dropped; the member price with family pricing.
  const member = normalizeSubmission(settings, { name: 'M', email: 'm@example.com', partySize: 2, answers: { from: 'Member', lodging: 'Yes', with: 'x' }, people })
  assert.deepEqual(member.answers.map(answer => answer.id), ['from'])
  assert.equal(amountDueCents(settings, member.answers, 2), 15000 + 7500)
  assert.equal(paymentDetails(settingsFor(settings, member.answers), 2, 'R-2')?.amount, '$225.00')
  // Someone who attends: the main price.
  assert.equal(amountDueCents(settings, { from: 'Attend' }, 1), 20000)
  // Before answering, the Payment section is hidden.
  assert.equal(amountDueCents(settings, {}, 1), null)
  // An answer saved before the organizer switched between one choice and several still counts.
  assert.deepEqual(normalizeSubmission(settings, { name: 'M', email: 'm@example.com', partySize: 1, answers: { from: ['Member'] }, people }).answers[0].value, 'Member')
  const several = normalizeRegistrationSettings({ ...raw, questions: raw.questions.map(question => question.id === 'lodging' ? { ...question, type: 'choices' } : question) }) as RegistrationSettings
  assert.deepEqual(normalizeSubmission(several, { name: 'G', email: 'g@example.com', partySize: 1, answers: { from: 'Visiting', lodging: 'Yes' }, people }).answers[1].value, ['Yes'])

  // The public form lists each price, and works out the same price from the same answers.
  const form = publicForm(settings) as any
  assert.deepEqual(form.price.byAnswer.prices.map((price: any) => [price.answer, price.people.map((step: any) => step.cents)]), [['Member', [15000, 7500]]])
  assert.equal(priceFor(form, { from: 'Member' })?.cents, 15000)
  assert.equal(priceFor(form, { from: 'Attend' })?.cents, 20000)
  assert.equal(priceFor(form, { from: 'Visiting' }), null)

  // Only a price for some answers: the Payment section is added, and the rest pay nothing.
  const membersOnly = normalizeRegistrationSettings({ ...raw, priceCents: null, sections: raw.sections.filter(section => section.kind !== 'payment').map(section => ({ ...section, showIf: null })) }) as RegistrationSettings
  assert.ok(hasPrice(membersOnly))
  assert.equal(membersOnly.sections.at(-1)?.kind, 'payment')
  assert.equal(amountDueCents(membersOnly, { from: 'Member' }, 1), 15000)
  assert.equal(amountDueCents(membersOnly, { from: 'Visiting' }, 1), null)

  // Rules must point to a choice or checkbox question asked once, in an earlier section.
  const broken = (patch: Record<string, unknown>) => normalizeRegistrationSettings({ ...raw, ...patch })
  const sectionsWith = (id: string, showIf: unknown) => raw.sections.map(section => section.id === id ? { ...section, showIf } : section)
  assert.throws(() => broken({ sections: sectionsWith('about', { question: 'from', answers: ['Member'] }) }), /always shown/)
  assert.throws(() => broken({ sections: sectionsWith('people', { question: 'from', answers: ['Member'] }) }), /always shown/)
  assert.throws(() => broken({ sections: sectionsWith('stay', { question: 'lodging', answers: ['Yes'] }) }), /earlier section/)
  assert.throws(() => broken({ sections: sectionsWith('pay', { question: 'name', answers: ['x'] }) }), /asked once/)
  assert.throws(() => broken({ sections: sectionsWith('stay', { question: 'from', answers: ['Gone'] }) }), /choose which answers/)
  assert.throws(() => broken({ priceBy: { question: 'with', prices: [] } }), /one-choice question/)
  assert.throws(() => broken({ priceBy: { question: 'from', prices: [{ answer: 'Member', priceCents: 1 }, { answer: 'Member', priceCents: 2 }] } }), /more than one price/)
  assert.throws(() => broken({ priceBy: { question: 'from', prices: [{ answer: 'Member', priceCents: -5 }] } }), /Price for “Member”/)
  const late = normalizeRegistrationSettings({ ...raw, sections: [...raw.sections, { id: 'extra', kind: 'custom', title: 'Later' }],
    questions: [...raw.questions, { id: 'late', section: 'extra', label: 'Late', type: 'choice', options: ['A'] }] })
  assert.ok(late)
  assert.throws(() => normalizeRegistrationSettings({ ...raw, sections: [...raw.sections, { id: 'extra', kind: 'custom', title: 'Later' }],
    questions: [...raw.questions, { id: 'late', section: 'extra', label: 'Late', type: 'choice', options: ['A'] }], priceBy: { question: 'late', prices: [] } }), /before the Payment section/)
})

test('the builder keeps what was just typed while Payload catches up, and takes a value it did not send', () => {
  let live = startLiveField('Thank you')
  live = editLiveField(live, 'Thank you!')
  live = editLiveField(live, 'Thank you!!')
  assert.equal(followLiveField(live, 'Thank you'), live, 'nothing new from Payload')
  const caughtUp = followLiveField(live, 'Thank you!')
  assert.equal(caughtUp.value, 'Thank you!!', 'an older value it sent does not undo the newer typing')
  assert.deepEqual(caughtUp.sent, ['Thank you!!'])
  assert.deepEqual(followLiveField(caughtUp, 'Thank you!!'), { value: 'Thank you!!', seen: 'Thank you!!', sent: [] })
  assert.deepEqual(followLiveField(caughtUp, 'Saved elsewhere'), { value: 'Saved elsewhere', seen: 'Saved elsewhere', sent: [] })
  const form = { questions: [] }
  const echo = followLiveField(editLiveField(startLiveField<object | null>(null), form), form)
  assert.equal(echo.value, form)
  assert.notEqual(followLiveField(echo, { questions: [] }).value, form, 'an equal-looking copy from the server is still taken')
})

test('the form in another language: the organizer’s translations where written, answers kept as written', () => {
  const settings = normalizeRegistrationSettings({
    enabled: true, priceCents: 1000, paymentInstructions: 'Pay at the door', confirmationMessage: 'See you there!',
    translations: { ru: { confirmationMessage: 'До встречи!', paymentInstructions: '' }, de: { confirmationMessage: 'Bis bald' } },
    sections: [{ id: 'about', kind: 'about', title: '' }, { id: 'stay', kind: 'stay', title: 'Lodging', translations: { ru: { title: 'Жильё' } },
      showIf: { question: 'church', answers: ['Visiting'] } }, { id: 'payment', kind: 'payment', title: '' }],
    questions: [
      { id: 'church', section: 'about', label: 'Are you from our church?', type: 'choice', required: true, options: ['Regular', 'Visiting'],
        translations: { ru: { label: 'Вы из нашей церкви?', options: { Regular: 'Постоянно', Visiting: 'В гостях', Gone: 'Нет такого' } } } },
      { id: 'room', section: 'stay', label: 'Will you need lodging?', type: 'choice', options: ['Yes', 'No'], help: 'We have beds.',
        translations: { ru: { label: '', help: '  ', options: { Yes: 'Да' } }, en: { label: 'Ignored: the form is in English' } } },
      { id: 'note', section: 'stay', label: 'Anything else?', type: 'text', translations: 'not an object' },
    ],
  })!
  assert.equal(settings.language, 'en')
  assert.deepEqual(settings.translations, { ru: { confirmationMessage: 'До встречи!' } }, 'blank text and unknown languages are dropped')
  assert.deepEqual(settings.sections[1].translations, { ru: { title: 'Жильё' } })
  assert.deepEqual(settings.questions[0].translations, { ru: { label: 'Вы из нашей церкви?', options: { Regular: 'Постоянно', Visiting: 'В гостях' } } },
    'answers the question no longer has are dropped')
  assert.deepEqual(settings.questions[1].translations, { ru: { options: { Yes: 'Да' } }, en: { label: 'Ignored: the form is in English' } })
  assert.equal('translations' in settings.questions[2], false, 'a question without translations stays as it was')
  assert.throws(() => normalizeRegistrationSettings({ ...settings, questions: [{ ...settings.questions[0], translations: { ru: { label: 'x'.repeat(201) } } }] }), /text \(ru\)/)

  const form = publicForm(settings)
  assert.equal(form.language, 'en')
  const russian = localizedForm(form, 'ru') as typeof form & { questions: Array<{ optionLabels?: Record<string, string> }> }
  assert.equal(russian.sections[1].title, 'Жильё')
  assert.equal(russian.questions[0].label, 'Вы из нашей церкви?')
  assert.deepEqual(russian.questions[0].options, ['Regular', 'Visiting'], 'answers keep their values, so rules and prices still work')
  assert.deepEqual(russian.questions[0].optionLabels, { Regular: 'Постоянно', Visiting: 'В гостях' })
  assert.equal(russian.questions[1].label, 'Will you need lodging?', 'a blank translation shows the text as written')
  assert.equal(russian.questions[1].help, 'We have beds.')
  assert.deepEqual(russian.questions[1].optionLabels, { Yes: 'Да', No: 'No' })
  assert.equal(localizedForm(form, 'en'), form, 'the form’s own language is the form as written')

  assert.equal(settingsInLanguage(settings, 'ru-RU').confirmationMessage, 'До встречи!')
  assert.equal(settingsInLanguage(settings, 'ru').paymentInstructions, 'Pay at the door')
  assert.equal(settingsInLanguage(settings, 'en').confirmationMessage, 'See you there!')
  assert.equal(settingsInLanguage(settings, null).confirmationMessage, 'See you there!')
  assert.equal(paymentDetails(settingsInLanguage(settings, 'ru'), 1, 'R-1')?.instructions, 'Pay at the door')
  // A form written in Russian: English is the translation.
  const written = normalizeRegistrationSettings({ ...settings, language: 'ru', translations: { en: { confirmationMessage: 'See you!' } } })!
  assert.equal(written.language, 'ru')
  assert.equal(settingsInLanguage(written, 'ru').confirmationMessage, 'See you there!')
  assert.equal(settingsInLanguage(written, 'en').confirmationMessage, 'See you!')
  assert.equal(normalizeRegistrationSettings({ ...settings, language: 'fr' })!.language, 'en')
})

test('correcting a sign-up keeps answers to questions since taken off the form', () => {
  const form = normalizeRegistrationSettings({ enabled: true, maxPartySize: 4, questions: [
    { id: 'church', label: 'Our church?', type: 'choice', options: ['Yes', 'No'] }, { id: 'name', label: 'Name', type: 'text', perPerson: true }] })!
  const before = { answers: [{ id: 'church', label: 'Our church?', type: 'choice' as const, value: 'No' }, { id: 'bus', label: 'Bus?', type: 'text' as const, value: 'Seat 4' }],
    people: [{ answers: [{ id: 'name', label: 'Name', type: 'text' as const, value: 'Ann' }, { id: 'size', label: 'Shirt', type: 'text' as const, value: 'M' }] },
      { answers: [{ id: 'name', label: 'Name', type: 'text' as const, value: 'Bo' }, { id: 'size', label: 'Shirt', type: 'text' as const, value: 'L' }] }] }
  const fixed = (partySize: number, people: object[]) => keepRemovedAnswers(form, normalizeSubmission(form, { name: 'Ann Lee', partySize, answers: { church: 'Yes' }, people }, { organizer: true }), before)
  const same = fixed(2, [{ name: 'Ann Lee' }, { name: 'Bo' }])
  assert.deepEqual(same.answers.map(answer => [answer.id, answer.value]), [['church', 'Yes'], ['bus', 'Seat 4']])
  assert.deepEqual(same.people.map(person => person.answers.map(answer => answer.value)), [['Ann Lee', 'M'], ['Bo', 'L']])
  // "No" was later reworded to "No, a guest": the old answer still saves, a made-up one does not.
  const reworded = { ...form, questions: form.questions.map(question => question.id === 'church' ? { ...question, options: ['Yes', 'No, a guest'] } : question) }
  const answer = (value: string) => normalizeSubmission(withEarlierChoices(reworded, before), { name: 'Ann Lee', answers: { church: value } }, { organizer: true }).answers[0].value
  assert.equal(answer('No'), 'No')
  assert.equal(answer('No, a guest'), 'No, a guest')
  assert.throws(() => answer('Maybe'), /Choose an answer/)
  assert.deepEqual(fixed(1, [{ name: 'Bo' }]).people.map(person => person.answers.map(answer => answer.value)), [['Bo']], 'never someone else’s shirt')
})

test('who is asked to pay: by price, or by who sees the Payment section when the price is only in words', () => {
  const church = { id: 'church', label: 'Our church?', type: 'choice', options: ['Yes', 'No'], section: 'about' }
  const how = { id: 'how', label: 'It is $25. How will you pay?', type: 'choice', options: ['Cash', 'App'], section: 'pay' }
  const sections = [{ id: 'about', kind: 'about' }, { id: 'pay', kind: 'payment', showIf: { question: 'church', answers: ['Yes'] } }]
  const from = (value: string) => [{ id: 'church', label: 'Our church?', type: 'choice' as const, value }]
  const inWords = normalizeRegistrationSettings({ enabled: true, sections, questions: [church, how] })!
  assert.equal(asksForPayment(inWords, { answers: from('Yes') }), true)
  assert.equal(asksForPayment(inWords, { answers: from('No') }), false, 'a guest never saw it')
  assert.equal(asksForPayment(normalizeRegistrationSettings({ enabled: true, sections, questions: [church] })!, { answers: from('Yes') }), false, 'an empty section asks nothing')
  const priced = normalizeRegistrationSettings({ enabled: true, sections, questions: [church, how], priceCents: 2500 })!
  assert.equal(asksForPayment(priced, { answers: from('Yes'), amountDueCents: 2500 }), true)
  assert.equal(asksForPayment(priced, { answers: from('Yes'), amountDueCents: null }), false, 'nothing due')
  assert.equal(asksForPayment(null, { answers: [], amountDueCents: 500 }), true, 'sign-up since turned off')
  assert.equal(asksForPayment(null, { answers: [] }), false)
})
