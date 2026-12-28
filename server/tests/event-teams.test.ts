import assert from 'node:assert/strict'
import test from 'node:test'
import { CHILD_QUESTIONS, SAFETY_QUESTIONS } from '../packages/calendar-ui/formEditing.js'
import { normalizeRegistrationSettings } from '../src/lib/eventRegistration.ts'
import { deliverEventMessage, eventMessageContent } from '../src/lib/eventMessageEmail.ts'
import {
  CONTACT_EMAIL, CONTACT_PHONE, eventDays, guessTeamSettings, leaderDetails, leadersSeeForParents, normalizeTeams, normalizeTeamSettings, noTeamReason, participants, placeEveryone,
  type EventTeam, type Placement, type SignupRow,
} from '../src/lib/eventTeams.ts'

const form = normalizeRegistrationSettings({ enabled: true, maxPartySize: 10, questions: [
  { id: 'child', label: 'Child’s name', type: 'text', required: true, perPerson: true },
  { id: 'age', label: 'Age on the first day of camp', type: 'number', required: true, perPerson: true },
  { id: 'gender', label: 'Gender', type: 'choice', options: ['Boy', 'Girl'], required: true, perPerson: true },
  { id: 'meds', label: 'Medications', type: 'paragraph', perPerson: true },
  { id: 'private', label: 'Family situation', type: 'paragraph' },
  { id: 'pickup', label: 'Who may pick up your child?', type: 'text', required: true },
] })!

let next = 1
const family = (name: string, children: Array<[string, number | null, string | null, string?]>, extra: Partial<SignupRow> = {}): SignupRow => ({
  id: next++, status: 'confirmed', name, email: `${name.toLowerCase()}@example.invalid`, phone: '555-0100', partySize: children.length,
  answers: [{ id: 'private', label: 'Family situation', type: 'paragraph', value: 'Private matter' }, { id: 'pickup', label: 'Who may pick up your child?', type: 'text', value: `${name}, Grandma` }],
  people: children.map(([child, age, gender, meds]) => ({ answers: [
    { id: 'child', label: 'Child’s name', type: 'text' as const, value: child },
    ...(age === null ? [] : [{ id: 'age', label: 'Age', type: 'number' as const, value: age }]),
    ...(gender === null ? [] : [{ id: 'gender', label: 'Gender', type: 'choice' as const, value: gender }]),
    ...(meds ? [{ id: 'meds', label: 'Medications', type: 'paragraph' as const, value: meds }] : []),
  ] })), ...extra })
const team = (id: number, gender: string | null, ageFrom: number | null, ageTo: number | null, size: number | null = null): EventTeam => ({ id, name: `Team ${id}`, gender, ageFrom, ageTo, size })
const settings = guessTeamSettings(form)
const teamsOf = (placements: Placement[]) => placements.map(item => item.team)

test('the ready-made children’s form asks what teams and pickup need, and nothing about friends', () => {
  const ready = normalizeRegistrationSettings({ enabled: true, maxPartySize: 10, questions: [
    ...CHILD_QUESTIONS.map((question, at) => ({ id: `child${at}`, perPerson: true, ...question })), ...SAFETY_QUESTIONS.map((question, at) => ({ id: `safety${at}`, ...question }))] })!
  const found = guessTeamSettings(ready), label = (id: string | null) => ready.questions.find(question => question.id === id)?.label ?? null
  assert.deepEqual([found.nameQuestion, found.ageQuestion, found.genderQuestion, found.pickupQuestion, found.friendQuestion].map(label),
    ['Child’s full name', 'Age on the first day', 'Gender', 'Who may pick up your children?', null])
})

test('the form’s questions about name, age, gender and pickup are found, in English or Russian', () => {
  assert.deepEqual(settings, { nameQuestion: 'child', genderQuestion: 'gender', ageQuestion: 'age', pickupQuestion: 'pickup', friendQuestion: null, siblingsTogether: true, leadersSee: [CONTACT_PHONE] })
  const russian = normalizeRegistrationSettings({ enabled: true, maxPartySize: 5, language: 'ru', questions: [
    { id: 'a', label: 'Имя ребёнка', type: 'text', perPerson: true }, { id: 'b', label: 'Пол', type: 'choice', options: ['Мальчик', 'Девочка'], perPerson: true },
    { id: 'c', label: 'Возраст', type: 'number', perPerson: true }, { id: 'd', label: 'Кто может забирать ребёнка?', type: 'text' },
    { id: 'e', label: 'С кем из друзей хотелось бы быть', type: 'text', perPerson: true }] })!
  const guess = guessTeamSettings(russian)
  assert.deepEqual([guess.nameQuestion, guess.genderQuestion, guess.ageQuestion, guess.pickupQuestion, guess.friendQuestion], ['a', 'b', 'c', 'd', 'e'])
  // A question taken off the form is not remembered; “the form does not ask” is.
  const kept = normalizeTeamSettings({ ...settings, ageQuestion: null, genderQuestion: 'gone', leadersSee: ['meds', 'gone', CONTACT_EMAIL] }, form)
  assert.deepEqual([kept.ageQuestion, kept.genderQuestion, kept.leadersSee], [null, 'gender', ['meds', CONTACT_EMAIL]])
})

test('everyone goes to a team of their gender and age, evenly, and siblings stay together', () => {
  const teams = [team(1, 'Boy', 6, 9), team(2, 'Boy', 6, 9), team(3, 'Girl', 6, 12), team(4, 'Boy', 10, 12)]
  const rows = [family('Ivanov', [['Mark', 7, 'Boy'], ['Luke', 9, 'Boy'], ['Anna', 8, 'Girl']]), family('Petrov', [['Paul', 6, 'Boy']]), family('Lee', [['Sam', 8, 'Boy']]), family('Kim', [['Dan', 12, 'Boy']])]
  const placed = placeEveryone(teams, participants(form, settings, rows), [], settings)
  assert.deepEqual(teamsOf(placed), [1, 1, 3, 2, 2, 4], 'brothers share a team; the others go to the emptier one')
  assert.deepEqual(teamsOf(placeEveryone(teams, participants(form, settings, rows), [], { siblingsTogether: false })), [1, 2, 3, 1, 2, 4], 'or simply evenly')
})

test('a new sign-up never moves someone already placed, and people placed by hand stay', () => {
  const teams = [team(1, null, 6, 9), team(2, null, 6, 9)]
  const rows = [family('A', [['One', 7, 'Boy']]), family('B', [['Two', 8, 'Girl']])]
  const first = placeEveryone(teams, participants(form, settings, rows), [], settings)
  assert.deepEqual(teamsOf(first), [1, 2])
  const byHand = first.map((item, index) => index === 0 ? { ...item, team: 2, byHand: true } : item)
  const more = [...rows, family('C', [['Three', 9, 'Boy']])]
  assert.deepEqual(teamsOf(placeEveryone(teams, participants(form, settings, more), byHand, settings)), [2, 2, 1])
  // Their age is corrected, or the team's ages change: only then do they move.
  const older = [team(1, null, 6, 9), team(2, null, 8, 9)]
  assert.deepEqual(teamsOf(placeEveryone(older, participants(form, settings, rows), first, settings)), [1, 2])
  assert.deepEqual(teamsOf(placeEveryone(older, participants(form, settings, rows), first.map(item => ({ ...item, team: 2 })), settings)), [1, 2])
  assert.deepEqual(teamsOf(placeEveryone(older, participants(form, settings, rows), first.map(item => ({ ...item, team: null, byHand: true })), settings)), [null, null], 'left out by hand')
  assert.deepEqual(teamsOf(placeEveryone([team(1, null, 6, 9)], participants(form, settings, rows), byHand, settings)), [1, 1], 'a deleted team lets people go')
})

test('a full team, a missing age and an age no team takes are left for the organizer, with the reason', () => {
  const teams = [team(1, 'Boy', 6, 9, 1)]
  const rows = [family('A', [['One', 7, 'Boy'], ['Two', 8, 'Boy'], ['Three', null, 'Boy'], ['Four', 13, 'Boy'], ['Five', 7, null]])]
  const people = participants(form, settings, rows)
  const placed = placeEveryone(teams, people, [], settings)
  assert.deepEqual(teamsOf(placed), [1, null, null, null, null])
  assert.deepEqual(people.slice(1).map((person, index) => noTeamReason(teams, person, placed[index + 1])), ['Every team for them is full', 'No age given', 'No team takes them', 'No gender given'])
})

test('only confirmed sign-ups have people to place; someone without a name is named after the sign-up', () => {
  const rows = [family('Wait', [['W', 7, 'Boy']], { status: 'waitlisted' }), family('Gone', [['G', 7, 'Boy']], { status: 'cancelled' }),
    { id: 90, status: 'confirmed', name: 'Olga', partySize: 2, answers: [], people: null }]
  assert.deepEqual(participants(form, settings, rows).map(person => [person.name, person.age]), [['Olga (person 1)', null], ['Olga (person 2)', null]])
})

test('leaders see name, age, gender, who may pick up, and only what organizers chose', () => {
  const row = family('Ivanov', [['Mark', 7, 'Boy', 'Inhaler at noon']])
  assert.deepEqual(leaderDetails(form, settings, row, 0), { details: [{ id: 'pickup', label: 'Who may pick up your child?', value: 'Ivanov, Grandma' }], contact: { name: 'Ivanov', phone: '555-0100', email: null } })
  const more = leaderDetails(form, { ...settings, leadersSee: ['meds', CONTACT_EMAIL] }, row, 0)
  assert.deepEqual(more.details.map(item => item.id), ['meds', 'pickup'])
  assert.deepEqual(more.contact, { name: 'Ivanov', phone: null, email: 'ivanov@example.invalid' })
  assert.ok(!JSON.stringify(more).includes('Private matter'))
  // Parents are told exactly that before they answer.
  assert.deepEqual(leadersSeeForParents(form, { ...settings, leadersSee: ['meds', CONTACT_EMAIL] }), { questions: ['child', 'age', 'gender', 'meds', 'pickup'], phone: false, email: true })
})

test('teams are checked before they are saved', () => {
  const good = { name: '  Boys   6–9 ', gender: 'Boy', ageFrom: '6', ageTo: 9, size: '', leaders: ['4', 4, 'x'] }
  assert.deepEqual(normalizeTeams([good], ['Boy', 'Girl']), [{ id: null, name: 'Boys 6–9', gender: 'Boy', ageFrom: 6, ageTo: 9, size: null, leaders: [4] }])
  assert.throws(() => normalizeTeams([{ ...good, name: ' ' }], ['Boy']), /name/)
  assert.throws(() => normalizeTeams([good, { ...good, name: 'boys 6–9' }], ['Boy']), /Two teams/)
  assert.throws(() => normalizeTeams([{ ...good, ageFrom: 10 }], ['Boy']), /youngest age is above/)
  assert.throws(() => normalizeTeams([{ ...good, gender: 'Other' }], ['Boy']), /gender/)
})

test('an event’s days', () => {
  assert.deepEqual(eventDays('2027-07-31', '2027-08-04'), ['2027-07-31', '2027-08-01', '2027-08-02', '2027-08-03', '2027-08-04'])
  assert.deepEqual(eventDays('2027-07-31', '2027-07-30'), ['2027-07-31'])
  assert.equal(eventDays('2027-01-01', '2027-12-31').length, 31)
})

test('messages: each family’s own copy, in their language, with answers to the sender; made-up addresses get none', async () => {
  const message = { subject: 'Packing list', body: 'Bring a <flashlight>.', senderName: 'Olga', replyTo: 'olga@example.invalid', eventTitle: 'Kids Camp', churchName: 'Church' }
  const content = eventMessageContent(message, { email: 'a@example.invalid', language: 'ru', due: { amount: '$120.00', reference: 'R-7' } })
  assert.match(content.html, /&lt;flashlight&gt;/)
  assert.match(content.text, /К оплате: \$120\.00\. Ваш номер: R-7\./)
  const before = process.env.SMTP_HOST
  process.env.SMTP_HOST = 'localhost'
  const sent: any[] = [], steps: any[] = []
  const payload = { sendEmail: async (mail: any) => { if (mail.to.startsWith('bad')) throw new Error('refused'); sent.push(mail) }, logger: { error() {} } } as never
  await deliverEventMessage(payload, message, ['a@example.invalid', 'bad@example.invalid', 'made-up@camp.example', 'b@example.invalid'].map(email => ({ email, language: 'en' })),
    async (...step) => { steps.push(step) }, { gapMs: 0 })
  if (before === undefined) delete process.env.SMTP_HOST; else process.env.SMTP_HOST = before
  assert.deepEqual(sent.map(mail => [mail.to, mail.replyTo]), [['a@example.invalid', 'olga@example.invalid'], ['b@example.invalid', 'olga@example.invalid']])
  assert.deepEqual(steps.at(-1), [2, 2, true])
})
