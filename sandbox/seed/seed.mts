// Fills a new, empty database with the practice church. Runs inside server/ with the server's own
// code (Payload, its endpoints and its rules), so what it writes is what the real pages would have
// written, and a change there that this no longer fits fails loudly.
//   node --import tsx ../sandbox/seed/seed.mts people the church and the people with tabs, nothing else
//   node --import tsx ../sandbox/seed/seed.mts base   on top: a directory, songs, weekly events, the serving schedule
//   node --import tsx ../sandbox/seed/seed.mts camp   on top: Kids Camp with families, teams and payments
import { randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { passwordFor } from '../lib/gateway.mjs'
import { CHURCH, PEOPLE } from '../lib/places.mjs'
import { CAMP_FAMILIES, DIRECTORY, emailOf, GAME_NIGHT, phoneOf, RETREAT_PEOPLE } from './families.mjs'
import { SONGS } from './songs.mjs'

const step = process.argv[2]
const at = (path: string) => import(pathToFileURL(`${process.cwd()}/${path}`).href)
const { getPayload, handleEndpoints } = await at('node_modules/payload/dist/index.js')
const pg = (await at('node_modules/pg/lib/index.js')).default
const config = (await at('src/payload.config.ts')).default
const { hashOpaqueToken } = await at('src/lib/tokens.ts')
const { sealSecret } = await at('src/lib/secretBox.ts')
const { STRIPE_API_KEY_PURPOSE, STRIPE_WEBHOOK_SECRET_PURPOSE, STRIPE_WEBHOOK_PATH } = await at('src/lib/stripe.ts')
const payload: any = await getPayload({ config })
const database = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 })
const create = (collection: string, data: object) => payload.create({ collection, overrideAccess: true, data })
const find = async (collection: string, where: object) => (await payload.find({ collection, overrideAccess: true, depth: 0, limit: 1, where })).docs[0]

// Dates count from today, so the church never looks out of date.
const DAY = 86_400_000, zone = CHURCH.timeZone
const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date())
const later = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10)
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay()
const next = (day: number, from = today) => { let date = from; while (weekday(date) !== day) date = later(date, 1); return date }
/** A local date and time in the church's time zone, as stored. */
function moment(date: string, time = '00:00') {
  const guess = Date.parse(`${date}T${time}:00Z`)
  const shown = new Date(guess).toLocaleString('sv-SE', { timeZone: zone }).replace(' ', 'T')
  return new Date(guess * 2 - Date.parse(`${shown}Z`)).toISOString()
}
/** What someone may do besides being a member. The organizer can add events; everyone else is chosen for what they lead. */
const ACCESS: Record<string, string[]> = { event: ['events'], money: ['signups'] }
const personOf = async (key: string) => Number((await find('people', { email: { equals: (PEOPLE as any)[key].email } })).id)
/** Something in the practice Stripe. */
const remember = (kind: string, id: string, when: string, body: object) => database.query('INSERT INTO sandbox.stripe (id, kind, at, body) VALUES ($1, $2, $3, $4)', [id, kind, when, JSON.stringify(body)])
const letters = (length: number) => randomBytes(length * 2).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, length)

/** The church and the people who have tabs. Nothing else: this is the empty church. */
async function people() {
  const church = await find('communities', { slug: { equals: CHURCH.id } }) ?? await create('communities', { name: CHURCH.name, slug: CHURCH.id, description: 'A made-up church for trying things out.' })
  await payload.update({ collection: 'communities', id: church.id, overrideAccess: true, data: {
    timeZone: zone, joinPolicy: 'invite', contentServerEnabled: true, calendarDefaultVisibility: 'public', website: process.env.COMMUNITY_PUBLIC_URL } })
  for (const [key, who] of Object.entries(PEOPLE) as Array<[string, any]>) {
    if (!who.email) continue
    const [firstName, lastName] = who.name.split(' ')
    // The gateway signs people in with these; nobody has to type them.
    const user = await create('users', { displayName: who.name, email: who.email, password: passwordFor(process.env.PAYLOAD_SECRET!, who.email), systemRole: 'member', accountProtection: 'email', syncGeneration: 1 })
    await create('memberships', { community: church.id, user: user.id, joinedAt: new Date().toISOString(),
      role: key === 'admin' ? 'owner' : ACCESS[key] ? 'leader' : 'member', ...(ACCESS[key] ? { permissions: ACCESS[key] } : {}) })
    const listed = await find('people', { user: { equals: user.id } })
    const details = { community: church.id, firstName, lastName, user: user.id, email: who.email, status: 'member' }
    if (listed) await payload.update({ collection: 'people', id: listed.id, overrideAccess: true, data: details })
    else await create('people', details)
  }
  // Card payments: connected to the sandbox's stand-in, exactly as Church settings would save it.
  const key = `rk_test_${letters(32)}`, secret = `whsec_${letters(32)}`, when = new Date(Date.now() - 20 * DAY).toISOString()
  await payload.update({ collection: 'communities', id: church.id, overrideAccess: true, showHiddenFields: true, data: {
    stripeApiKey: sealSecret(key, STRIPE_API_KEY_PURPOSE), stripeWebhookSecret: sealSecret(secret, STRIPE_WEBHOOK_SECRET_PURPOSE), stripeMode: 'test' } })
  await remember('key', key, when, { name: 'Practice Church', checkout: 'write' })
  await remember('endpoint', `we_${letters(16)}`, when, { url: `${process.env.COMMUNITY_PUBLIC_URL}${STRIPE_WEBHOOK_PATH}`, secret })
}

async function base() {
  const church = await find('communities', { slug: { equals: CHURCH.id } })
  await payload.update({ collection: 'communities', id: church.id, overrideAccess: true, data: { calendarDefaultLocation: 'Main hall' } })
  // With events of its own, the church has an organizer who runs one of them, and nothing else.
  const organizer = await find('users', { email: { equals: PEOPLE.event.email } })
  await payload.update({ collection: 'memberships', overrideAccess: true, where: { user: { equals: organizer.id } }, data: { role: 'member', permissions: null } })
  const person: Record<string, number> = {}
  for (const [key, who] of Object.entries(PEOPLE) as Array<[string, any]>) if (who.email) person[key] = await personOf(key)
  const others: Record<string, number> = {}
  for (const [index, [firstName, lastName]] of DIRECTORY.entries()) {
    others[`${firstName} ${lastName}`] = Number((await create('people', { community: church.id, firstName, lastName, status: 'member', email: emailOf(`${firstName} ${lastName}`), phone: phoneOf(60 + index) })).id)
  }

  for (const { year, ...song } of SONGS) {
    await create('songs', { ...song, community: church.id, songbookVisibility: 'published', defaultSongLanguage: (song as any).russianLyrics ? 'ru' : 'en', rightsStatus: 'public-domain',
      copyright: `Public domain (${year})`, rightsNotes: `Words published in ${year}; in the public domain.` })
  }

  const worship = await create('teams', { community: church.id, name: 'Worship', leaders: [person.lead1], members: [person.lead1, person.basic, others['Paul Winter'], others['Julia Cole'], others['Tom Turner']],
    positions: [{ name: 'Guitar', needed: 1 }, { name: 'Piano', needed: 1 }, { name: 'Singer', needed: 2 }, { name: 'Sound', needed: 1 }] })
  const greeters = await create('teams', { community: church.id, name: 'Welcome', leaders: [person.lead2], members: [person.lead2, person.event, person.basic, others['Ruth Stone'], others['Miriam Winter']],
    positions: [{ name: 'Door', needed: 2 }, { name: 'Coffee', needed: 1 }] })
  const service = await create('events', { community: church.id, title: 'Sunday service', startsAt: moment(next(0, later(today, -56)), '10:00'), endsAt: moment(next(0, later(today, -56)), '12:00'),
    timeZone: zone, visibility: 'public', recurrence: 'weekly', location: 'Main hall', servingTeams: [{ teams: [worship.id] }, { teams: [greeters.id] }] })
  await create('events', { community: church.id, title: 'Youth night', startsAt: moment(next(5, later(today, -28)), '18:30'), endsAt: moment(next(5, later(today, -28)), '20:30'), timeZone: zone, visibility: 'public', recurrence: 'weekly', location: 'Youth room' })
  await create('events', { community: church.id, title: 'Prayer meeting', startsAt: moment(next(3, later(today, -28)), '19:00'), endsAt: moment(next(3, later(today, -28)), '20:00'), timeZone: zone, visibility: 'members', recurrence: 'weekly', location: 'Room 2', description: 'Only members see this one: open it as a guest, and it is not there.' })
  await create('events', { community: church.id, title: 'Leaders’ planning', startsAt: moment(next(2, later(today, 7)), '19:00'), endsAt: moment(next(2, later(today, 7)), '20:30'), timeZone: zone, visibility: 'leaders', recurrence: 'none', location: 'Office', description: 'Only church leaders see this one.' })

  const place = (team: any, name: string) => { const found = team.positions.find((position: any) => position.name === name); return { team: team.id, positionId: String(found.id), position: name } }
  const sundays = [0, 1, 2, 3].map(week => later(next(0, later(today, 1)), week * 7))
  const schedule: Array<[number, any, string, number, string]> = [
    [0, worship, 'Guitar', person.lead1, 'accepted'], [0, worship, 'Piano', others['Julia Cole'], 'accepted'], [0, worship, 'Singer', person.basic, 'pending'], [0, worship, 'Sound', others['Tom Turner'], 'accepted'],
    [0, greeters, 'Door', person.lead2, 'accepted'], [0, greeters, 'Coffee', others['Ruth Stone'], 'declined'],
    [1, worship, 'Guitar', person.lead1, 'pending'], [1, worship, 'Singer', others['Paul Winter'], 'pending'], [1, greeters, 'Door', person.lead2, 'pending'], [1, greeters, 'Coffee', person.basic, 'pending'],
    [2, greeters, 'Door', person.event, 'pending'], [3, worship, 'Guitar', person.lead1, 'pending'],
  ]
  for (const [week, team, position, who, status] of schedule) {
    await create('serving-assignments', { community: church.id, event: service.id, date: sundays[week], ...place(team, position), person: who, status, requestedAt: new Date().toISOString(), ...(status === 'pending' ? {} : { respondedAt: new Date().toISOString() }) })
  }
  await create('home-groups', { community: church.id, name: 'North side', weekday: 'tuesday', audience: 'all', leaders: [person.lead2], description: 'Families and neighbors, with supper first.', showOnWebsite: true, active: true })
  await create('home-groups', { community: church.id, name: 'Students', weekday: 'thursday', audience: 'all', leaders: [person.lead1], description: 'For college students and young workers.', showOnWebsite: true, active: true })
}

/** A request to the server's own endpoint, as this person (or as a visitor). */
async function ask(method: string, path: string, body?: unknown, token?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'cf-connecting-ip': `seed-${letters(8)}` }
  if (token) headers.Authorization = `Community ${token}`
  const answer: Response = await handleEndpoints({ config, request: new Request(`${process.env.COMMUNITY_PUBLIC_URL}/api/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }) })
  const result: any = await answer.json().catch(() => ({}))
  if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(result).slice(0, 400)}`)
  return result
}

const ru = (label: string, extra: object = {}) => ({ translations: { ru: { label, ...extra } } })
const paymentMethods = [{ kind: 'stripe', handle: '', label: '' }, { kind: 'other', handle: 'Cash or check at church', label: 'In person' }]

async function camp() {
  const church = await find('communities', { slug: { equals: CHURCH.id } })
  const admin = await find('users', { email: { equals: PEOPLE.admin.email } })
  const token = randomBytes(32).toString('base64url')
  const session = await create('community-sessions', { user: admin.id, tokenHash: hashOpaqueToken(token), deviceId: `seed-${letters(20)}`, deviceName: 'Sandbox', platform: 'web', expiresAt: new Date(Date.now() + DAY).toISOString() })

  await payload.update({ collection: 'communities', id: church.id, overrideAccess: true, data: { givingEnabled: true, givingFunds: ['General', 'Missions', 'Building'] } })

  let monday = `${today.slice(0, 4)}-07-31`
  while (weekday(monday) !== 1) monday = later(monday, -1)
  if (monday < later(today, 45)) { monday = `${Number(today.slice(0, 4)) + 1}-07-31`; while (weekday(monday) !== 1) monday = later(monday, -1) }
  const event = await create('events', { community: church.id, title: 'Детский лагерь · Kids Camp', allDay: true, startsAt: moment(monday), endsAt: moment(later(monday, 5)), timeZone: zone, visibility: 'public', recurrence: 'none',
    location: 'Church campus', coverPreset: 'summer', description: 'Пять дней игр, поделок и библейских историй для детей 6–12 лет.\nFive days of games, crafts and Bible stories for ages 6 to 12.',
    organizers: [{ person: await personOf('event'), role: 'organizer' }],
    registration: { enabled: true, tools: ['teams', 'check-in', 'messages'], opensAt: null, closesAt: null, capacity: 40, waitlist: true, maxPartySize: 8, phone: 'required', priceCents: 15000, groupPricing: [80, 50], priceBy: null, currency: 'USD', paymentInstructions: '', paymentMethods,
      sections: [
        { id: 'parent', kind: 'about', title: 'Parent', showIf: null, translations: { ru: { title: 'Родитель' } } }, { id: 'children', kind: 'people', title: 'Children', showIf: null, translations: { ru: { title: 'Дети' } } },
        { id: 'safety', kind: 'custom', title: 'Safety and permission', showIf: null, translations: { ru: { title: 'Безопасность и согласие' } } }, { id: 'payment', kind: 'payment', title: '', showIf: null }],
      questions: [
        { id: 'name', section: 'children', label: 'Child’s full name', type: 'text', required: true, perPerson: true, ...ru('Имя и фамилия ребёнка') },
        { id: 'age', section: 'children', label: 'Age on the first day', type: 'number', required: true, perPerson: true, ...ru('Возраст в первый день') },
        { id: 'gender', section: 'children', label: 'Gender', type: 'choice', required: true, options: ['Boy', 'Girl'], perPerson: true, ...ru('Пол', { options: { Boy: 'Мальчик', Girl: 'Девочка' } }) },
        { id: 'allergies', section: 'children', label: 'Allergies', type: 'text', required: true, help: 'Food, medicine, insects. Write “None” if there are none.', perPerson: true, ...ru('Аллергии', { help: 'На еду, лекарства, насекомых. Напишите «Нет», если аллергий нет.' }) },
        { id: 'meds', section: 'children', label: 'Medications', type: 'paragraph', required: false, help: 'Name, dose and when to take it. Leave blank if there are none.', perPerson: true, ...ru('Лекарства', { help: 'Название, доза и когда принимать. Оставьте пустым, если лекарств нет.' }) },
        { id: 'emergency', section: 'safety', label: 'Emergency contact (name and phone)', type: 'text', required: true, help: 'Someone we can call if we can’t reach you.', perPerson: false, ...ru('Контакт на экстренный случай (имя и телефон)', { help: 'Кому позвонить, если мы не дозвонимся до вас.' }) },
        { id: 'pickup', section: 'safety', label: 'Who may pick up your children?', type: 'text', required: true, help: 'Full names, including your own. We hand children over only to these people.', perPerson: false, ...ru('Кто может забирать ваших детей?', { help: 'Имена и фамилии, включая ваши. Мы отдаём детей только этим людям.' }) },
        { id: 'permission', section: 'safety', label: 'I give permission for my children to take part, and to get emergency medical care if I can’t be reached', type: 'checkbox', required: true, perPerson: false, ...ru('Я разрешаю моим детям участвовать и получить неотложную медицинскую помощь, если со мной не удастся связаться') }],
      confirmationMessage: 'Thank you! We’ll send the packing list a week before camp.', language: 'en', translations: { ru: { confirmationMessage: 'Спасибо! За неделю до лагеря мы пришлём список вещей.' } } } })
  const retreatDay = next(6, later(today, 45))
  const retreat = await create('events', { community: church.id, title: 'Youth winter retreat', allDay: true, startsAt: moment(retreatDay), endsAt: moment(later(retreatDay, 3)), timeZone: zone, visibility: 'public', recurrence: 'none', location: 'Pine Lake Camp', coverPreset: 'winter', description: 'A weekend away for grades 7 to 12.',
    registration: { enabled: true, tools: ['check-in', 'messages'], checkIn: 'stay', capacity: 30, waitlist: true, maxPartySize: 1, phone: 'optional', priceCents: 9000, groupPricing: [], currency: 'USD', paymentInstructions: '', paymentMethods, language: 'en', confirmationMessage: '',
      sections: [{ id: 'about', kind: 'about', title: '', showIf: null }, { id: 'questions', kind: 'custom', title: '', showIf: null }, { id: 'payment', kind: 'payment', title: '', showIf: null }],
      questions: [{ id: 'shirt', section: 'questions', label: 'T-shirt size', type: 'choice', required: true, options: ['S', 'M', 'L', 'XL'], perPerson: false }] } })
  const gameDay = next(6, later(today, 3))
  const games = await create('events', { community: church.id, title: 'Family game night', startsAt: moment(gameDay, '18:00'), endsAt: moment(gameDay, '20:30'), timeZone: zone, visibility: 'public', recurrence: 'none', location: 'Fellowship hall', coverPreset: 'night', description: 'Board games and pizza. Free, but we have only so many chairs: after 18 people there is a waitlist.',
    registration: { enabled: true, capacity: 18, waitlist: true, maxPartySize: 6, phone: 'off', priceCents: null, groupPricing: [], currency: 'USD', paymentInstructions: '', paymentMethods: [], language: 'en', confirmationMessage: 'Bring your favorite game!', sections: [], questions: [] } })

  const leaders = { lead1: await personOf('lead1'), lead2: await personOf('lead2') }
  const team = (name: string, gender: string, ageFrom: number, ageTo: number, who: number[] = []) => ({ id: null, name, gender, ageFrom, ageTo, size: 8, leaders: who })
  await ask('PUT', `community/manage/events/${event.id}/teams`, {
    settings: { nameQuestion: 'name', genderQuestion: 'gender', ageQuestion: 'age', pickupQuestion: 'pickup', friendQuestion: null, siblingsTogether: true, leadersSee: ['@phone', 'allergies', 'meds', 'emergency'] },
    teams: [team('Boys 6–8', 'Boy', 6, 8), team('Girls 6–8', 'Girl', 6, 8, [leaders.lead2]), team('Boys 9–10', 'Boy', 9, 10, [leaders.lead1]), team('Girls 9–10', 'Girl', 9, 10), team('Boys 11–12', 'Boy', 11, 12, [leaders.lead1]), team('Girls 11–12', 'Girl', 11, 12)],
  }, token)

  let seat = 0
  /** One sign-up through the public form, then its time and payment as they would have become. */
  const signUp = async (to: any, body: any, paid: string | null, hoursAgo: number) => {
    const answer = await ask('POST', `community/calendar/events/${to.id}/registration`, { website: '', language: 'en', ...body, email: emailOf(body.name) })
    const id = Number(/(\d+)$/.exec(answer.reference)![1])
    const when = new Date(Date.now() - hoursAgo * 3_600_000).toISOString(), intent = paid === 'card' ? `pi_test_${letters(20)}` : null
    await database.query('UPDATE event_registrations SET created_at = $2, updated_at = $2, paid = $3, paid_note = $4, stripe_payment_intent_id = $5, stripe_checkout_id = NULL WHERE id = $1',
      [id, when, Boolean(paid), paid === 'card' ? 'Paid online (Stripe)' : paid === 'check' ? 'Check at church' : null, intent])
    const amount = Number((await database.query('SELECT amount_due_cents AS amount FROM event_registrations WHERE id = $1', [id])).rows[0].amount)
    if (intent) await remember('payment', intent, new Date(Date.parse(when) + 180_000).toISOString(), { amount, refunded: 0, currency: 'usd', description: `Sign-up ${answer.reference}: ${to.title}`, name: body.name, email: emailOf(body.name), method: 'card', last4: '4242', status: 'succeeded', metadata: { kind: 'registration', registrationId: String(id) } })
  }
  for (const [index, [name, language, paid, contact, ...children]] of (CAMP_FAMILIES as any[]).entries()) {
    await signUp(event, { name, language, phone: phoneOf(10 + seat++), partySize: children.length,
      answers: { emergency: `${contact}, ${phoneOf(40 + index)}`, pickup: `${name}, ${contact}`, permission: true },
      people: children.map(([child, age, gender, allergies = 'None', meds = '']: any[]) => ({ name: child, age, gender, allergies, meds })) }, paid, (CAMP_FAMILIES.length - index) * 11)
  }
  for (const [index, [name, paid, shirt]] of (RETREAT_PEOPLE as any[]).entries()) await signUp(retreat, { name, partySize: 1, answers: { shirt }, people: [] }, paid, (6 - index) * 13)
  for (const [index, [name, partySize]] of (GAME_NIGHT as any[]).entries()) await signUp(games, { name, partySize, answers: {}, people: [] }, null, (7 - index) * 9)
  await ask('GET', `community/manage/events/${event.id}/teams`, undefined, token)

  const gifts: Array<[string, number, string, number]> = [['Ruth Stone', 10000, 'General', 9], ['Paul Winter', 25000, 'Missions', 6], ['Omar Field', 5000, 'General', 2]]
  for (const [name, amountCents, fund, days] of gifts) {
    const intent = `pi_test_${letters(20)}`, when = new Date(Date.now() - days * DAY).toISOString()
    await create('gifts', { community: church.id, donorName: name, email: emailOf(name), amountCents, currency: 'USD', frequency: 'one-time', fund, status: 'paid', mode: 'test', stripeCheckoutId: `cs_test_${letters(24)}`, stripePaymentIntentId: intent, paidAt: when })
    await remember('payment', intent, when, { amount: amountCents, refunded: 0, currency: 'usd', description: `Gift to ${CHURCH.name} · ${fund}`, name, email: emailOf(name), method: 'card', last4: '4242', status: 'succeeded', metadata: { kind: 'gift', fund } })
  }
  await payload.delete({ collection: 'community-sessions', id: session.id, overrideAccess: true })
  await database.query('DELETE FROM community_auth_rate_limits')
}

if (step === 'people') await people()
else if (step === 'base') await base()
else if (step === 'camp') await camp()
else throw new Error('Say which part: people, base or camp.')
await database.end()
console.log(`seeded ${step}`)
process.exit(0)
