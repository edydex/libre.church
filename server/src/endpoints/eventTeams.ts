// Teams at an event, from the church app. Organizers make the teams, choose their leaders and what
// leaders may see; everyone who signs up is placed by gender and age. A team's leaders see their own
// team's people (only what the organizers chose), check them in and out, and write to their parents.
// What each person may see is decided here: the app is never sent more than it may show.
import { sql } from 'drizzle-orm'
import { headersWithCors, type Endpoint, type PayloadRequest } from 'payload'
import { consumePersistentRateLimit } from '@/lib/authRateLimit'
import { communityRequestAccess } from '@/lib/communityMemberRequest'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { deliverEventMessage, type MessageRecipient } from '@/lib/eventMessageEmail'
import { eventAbilities } from '@/lib/eventOrganizers'
import { peoplePages } from '@/lib/eventPages'
import { asksForPayment, eventTools, formatMoney, registrationReference, storedRegistrationSettings, type FormTool, type RegistrationSettings } from '@/lib/eventRegistration'
import { registrationEmailEnabled } from '@/lib/eventRegistrationEmail'
import { ledEventTeams, upcomingLedTeams } from '@/lib/eventTeamAccess'
import {
  CONTACT_PHONE, eventDays, leaderDetails, madeUpAddress, normalizeTeams, normalizeTeamSettings, noTeamReason, participantKey, participants, pickupNames, placeEveryone,
  TeamError, type EventTeam, type Participant, type Placement, type SignupRow, type TeamSettings,
} from '@/lib/eventTeams'
import { transactionDatabase, withSyncTransaction } from '@/lib/syncDatabase'
import { canonicalTimeZone, localDate, validDate } from '../../packages/calendar-core/index.js'
import { churchPeople } from './eventManage'

class TeamsError extends Error {
  constructor(readonly status: number, message: string, readonly field?: string) { super(message) }
}

function json(req: PayloadRequest, body: unknown, status = 200) {
  const headers = headersWithCors({ req, headers: new Headers({ 'Cache-Control': 'private, no-store', Vary: 'Authorization, Cookie', 'X-Content-Type-Options': 'nosniff' }) })
  return Response.json(body, { status, headers })
}
function failure(req: PayloadRequest, error: unknown, what: string) {
  if (error instanceof TeamsError) return json(req, { error: error.message, field: error.field }, error.status)
  if (error instanceof TeamError) return json(req, { error: error.message, field: error.field }, 400)
  req.payload.logger.error({ err: error }, what)
  return json(req, { error: 'Something went wrong. Please try again.' }, 500)
}
async function readBody(req: PayloadRequest): Promise<Record<string, unknown>> {
  try {
    const value = typeof req.json === 'function' ? await req.json() : null
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  } catch { return {} }
}
const query = (req: PayloadRequest, name: string) => new URL(req.url || '/', 'http://localhost').searchParams.get(name)
const rowsOf = async (req: PayloadRequest, statement: unknown) => (await transactionDatabase(req).execute(statement)).rows ?? []

async function signedIn(req: PayloadRequest) {
  const communityId = await getConfiguredCommunityId(req.payload)
  if (!communityId) throw new TeamsError(503, 'Church settings are unavailable.')
  const access = await communityRequestAccess(req.payload, req.headers, communityId)
  if (!access.user) throw new TeamsError(401, 'Sign in first.')
  if (!access.authenticated) throw new TeamsError(403, 'Your account is not part of this church yet.')
  return { communityId, access, user: access.user as { id: number; email?: string | null; displayName?: string | null } }
}

/** The event, and what this person may do with its people: everything, their own teams, or nothing (refused). */
async function openEvent(req: PayloadRequest) {
  const signed = await signedIn(req)
  const id = String(req.routeParams?.id ?? '')
  if (!/^\d+$/.test(id)) throw new TeamsError(404, 'Choose a valid event.')
  const event = (await req.payload.find({ collection: 'events', depth: 0, limit: 1, overrideAccess: true, req,
    where: { and: [{ id: { equals: id } }, { community: { equals: signed.communityId } }] } })).docs[0] as Record<string, any> | undefined
  if (!event) throw new TeamsError(404, 'This event was not found.')
  const abilities = await eventAbilities(req.payload, signed.access, event.id, req)
  const tools = eventTools(event)
  // Teams turned off in Form settings: they are kept, and nobody leads one meanwhile.
  const leads = tools.includes('teams') ? await ledEventTeams(req.payload, signed.user.id, event.id) : []
  if (!abilities.signups && !leads.length) throw new TeamsError(403, 'Only this event’s organizers and team leaders can see this.')
  const zone = canonicalTimeZone(event.timeZone) || 'UTC'
  // A whole-day event ends at the midnight after its last day; any other, at the minute it ends.
  const last = event.endsAt ? localDate(new Date(Date.parse(event.endsAt) - 1).toISOString(), zone) : localDate(event.startsAt, zone)
  return { ...signed, event, abilities, leads, tools, form: storedRegistrationSettings(event.registration), days: eventDays(localDate(event.startsAt, zone), last), zone }
}
type Opened = Awaited<ReturnType<typeof openEvent>>

function organizer(opened: Opened) {
  if (!opened.abilities.signups) throw new TeamsError(403, 'Only this event’s organizers can do this.')
}
/** Making teams and naming leaders opens sign-ups to people, so it takes the same right as choosing organizers. */
function setsUp(opened: Opened) {
  if (!opened.abilities.organizers) throw new TeamsError(403, 'Only administrators, people with “All sign-ups” and this event’s organizers set up its teams.')
}

const TOOL_NAMES: Record<FormTool, string> = { teams: 'Teams are', 'check-in': 'Check-in is', messages: 'Messages are' }
/** Teams, Check-in and Messages each work while the event uses them. */
function uses(opened: Opened, tool: FormTool) {
  if (!opened.tools.includes(tool)) throw new TeamsError(404, `${TOOL_NAMES[tool]} not turned on for this event.${opened.abilities.edit ? ' Turn it on in Form settings.' : ''}`)
}
/** The pages this person can go between. Whoever reads this has people to see, so the event has sign-ups. */
const pagesOf = (opened: Opened) => peoplePages(opened.event, true, opened.abilities.signups)

type State = {
  settings: TeamSettings; teams: EventTeam[]; leaders: Map<number, number[]>; placements: Placement[]
  rows: Map<number, SignupRow & { language?: string | null; amountDueCents?: number | null }>; people: Participant[]
}

async function readState(req: PayloadRequest, opened: Opened): Promise<State> {
  const event = Number(opened.event.id)
  const stored = (await rowsOf(req, sql`SELECT "settings" FROM "event_team_settings" WHERE "event_id" = ${event}`))[0]?.settings
  const settings = normalizeTeamSettings(stored, opened.form)
  const nullable = (value: unknown) => value === null || value === undefined ? null : Number(value)
  const teams = !opened.tools.includes('teams') ? [] : (await rowsOf(req, sql`SELECT * FROM "event_teams" WHERE "event_id" = ${event} ORDER BY "position", "id"`)).map(row => ({
    id: Number(row.id), name: String(row.name), gender: row.gender === null ? null : String(row.gender), ageFrom: nullable(row.age_from), ageTo: nullable(row.age_to), size: nullable(row.size) }))
  const leaders = new Map<number, number[]>()
  for (const row of await rowsOf(req, sql`SELECT l."team_id", l."person_id" FROM "event_team_leaders" l JOIN "event_teams" t ON t."id" = l."team_id" WHERE t."event_id" = ${event} ORDER BY l."person_id"`)) {
    leaders.set(Number(row.team_id), [...(leaders.get(Number(row.team_id)) ?? []), Number(row.person_id)])
  }
  const placements = (await rowsOf(req, sql`SELECT m.* FROM "event_team_members" m JOIN "event_registrations" r ON r."id" = m."registration_id" WHERE r."event_id" = ${event}`)).map(row => ({
    registration: Number(row.registration_id), person: Number(row.person_index), team: nullable(row.team_id), byHand: row.by_hand === true }))
  const found = await req.payload.find({ collection: 'event-registrations', depth: 0, limit: 5000, pagination: false, overrideAccess: true, req,
    sort: ['createdAt', 'id'], where: { event: { equals: event } } })
  const list = found.docs as unknown as Array<SignupRow & { language?: string | null; amountDueCents?: number | null }>
  return { settings, teams, leaders, placements, rows: new Map(list.map(row => [Number(row.id), row])), people: participants(opened.form, settings, list) }
}

const lockEvent = (req: PayloadRequest, opened: Opened) => transactionDatabase(req).execute(sql`SELECT "id" FROM "events" WHERE "id" = ${Number(opened.event.id)} FOR UPDATE`)

/**
 * The teams with everyone in place. Placing happens here, whenever the teams are looked at, so it
 * makes no difference how a sign-up came or changed (the form, an organizer, Zeffy, the workspace).
 */
async function settled(req: PayloadRequest, opened: Opened): Promise<State> {
  const work = async () => {
    const state = await readState(req, opened)
    if (!state.teams.length) return { state, changed: [] as Placement[] }
    const before = new Map(state.placements.map(item => [participantKey(item), item]))
    const placements = placeEveryone(state.teams, state.people, state.placements, state.settings)
    return { state: { ...state, placements }, changed: placements.filter(item => (before.get(participantKey(item))?.team ?? null) !== item.team) }
  }
  const first = await work()
  if (!first.changed.length) return first.state
  // Someone new to place: once more with the event locked, so two people looking at once agree.
  return withSyncTransaction(req, async () => {
    await lockEvent(req, opened)
    const { state, changed } = await work()
    for (let at = 0; at < changed.length; at += 200) {
      const values = sql.join(changed.slice(at, at + 200).map(item => sql`(${item.registration}, ${item.person}, ${item.team}::integer, ${item.byHand})`), sql`, `)
      await transactionDatabase(req).execute(sql`INSERT INTO "event_team_members" ("registration_id", "person_index", "team_id", "by_hand") VALUES ${values}
        ON CONFLICT ("registration_id", "person_index") DO UPDATE SET "team_id" = EXCLUDED."team_id", "by_hand" = EXCLUDED."by_hand"`)
    }
    return state
  })
}

const teamOf = (state: State) => new Map(state.placements.map(item => [participantKey(item), item]))
const seat = (person: Participant) => ({ registration: person.registration, person: person.person, name: person.name, age: person.age, gender: person.gender })

/** Everything the organizers' Teams screen shows. */
async function organizerView(req: PayloadRequest, opened: Opened, state: State) {
  const placed = teamOf(state)
  const listed = await churchPeople(req, opened.communityId)
  const cards = new Map(listed.map(person => [Number(person.id), person]))
  return {
    event: { id: opened.event.id, title: opened.event.title }, pages: pagesOf(opened), canSetUp: opened.abilities.organizers, takesSignups: Boolean(opened.form),
    settings: state.settings,
    questions: (opened.form?.questions ?? []).map(({ id, label, type, options, perPerson }) => ({ id, label, type, options, perPerson })),
    teams: state.teams.map(team => ({ ...team, leaders: (state.leaders.get(team.id) ?? []).flatMap(id => cards.get(id) ?? []),
      members: state.people.filter(person => placed.get(participantKey(person))?.team === team.id)
        .map(person => ({ ...seat(person), signedUpBy: person.signedUpBy, friend: person.friend, byHand: Boolean(placed.get(participantKey(person))?.byHand) })) })),
    waiting: state.teams.length ? state.people.filter(person => (placed.get(participantKey(person))?.team ?? null) === null)
      .map(person => ({ ...seat(person), signedUpBy: person.signedUpBy, friend: person.friend, reason: noTeamReason(state.teams, person, placed.get(participantKey(person))) })) : [],
    coming: state.people.length,
    // Making teams from the ages of those who signed up.
    ages: state.people.flatMap(person => person.age ?? []),
    people: opened.abilities.organizers ? listed : [],
  }
}

/** The teams this person may look at here: theirs, or (an organizer previewing) the one asked for. */
function visibleTeams(opened: Opened, state: State, asked: string | null) {
  if (asked !== null) {
    const id = Number(asked)
    const team = state.teams.find(item => item.id === id)
    // Not theirs and not there look the same.
    if (!team || (!opened.abilities.signups && !opened.leads.includes(id))) throw new TeamsError(404, 'This team was not found.')
    return [team]
  }
  const own = state.teams.filter(team => opened.leads.includes(team.id))
  if (!own.length) throw new TeamsError(404, 'You don’t lead a team at this event.')
  return own
}

function checkInDay(opened: Opened, asked: unknown) {
  if (asked !== null && asked !== undefined && asked !== '') {
    if (!validDate(asked) || !opened.days.includes(String(asked))) throw new TeamsError(400, 'Choose one of the event’s days.', 'day')
    return String(asked)
  }
  // Today; before the event its first day, and after it the last.
  const today = localDate(new Date().toISOString(), opened.zone), last = opened.days.at(-1)!
  return opened.days.includes(today) ? today : today > last ? last : opened.days[0]
}

/** People this person checks in: everyone for organizers, their own teams for leaders. */
function checkInPeople(opened: Opened, state: State) {
  const placed = teamOf(state)
  return state.people.map(person => ({ person, team: placed.get(participantKey(person))?.team ?? null }))
    .filter(({ team }) => opened.abilities.signups || (team !== null && opened.leads.includes(team)))
}

/** Where people stay overnight, one check-in lasts until the pickup; otherwise each day starts over. */
const staysOvernight = (opened: Opened) => opened.form?.checkIn === 'stay' && opened.days.length > 1

/** Each person's check-in that counts on this day: that day's own, or (overnight) the last one up to it. */
const checkInsOn = async (req: PayloadRequest, opened: Opened, day: string, person?: { registration: number; person: number }) =>
  (await rowsOf(req, sql`SELECT DISTINCT ON (c."registration_id", c."person_index") c.*, c."day"::text AS "in_day", coalesce(c."out_day", c."day")::text AS "left_day"
    FROM "event_check_ins" c JOIN "event_registrations" r ON r."id" = c."registration_id"
    WHERE r."event_id" = ${Number(opened.event.id)} AND ${staysOvernight(opened) ? sql`c."day" <= ${day}::date` : sql`c."day" = ${day}::date`}
      ${person ? sql`AND c."registration_id" = ${person.registration} AND c."person_index" = ${person.person}` : sql``}
    ORDER BY c."registration_id", c."person_index", c."day" DESC`))

/** Someone's mark on this day. `leftOn`: they were here, and were picked up on that later day. */
function checkInState(row: Record<string, unknown> | undefined, day: string, stays: boolean) {
  if (!row) return null
  const left = row.out_at ? String(row.left_day) : null
  if (stays && left && left < day) return null
  const later = stays && left !== null && left > day
  return {
    day: String(row.in_day), inAt: new Date(row.in_at as string).toISOString(), inBy: String(row.in_by), leftOn: later ? left : null,
    outAt: row.out_at && !later ? new Date(row.out_at as string).toISOString() : null, outBy: row.out_by && !later ? String(row.out_by) : null,
    outDay: later ? null : left, pickedUpBy: row.picked_up_by && !later ? String(row.picked_up_by) : null }
}

const senderName = async (req: PayloadRequest, opened: Opened) => {
  const person = (await req.payload.find({ collection: 'people', depth: 0, limit: 1, overrideAccess: true, req,
    where: { and: [{ community: { equals: opened.communityId } }, { user: { equals: opened.user.id } }] } })).docs[0] as { fullName?: string | null } | undefined
  return String(person?.fullName || opened.user.displayName || 'Your church').trim().slice(0, 200)
}

type Audience = { kind: 'all' | 'team' | 'unpaid' | 'waitlist'; team: number | null; name: string; recipients: MessageRecipient[] }

/** Whom this person may write to: a leader, their own teams' families; an organizer, also everyone, the unpaid and the waitlist. */
function audiences(opened: Opened, state: State): Audience[] {
  const rows = [...state.rows.values()]
  const currency = opened.form?.currency || 'USD'
  const families = (list: typeof rows, due = false) => {
    const seen = new Set<string>()
    return list.flatMap((row): MessageRecipient[] => {
      const email = String(row.email || '').trim().toLowerCase()
      // One copy to a parent who signed up twice, unless each copy says what that sign-up owes.
      const key = due ? `${email}:${row.id}` : email
      if (!email || seen.has(key)) return []
      seen.add(key)
      return [{ email, language: row.language || 'en', due: due && Number(row.amountDueCents) > 0
        ? { amount: formatMoney(Number(row.amountDueCents), currency), reference: registrationReference(row.id) } : null }]
    })
  }
  const placed = teamOf(state)
  const inTeam = (team: number) => new Set(state.people.filter(person => placed.get(participantKey(person))?.team === team).map(person => person.registration))
  const teams = state.teams.filter(team => opened.abilities.signups || opened.leads.includes(team.id)).map((team): Audience => {
    const ids = inTeam(team.id)
    return { kind: 'team', team: team.id, name: team.name, recipients: families(rows.filter(row => ids.has(Number(row.id)))) }
  })
  if (!opened.abilities.signups) return teams
  const confirmed = rows.filter(row => row.status === 'confirmed')
  const unpaid = confirmed.filter(row => !row.paid && asksForPayment(opened.form as RegistrationSettings | null, row))
  const waiting = rows.filter(row => row.status === 'waitlisted')
  return [
    { kind: 'all', team: null, name: 'Everyone signed up', recipients: families(confirmed) },
    ...(unpaid.length ? [{ kind: 'unpaid' as const, team: null, name: 'Not paid yet', recipients: families(unpaid, true) }] : []),
    ...(waiting.length ? [{ kind: 'waitlist' as const, team: null, name: 'Waitlist', recipients: families(waiting) }] : []),
    ...teams,
  ]
}

async function messagesView(req: PayloadRequest, opened: Opened, state: State) {
  const sent = await rowsOf(req, sql`SELECT * FROM "event_messages" WHERE "event_id" = ${Number(opened.event.id)} ORDER BY "created_at" DESC, "id" DESC LIMIT 100`)
  return {
    event: { id: opened.event.id, title: opened.event.title }, pages: pagesOf(opened), all: opened.abilities.signups, emailEnabled: registrationEmailEnabled(), replyTo: opened.user.email || null,
    audiences: audiences(opened, state).map(({ kind, team, name, recipients }) => ({ kind, team, name, families: recipients.length,
      madeUp: recipients.filter(to => madeUpAddress(to.email)).length })),
    // Leaders see what was written to their own teams.
    messages: sent.filter(row => opened.abilities.signups || (row.team_id !== null && opened.leads.includes(Number(row.team_id)))).map(row => ({
      id: Number(row.id), to: String(row.audience_name), subject: String(row.subject), body: String(row.body), from: String(row.sender_name),
      total: Number(row.total), sent: Number(row.sent), failed: Number(row.failed), finished: Boolean(row.finished_at), createdAt: new Date(row.created_at as string).toISOString() })),
  }
}

const endpoint = (path: string, method: 'get' | 'put' | 'post', what: string, run: (req: PayloadRequest) => Promise<Response>): Endpoint =>
  ({ path, method, handler: async req => { try { return await run(req) } catch (error) { return failure(req, error, what) } } })

export const eventTeamEndpoints: Endpoint[] = [
  // Organizers: the teams, who is in them, and who could not be placed.
  endpoint('/community/manage/events/:id/teams', 'get', 'Opening teams failed', async req => {
    const opened = await openEvent(req)
    organizer(opened)
    uses(opened, 'teams')
    return json(req, await organizerView(req, opened, await settled(req, opened)))
  }),

  endpoint('/community/manage/events/:id/teams', 'put', 'Saving teams failed', async req => {
    const opened = await openEvent(req)
    setsUp(opened)
    uses(opened, 'teams')
    const body = await readBody(req)
    const settings = normalizeTeamSettings(body.settings, opened.form)
    const genders = opened.form?.questions.find(question => question.id === settings.genderQuestion)?.options ?? []
    const teams = normalizeTeams(body.teams, genders)
    const leaders = [...new Set(teams.flatMap(team => team.leaders))]
    if (leaders.length) {
      const known = new Set((await churchPeople(req, opened.communityId)).map(person => Number(person.id)))
      if (leaders.some(id => !known.has(id))) throw new TeamsError(400, 'Choose team leaders from your church’s people who have an account.')
    }
    const event = Number(opened.event.id)
    await withSyncTransaction(req, async () => {
      await lockEvent(req, opened)
      const db = transactionDatabase(req)
      await db.execute(sql`INSERT INTO "event_team_settings" ("event_id", "settings") VALUES (${event}, ${JSON.stringify(settings)}::jsonb)
        ON CONFLICT ("event_id") DO UPDATE SET "settings" = EXCLUDED."settings", "updated_at" = now()`)
      const existing = new Set((await rowsOf(req, sql`SELECT "id" FROM "event_teams" WHERE "event_id" = ${event}`)).map(row => Number(row.id)))
      const kept = new Set(teams.flatMap(team => team.id !== null && existing.has(team.id) ? [team.id] : []))
      for (const id of existing) if (!kept.has(id)) await db.execute(sql`DELETE FROM "event_teams" WHERE "id" = ${id} AND "event_id" = ${event}`)
      for (const [position, team] of teams.entries()) {
        let id = team.id !== null && kept.has(team.id) ? team.id : null
        if (id !== null) await db.execute(sql`UPDATE "event_teams" SET "name" = ${team.name}, "gender" = ${team.gender}, "age_from" = ${team.ageFrom}, "age_to" = ${team.ageTo},
          "size" = ${team.size}, "position" = ${position} WHERE "id" = ${id} AND "event_id" = ${event}`)
        else id = Number((await rowsOf(req, sql`INSERT INTO "event_teams" ("event_id", "name", "gender", "age_from", "age_to", "size", "position")
          VALUES (${event}, ${team.name}, ${team.gender}, ${team.ageFrom}, ${team.ageTo}, ${team.size}, ${position}) RETURNING "id"`))[0].id)
        await db.execute(sql`DELETE FROM "event_team_leaders" WHERE "team_id" = ${id}`)
        for (const person of team.leaders) await db.execute(sql`INSERT INTO "event_team_leaders" ("team_id", "person_id") VALUES (${id}, ${person})`)
      }
    })
    return json(req, await organizerView(req, opened, await settled(req, opened)))
  }),

  // Put someone in a team by hand, leave them out ("none"), or let them be placed again ("auto").
  endpoint('/community/manage/events/:id/teams/place', 'post', 'Moving someone failed', async req => {
    const opened = await openEvent(req)
    organizer(opened)
    uses(opened, 'teams')
    const body = await readBody(req)
    const state = await settled(req, opened)
    const person = state.people.find(item => item.registration === Number(body.registration) && item.person === Number(body.person))
    if (!person) throw new TeamsError(404, 'This person is no longer signed up.')
    const team = body.team === 'auto' || body.team === 'none' ? null : Number(body.team)
    if (team !== null && !state.teams.some(item => item.id === team)) throw new TeamsError(404, 'This team was not found.')
    const db = transactionDatabase(req)
    if (body.team === 'auto') await db.execute(sql`DELETE FROM "event_team_members" WHERE "registration_id" = ${person.registration} AND "person_index" = ${person.person}`)
    else await db.execute(sql`INSERT INTO "event_team_members" ("registration_id", "person_index", "team_id", "by_hand") VALUES (${person.registration}, ${person.person}, ${team}::integer, true)
      ON CONFLICT ("registration_id", "person_index") DO UPDATE SET "team_id" = EXCLUDED."team_id", "by_hand" = true`)
    return json(req, await organizerView(req, opened, await settled(req, opened)))
  }),

  // Even the teams out again. People placed by hand stay.
  endpoint('/community/manage/events/:id/teams/again', 'post', 'Placing everyone again failed', async req => {
    const opened = await openEvent(req)
    organizer(opened)
    uses(opened, 'teams')
    await transactionDatabase(req).execute(sql`DELETE FROM "event_team_members" m USING "event_registrations" r
      WHERE r."id" = m."registration_id" AND r."event_id" = ${Number(opened.event.id)} AND m."by_hand" = false`)
    return json(req, await organizerView(req, opened, await settled(req, opened)))
  }),

  // A leader's own team. An organizer sees any team exactly as its leaders do (?team=…).
  endpoint('/community/events/:id/my-teams', 'get', 'Opening a team failed', async req => {
    const opened = await openEvent(req)
    uses(opened, 'teams')
    const state = await settled(req, opened)
    const asked = query(req, 'team')
    const teams = visibleTeams(opened, state, asked)
    const placed = teamOf(state)
    const cards = new Map((await churchPeople(req, opened.communityId)).map(person => [Number(person.id), person]))
    return json(req, {
      event: { id: opened.event.id, title: opened.event.title }, pages: peoplePages(opened.event, true, false), preview: teams.some(team => !opened.leads.includes(team.id)),
      teams: teams.map(team => ({ id: team.id, name: team.name, gender: team.gender, ageFrom: team.ageFrom, ageTo: team.ageTo,
        leaders: (state.leaders.get(team.id) ?? []).flatMap(id => cards.get(id)?.name ?? []),
        members: state.people.filter(person => placed.get(participantKey(person))?.team === team.id)
          .map(person => ({ ...seat(person), ...leaderDetails(opened.form, state.settings, state.rows.get(person.registration)!, person.person) }))
          .sort((a, b) => a.name.localeCompare(b.name)) })),
    })
  }),

  // Events where this person leads a team, for the app's Serving tab.
  endpoint('/community/my-teams', 'get', 'Listing teams failed', async req => {
    const { access, communityId } = await signedIn(req)
    const led = await upcomingLedTeams(req.payload, access.user!.id, communityId)
    const events = led.length ? (await req.payload.find({ collection: 'events', depth: 0, limit: led.length, overrideAccess: true, req,
      where: { id: { in: led.map(item => item.event) } } })).docs as unknown as Array<Record<string, any>> : []
    return json(req, { teams: led.flatMap(({ event, teams }) => {
      const found = events.find(item => Number(item.id) === event)
      if (!found || !eventTools(found).includes('teams')) return []
      return [{ event: { id: event, title: found.title, date: localDate(found.startsAt, canonicalTimeZone(found.timeZone) || 'UTC') }, teams }]
    }) })
  }),

  // Who is here on one day of the event.
  endpoint('/community/events/:id/check-in', 'get', 'Opening check-in failed', async req => {
    const opened = await openEvent(req)
    uses(opened, 'check-in')
    const state = await settled(req, opened)
    const day = checkInDay(opened, query(req, 'day'))
    const stays = staysOvernight(opened)
    const marks = new Map((await checkInsOn(req, opened, day)).map(row => [`${row.registration_id}:${row.person_index}`, row]))
    const names = new Map(state.teams.map(team => [team.id, team.name]))
    const phones = opened.abilities.signups || state.settings.leadersSee.includes(CONTACT_PHONE)
    return json(req, {
      event: { id: opened.event.id, title: opened.event.title, timeZone: opened.zone }, pages: pagesOf(opened), day, days: opened.days, stays, all: opened.abilities.signups, canBuild: opened.abilities.edit,
      asksPickup: state.settings.pickupQuestion !== null,
      people: checkInPeople(opened, state).map(({ person, team }) => {
        const row = state.rows.get(person.registration)!
        return { registration: person.registration, person: person.person, name: person.name, age: person.age, team: team === null ? null : names.get(team) ?? null,
          parent: { name: row.name, phone: phones ? row.phone || null : null }, pickup: pickupNames(opened.form, state.settings, row, person.person),
          mark: checkInState(marks.get(participantKey(person)), day, stays) }
      }).sort((a, b) => a.name.localeCompare(b.name)),
    })
  }),

  // Checked in, picked up, or the last of those taken back.
  endpoint('/community/events/:id/check-in', 'post', 'Check-in failed', async req => {
    const opened = await openEvent(req)
    uses(opened, 'check-in')
    const body = await readBody(req)
    const day = checkInDay(opened, body.day)
    const state = await settled(req, opened)
    const found = checkInPeople(opened, state).find(({ person }) => person.registration === Number(body.registration) && person.person === Number(body.person))
    if (!found) throw new TeamsError(404, 'This person is not on your list.')
    const { registration, person } = found.person
    const stays = staysOvernight(opened)
    const now = async () => (await checkInsOn(req, opened, day, { registration, person }))[0]
    const row = await now(), mark = checkInState(row, day, stays)
    // The check-in this is about: where people stay overnight, it can be from an earlier day.
    const where = sql`"registration_id" = ${registration} AND "person_index" = ${person} AND "day" = ${String(row?.in_day ?? day)}::date`
    const db = transactionDatabase(req)
    const by = await senderName(req, opened)
    if (body.action === 'in') {
      if (!mark || mark.outAt) await db.execute(sql`INSERT INTO "event_check_ins" ("registration_id", "person_index", "day", "in_at", "in_by") VALUES (${registration}, ${person}, ${day}::date, now(), ${by})
        ON CONFLICT ("registration_id", "person_index", "day") DO UPDATE SET "out_at" = NULL, "out_by" = NULL, "out_day" = NULL, "picked_up_by" = NULL`)
    } else if (body.action === 'out') {
      const name = typeof body.pickedUpBy === 'string' ? body.pickedUpBy.replace(/\s+/g, ' ').trim().slice(0, 120) : ''
      if (!name && state.settings.pickupQuestion !== null) throw new TeamsError(400, 'Write who is picking them up.', 'pickedUpBy')
      const done = await rowsOf(req, sql`UPDATE "event_check_ins" SET "out_at" = now(), "out_by" = ${by}, "out_day" = ${day}::date, "picked_up_by" = ${name || null} WHERE ${where} AND "out_at" IS NULL RETURNING "day"`)
      if (!done.length) throw new TeamsError(409, 'They are not checked in right now. Open the list again.')
    } else if (body.action === 'undo') {
      if (mark?.outAt) await db.execute(sql`UPDATE "event_check_ins" SET "out_at" = NULL, "out_by" = NULL, "out_day" = NULL, "picked_up_by" = NULL WHERE ${where}`)
      // Someone's stay is not taken back by accident on a later day.
      else if (mark?.leftOn) throw new TeamsError(409, 'They were picked up on a later day. Choose that day to undo it.')
      else if (mark && mark.day !== day) throw new TeamsError(409, 'They were checked in on an earlier day. Choose that day to undo it.')
      else if (mark) await db.execute(sql`DELETE FROM "event_check_ins" WHERE ${where}`)
    } else throw new TeamsError(400, 'Choose check in, pick up or undo.')
    return json(req, { mark: checkInState(await now(), day, stays) })
  }),

  endpoint('/community/events/:id/messages', 'get', 'Opening messages failed', async req => {
    const opened = await openEvent(req)
    uses(opened, 'messages')
    return json(req, await messagesView(req, opened, await settled(req, opened)))
  }),

  // Email families. The answer comes at once; the copies go out one by one after it.
  endpoint('/community/events/:id/messages', 'post', 'Sending a message failed', async req => {
    const opened = await openEvent(req)
    uses(opened, 'messages')
    const body = await readBody(req)
    const clean = (value: unknown) => typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim() : ''
    const subject = clean(body.subject).replace(/\s+/g, ' '), text = clean(body.body)
    if (!subject) throw new TeamsError(400, 'Write a subject.', 'subject')
    if (subject.length > 150) throw new TeamsError(400, 'The subject can be up to 150 characters.', 'subject')
    if (!text) throw new TeamsError(400, 'Write the message.', 'body')
    if (text.length > 5000) throw new TeamsError(400, 'The message can be up to 5,000 characters.', 'body')
    if (!registrationEmailEnabled()) throw new TeamsError(503, 'This church’s server is not set up to send email.')
    if (!opened.user.email) throw new TeamsError(400, 'Your account has no email address for answers.')
    const state = await settled(req, opened)
    const audience = audiences(opened, state).find(item => item.kind === body.kind && (item.kind !== 'team' || item.team === Number(body.team)))
    if (!audience) throw new TeamsError(403, 'Choose who to write to.', 'kind')
    if (!audience.recipients.length) throw new TeamsError(409, 'No one there gave an email address.', 'kind')
    const allowed = await consumePersistentRateLimit({ payload: req.payload, key: `event-messages:${opened.event.id}:${opened.user.id}`, maximum: 20, windowMs: 24 * 60 * 60 * 1000 })
    if (!allowed.allowed) throw new TeamsError(429, 'That is 20 messages today. Please send more tomorrow.')
    const from = await senderName(req, opened)
    const church = await req.payload.findByID({ collection: 'communities', id: opened.communityId, depth: 0, overrideAccess: true, req }) as Record<string, any>
    const id = Number((await rowsOf(req, sql`INSERT INTO "event_messages" ("event_id", "team_id", "audience", "audience_name", "subject", "body", "sender_user_id", "sender_name", "total")
      VALUES (${Number(opened.event.id)}, ${audience.team}::integer, ${audience.kind}, ${audience.name.slice(0, 120)}, ${subject}, ${text}, ${Number(opened.user.id)}, ${from}, ${audience.recipients.length}) RETURNING "id"`))[0].id)
    const pool = (req.payload.db as unknown as { drizzle: { execute: (statement: unknown) => Promise<unknown> } }).drizzle
    void deliverEventMessage(req.payload, { subject, body: text, senderName: from, replyTo: opened.user.email, eventTitle: String(opened.event.title), churchName: church.name || 'Church' },
      audience.recipients, async (sent, failed, finished) => {
        await pool.execute(sql`UPDATE "event_messages" SET "sent" = ${sent}, "failed" = ${failed}, "finished_at" = ${finished ? sql`now()` : null} WHERE "id" = ${id}`)
      })
    return json(req, await messagesView(req, opened, state), 202)
  }),
]

