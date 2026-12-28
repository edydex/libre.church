// Turns a successful request into a line for "What happened": who did what, in plain words. Requests
// not listed here still get a general line, so new features show up without being added.
import { money } from './stripe.mjs'

const people = count => `${count} ${Number(count) === 1 ? 'person' : 'people'}`
const quote = text => text ? `“${text}”` : ''
const NAMES = { events: 'event', songs: 'song', people: 'person', teams: 'team', communities: 'church settings', media: 'picture', 'home-groups': 'home group', 'reading-plans': 'reading plan', sermons: 'sermon', households: 'household', memberships: 'membership', 'event-files': 'event file', 'serving-date-teams': 'teams for a date' }

/** Requests that only read, or that nobody would call something that happened. */
const SILENT = [/^\/api\/community\/(me|my-teams|manage\/form-preview|serving\/(me|lead|service|link)|auth\/reverify|registrations\/lookup|giving\/checkout|registrations\/pay)$/, /^\/api\/workspace\//, /^\/api\/users\/(refresh-token|init|me)/, /^\/api\/payload-/, /^\/api\/[a-z-]+\/access/, /\/form-state/, /^\/api\/community\/sync/, /^\/api\/graphql/, /^\/api\/community\/stripe\/webhook/]

const RULES = [
  ['POST', /^\/api\/community\/calendar\/events\/(\d+)\/registration$/, async ([, id], sent, got, look) =>
    `signed up ${people(got.partySize)} for ${await look.event(id)}${got.status === 'waitlisted' ? ' (waitlist)' : ''}`],
  ['POST', /^\/api\/community\/calendar\/events\/(\d+)\/registrations$/, async ([, id], sent, got, look) => `added ${sent.name || 'someone'} to ${await look.event(id)} by hand`],
  ['POST', /^\/api\/community\/registrations\/cancel$/, async (_, sent, got) => `canceled the sign-up of ${got.name} for ${got.event?.title}`],
  ['PATCH', /^\/api\/(?:community\/(?:manage\/)?registrations|event-registrations)\/(\d+)$/, async ([, id], sent, got, look) => {
    const who = await look.registration(id)
    if (sent.paid === true) return `marked ${who} as paid${sent.paidNote ? ` (${sent.paidNote})` : ''}`
    if (sent.paid === false) return `marked ${who} as not paid`
    if (sent.status) return `${{ cancelled: 'canceled', confirmed: 'confirmed', waitlisted: 'moved to the waitlist:' }[sent.status] ?? 'changed'} ${who}`
    return `corrected the sign-up of ${who}`
  }],
  ['DELETE', /^\/api\/event-registrations\/\d+$/, async () => 'deleted a sign-up'],
  ['POST', /^\/api\/community\/manage\/events$/, async (_, sent, got) => `added the event ${quote(sent.title ?? got.event?.title)}`],
  ['PATCH', /^\/api\/community\/manage\/events\/(\d+)$/, async ([, id], sent, got, look) => sent.form ? `saved the sign-up form of ${await look.event(id)}` : `changed the event ${await look.event(id)}`],
  ['PUT', /^\/api\/community\/manage\/events\/(\d+)\/teams$/, async ([, id], sent, got, look) => `saved ${sent.teams?.length ?? ''} teams for ${await look.event(id)}`.replace(/\s+/g, ' ')],
  ['POST', /^\/api\/community\/manage\/events\/(\d+)\/teams\/place$/, async (_, sent, got, look) =>
    `${Number(sent.team) ? `moved ${await look.child(sent.registration, sent.person)} to ${await look.team(sent.team)}` : sent.team === 'none' ? `took ${await look.child(sent.registration, sent.person)} out of the teams` : `let ${await look.child(sent.registration, sent.person)} be placed automatically`}`],
  ['POST', /^\/api\/community\/manage\/events\/(\d+)\/teams\/again$/, async ([, id], sent, got, look) => `placed everyone in teams again for ${await look.event(id)}`],
  ['POST', /^\/api\/community\/events\/(\d+)\/check-in$/, async (_, sent, got, look) => {
    const child = await look.child(sent.registration, sent.person)
    return sent.action === 'in' ? `checked in ${child}` : sent.action === 'out' ? `noted that ${child} was picked up${sent.pickedUpBy ? ` by ${sent.pickedUpBy}` : ''}` : `undid the check-in of ${child}`
  }],
  ['POST', /^\/api\/community\/events\/(\d+)\/messages$/, async (_, sent) => `emailed families: ${quote(sent.subject)}`],
  ['PUT', /^\/api\/community\/people\/(\d+)\/access$/, async ([, id], sent, got, look) => `changed what ${await look.person(id)} may do`],
  ['POST', /^\/api\/community\/(?:people\/\d+\/)?invite$/, async (_, sent) => `invited ${sent.email || 'someone'}`],
  ['PUT', /^\/api\/community\/stripe\/connection$/, async (_, sent, got) => 'givingEnabled' in sent && !('apiKey' in sent) ? `turned online giving ${sent.givingEnabled ? 'on' : 'off'}` : got.connected ? 'connected Stripe' : 'saved a Stripe setting'],
  ['DELETE', /^\/api\/community\/stripe\/connection$/, async () => 'disconnected Stripe'],
  ['POST', /^\/api\/community\/serving\/respond$/, async (_, sent) => /declin/.test(JSON.stringify(sent)) ? 'can’t serve on a date' : 'will serve'],
  ['POST', /^\/api\/community\/serving\/send$/, async () => 'sent serving requests'],
  ['POST', /^\/api\/community\/serving\/(?:lead\/)?(.+)$/, async ([, what]) => `updated the serving schedule${/block|away/.test(what) ? ' (dates away)' : ''}`],
  ['POST', /^\/api\/community\/auth\/magic-link$/, async (_, sent) => `asked for a sign-in link for ${sent.email}`],
  ['POST', /^\/api\/community\/auth\/session$/, async (_, sent, got) => got.member ? `signed in as ${got.member.displayName || got.member.email}` : null],
  ['POST', /^\/api\/(?:community\/auth|users)\/logout$/, async () => 'signed out'],
  ['POST', /^\/api\/users\/login$/, async () => 'signed in to the workspace'],
]

export async function describe({ method, path, sent, got }, look) {
  if (SILENT.some(pattern => pattern.test(path))) return null
  for (const [verb, pattern, words] of RULES) {
    const match = verb === method && pattern.exec(path)
    if (match) return words(match, sent ?? {}, got ?? {}, look)
  }
  const plain = /^\/api\/([a-z-]+)(?:\/(\d+))?$/.exec(path)
  if (plain) {
    const doc = got?.doc ?? {}, kind = NAMES[plain[1]] ?? plain[1].replace(/-/g, ' ')
    if (doc._status === 'draft' && !doc.title) return null
    return `${{ POST: 'added', PATCH: 'changed', DELETE: 'deleted' }[method] ?? 'changed'} ${/s$/.test(kind) ? 'the' : 'the'} ${kind} ${quote(doc.title || doc.fullName || doc.name || doc.alt)}`.trim()
  }
  return path.startsWith('/api/community/') ? 'changed something in the church' : null
}

/** Names for the lines above, straight from the database. */
export function lookUp(query) {
  const one = async (sql, values, fallback) => { try { return Object.values((await query(sql, values)).rows[0] ?? {})[0] || fallback } catch { return fallback } }
  return {
    event: id => one('SELECT title FROM events WHERE id = $1', [Number(id)], 'an event').then(title => title === 'an event' ? title : quote(title)),
    registration: id => one('SELECT name FROM event_registrations WHERE id = $1', [Number(id)], 'a sign-up'),
    team: id => one('SELECT name FROM event_teams WHERE id = $1', [Number(id)], 'a team'),
    person: id => one('SELECT full_name FROM people WHERE id = $1', [Number(id)], 'someone'),
    /** A child: the first thing the parent wrote about them, which is their name on every form we make. */
    child: (registration, person) => one(`SELECT COALESCE(people->($2::int)->'answers'->0->>'value', name) FROM event_registrations WHERE id = $1`, [Number(registration), Number(person) || 0], 'someone'),
  }
}

export const paidLine = ({ session, payment }) => {
  const what = session.lines[0].name, amount = money(payment.amount, payment.currency)
  return session.metadata?.kind === 'gift' ? `gave ${amount}${session.metadata.fund ? ` to ${session.metadata.fund}` : ''}${payment.monthly ? ' every month' : ''}`
    : `paid ${amount} ${payment.method === 'bank' ? 'from a bank account (on its way)' : 'by card'} for “${what}”`
}
