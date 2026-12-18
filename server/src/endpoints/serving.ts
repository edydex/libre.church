import { sql } from 'drizzle-orm'
import { APIError, headersWithCors, type Endpoint, type PayloadRequest, type Where } from 'payload'
import { consumePersistentRateLimit } from '@/lib/authRateLimit'
import { communityRequestAccess } from '@/lib/communityMemberRequest'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { publicUrl } from '@/lib/publicConfig'
import {
  cleanNote, formatServiceDay, formatServiceTime, parseServiceKey, refId, serviceOn,
  type AssignmentRecord, type BlockoutRecord, type EventRecord,
  assignmentsFor, ASSIGNMENT_STATUSES, candidateNotes, RECENT_DAYS, SCHEDULE_DAYS, servingServices, teamMemberIds, teamPositions, uniqueIds, usualTeams,
  teamsOn, type AssignmentStatus, type DateTeamsRecord, type TeamRecord,
} from '@/lib/serving'
import { sendServingEmail, servingDeclineContent, servingEmailEnabled, servingRequestContent } from '@/lib/servingEmail'
import { SERVING_SYSTEM_WRITE } from '@/lib/servingHooks'
import { ledTeamIds } from '@/lib/servingLeaders'
import { parseServingLinkToken, servingLinkUrl } from '@/lib/servingLinks'
import { transactionDatabase } from '@/lib/syncDatabase'
import { findGroup, groupsLedBy, saveGroupWeek } from '@/lib/homeGroupStore'
import { leaderIds, MEETING_STATUSES, upcomingMeetingDates, WEEKS_AHEAD, type MeetingStatus } from '@/lib/homeGroups'
import { addDays, canonicalTimeZone, eventOccurrences, localDate } from '../../packages/calendar-core/index.js'
import { serviceOrder } from '@/lib/servicePlanOrder'
import { personCard } from './me'

const HOUR = 60 * 60 * 1000
const MAX_BODY = 8 * 1024
const MAX_AWAY = 50
const system = { [SERVING_SYSTEM_WRITE]: true }

class ServingError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

type Person = { id: number; community: unknown; firstName: string; preferredName?: string | null; fullName: string; email?: string | null; user?: unknown }
type Church = { id: number; name?: string | null; timeZone?: string | null }

function json(req: PayloadRequest, body: unknown, status = 200, extra?: Record<string, string>) {
  const headers = headersWithCors({ req, headers: new Headers({ 'Cache-Control': 'private, no-store', Vary: 'Authorization, Cookie',
    'X-Content-Type-Options': 'nosniff', ...extra }) })
  return Response.json(body, { status, headers })
}

function failure(req: PayloadRequest, error: unknown, what: string) {
  if (error instanceof ServingError) return json(req, { error: error.message }, error.status)
  if (error instanceof APIError && error.status < 500) return json(req, { error: error.message }, error.status)
  req.payload.logger.error({ err: error }, what)
  return json(req, { error: 'Something went wrong. Please try again.' }, 500)
}

function clientAddress(req: PayloadRequest) {
  return req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local'
}

async function limited(req: PayloadRequest, key: string, maximum: number) {
  const result = await consumePersistentRateLimit({ payload: req.payload, key: `serving:${key}`, maximum, windowMs: HOUR })
  return result.allowed ? null : json(req, { error: 'Too many attempts. Please wait a little and try again.' }, 429, { 'Retry-After': String(result.retryAfter) })
}

async function readBody(req: PayloadRequest) {
  const raw = await req.text?.()
  if (!raw || raw.length > MAX_BODY) throw new ServingError('The request is empty or too large.')
  try { return JSON.parse(raw) as Record<string, unknown> } catch { throw new ServingError('The request could not be read.') }
}

const firstName = (person: Person) => person.preferredName || person.firstName || person.fullName

async function linkVersion(req: PayloadRequest, personId: number) {
  const result = await transactionDatabase(req).execute(sql`
    SELECT "community_id", COALESCE("serving_link_version", 1) AS "version" FROM "people" WHERE "id" = ${personId}`)
  const row = result.rows?.[0]
  return row ? { communityId: Number(row.community_id), version: Number(row.version) } : null
}

async function churchOf(req: PayloadRequest, communityId: number) {
  return await req.payload.findByID({ collection: 'communities', id: communityId, depth: 0, overrideAccess: true, req }) as unknown as Church
}

async function findAll<T>(req: PayloadRequest, collection: 'serving-assignments' | 'serving-blockouts' | 'serving-date-teams' | 'events' | 'teams' | 'people' | 'users',
  where: Where, sort?: string[]) {
  const result = await req.payload.find({ collection, where, sort, depth: 0, limit: 500, overrideAccess: true, req, pagination: false })
  return result.docs as unknown as T[]
}

/** Signed-in people who schedule every team: owners, administrators, and Custom access with "Schedule people". */
async function manager(req: PayloadRequest) {
  const communityId = await getConfiguredCommunityId(req.payload)
  if (!communityId) throw new ServingError('Church settings are unavailable.', 503)
  const access = await communityRequestAccess(req.payload, req.headers, communityId)
  if (!access.can('schedule')) throw new ServingError('Sign in with “Schedule people” access.', access.authenticated ? 403 : 401)
  return { communityId, user: access.user as { id: number; preferredLanguage?: string | null } }
}

/** Managers schedule every team (`teams` null); a team leader only the teams they lead. */
async function scheduler(req: PayloadRequest) {
  const communityId = await getConfiguredCommunityId(req.payload)
  if (!communityId) throw new ServingError('Church settings are unavailable.', 503)
  const access = await communityRequestAccess(req.payload, req.headers, communityId)
  if (access.can('schedule')) return { communityId, user: access.user as { id: number; preferredLanguage?: string | null }, teams: null as number[] | null }
  const teams = access.user ? await ledTeamIds(req, access.user.id, communityId) : []
  if (!teams.length) throw new ServingError('Sign in as a church owner, administrator, leader or team leader.', access.authenticated ? 403 : 401)
  return { communityId, user: access.user as { id: number; preferredLanguage?: string | null }, teams }
}

/**
 * What a team leader (or a church manager) needs to schedule from the church app: the next eight
 * weeks of services their teams serve at, with each date's teams, who is scheduled and how they
 * answered, and hints for choosing people (away, already serving that day, how often lately).
 * Other teams appear by name only; away reasons and contact details are not included.
 */
async function leadOverview(req: PayloadRequest, communityId: number, church: Church, scope: number[] | null, invite: 'all' | number[] = []) {
  const from = today(church)
  const to = addDays(from, SCHEDULE_DAYS - 1)
  const inChurch = { community: { equals: communityId } }
  const [events, teams, people, assignments, blockouts, plans] = await Promise.all([
    findAll<EventRecord>(req, 'events', inChurch),
    findAll<TeamRecord>(req, 'teams', inChurch),
    findAll<Person & { status?: string | null }>(req, 'people', inChurch),
    findAll<AssignmentRecord>(req, 'serving-assignments', { and: [inChurch,
      { date: { greater_than_equal: addDays(from, -RECENT_DAYS) } }, { date: { less_than_equal: to } }] }),
    findAll<BlockoutRecord>(req, 'serving-blockouts', { and: [inChurch, { endDate: { greater_than_equal: from } }] }),
    findAll<DateTeamsRecord>(req, 'serving-date-teams', { and: [inChurch, { date: { greater_than_equal: from } }, { date: { less_than_equal: to } }] }),
  ])
  const mine = new Set(scope ?? teams.map(team => team.id))
  const ours = (teamId: unknown) => mine.has(refId(teamId as number) ?? 0)
  const teamNames = new Map(teams.map(team => [team.id, team.name]))
  const myTeams = teams.filter(team => mine.has(team.id)).sort((a, b) => a.name.localeCompare(b.name))
  const candidates = [...new Set(myTeams.flatMap(teamMemberIds))]
  const services = servingServices(events, plans, assignments, from, SCHEDULE_DAYS)
    .filter(service => service.teams.some(id => mine.has(id)) || assignmentsFor(service, assignments).some(row => ours(row.team)))
    .map(service => {
      const changedTeams = [...service.teams.filter(id => !service.usual.includes(id)), ...service.usual.filter(id => !service.teams.includes(id))]
      const hints: Record<number, { away: boolean; sameDay: string[]; recent: number }> = {}
      for (const personId of candidates) {
        const notes = candidateNotes(personId, service, assignments, blockouts, teamNames)
        if (notes.away || notes.sameDay.length || notes.recent) hints[personId] = { away: Boolean(notes.away), sameDay: notes.sameDay, recent: notes.recent }
      }
      return {
        key: service.key, date: service.date, startsAt: service.startsAt, timeZone: service.timeZone, title: service.title, location: service.location,
        teams: service.teams, usual: service.usual, changed: service.changed, mayReset: service.changed && changedTeams.every(id => mine.has(id)),
        assignments: assignmentsFor(service, assignments).filter(row => ours(row.team)).map(row => ({ id: row.id, team: refId(row.team),
          positionId: row.positionId, position: row.position, person: refId(row.person), status: row.status, asked: Boolean(row.requestedAt), note: row.note || null })),
        hints,
      }
    })
  return {
    manager: scope === null, emailEnabled: servingEmailEnabled(), from, to,
    // mayInvite: "Invite people" invites onto any team; a team leader onto the teams they lead.
    teams: myTeams.map(team => ({ id: team.id, name: team.name, positions: teamPositions(team), members: teamMemberIds(team),
      mayInvite: invite === 'all' || invite.includes(team.id) })),
    otherTeams: teams.filter(team => !mine.has(team.id)).map(team => ({ id: team.id, name: team.name })),
    people: people.filter(person => person.status !== 'inactive').map(person => ({ id: person.id, name: person.fullName }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    services,
  }
}

async function churchPerson(req: PayloadRequest, communityId: number, value: unknown) {
  const id = refId(value as number)
  const person = id ? (await findAll<Person>(req, 'people', { and: [{ id: { equals: id } }, { community: { equals: communityId } }] }))[0] : null
  if (!person) throw new ServingError('This person is not in the church directory.', 404)
  return person
}

async function markRequested(req: PayloadRequest, where: Where[]) {
  await req.payload.update({ collection: 'serving-assignments', overrideAccess: true, req, context: system, depth: 0,
    where: { and: [...where, { status: { equals: 'pending' } }, { requestedAt: { exists: false } }] },
    data: { requestedAt: new Date().toISOString() } })
}

/** The volunteer behind a private link, if the link is genuine and current. */
async function openLink(req: PayloadRequest, token: unknown) {
  const parsed = parseServingLinkToken(token)
  if (!parsed) throw new ServingError('This link is not valid. Ask your team leader for a new one.', 404)
  const communityId = await getConfiguredCommunityId(req.payload)
  const current = await linkVersion(req, parsed.personId)
  if (!communityId || !current || current.communityId !== communityId || current.version !== parsed.version) {
    throw new ServingError('This link has been replaced or removed. Ask your team leader for a new one.', 404)
  }
  const person = await req.payload.findByID({ collection: 'people', id: parsed.personId, depth: 0, overrideAccess: true, req }) as unknown as Person
  return { communityId, church: await churchOf(req, communityId), person }
}

/**
 * A signed-in member (the church app, or the workspace) answering for themselves: their
 * account's entry in the church directory stands in for the private link.
 */
async function signedInPerson(req: PayloadRequest) {
  const communityId = await getConfiguredCommunityId(req.payload)
  if (!communityId) throw new ServingError('Church settings are unavailable.', 503)
  const access = await communityRequestAccess(req.payload, req.headers, communityId)
  if (!access.user) throw new ServingError('Sign in, or open the link from your serving email.', 401)
  if (!access.authenticated) throw new ServingError('Your account is not part of this church yet.', 403)
  const person = (await req.payload.find({ collection: 'people', depth: 0, limit: 1, overrideAccess: true, req,
    where: { and: [{ community: { equals: communityId } }, { user: { equals: access.user.id } }] } })).docs[0] as unknown as Person | undefined
  if (!person) throw new ServingError('Your account is not in the church directory yet. Ask your church administrator.', 404)
  // Whether the app should show "Teams you lead": church managers schedule every team, team leaders their own.
  const schedules = access.can('schedule') || (await ledTeamIds(req, access.user.id, communityId)).length > 0
  return { communityId, church: await churchOf(req, communityId), person, schedules }
}

function today(church: Church) {
  return localDate(new Date(), canonicalTimeZone(church.timeZone) || 'UTC')
}

/** Everything the volunteer page shows: upcoming dates (with answers) and away dates. */
async function volunteerSummary(req: PayloadRequest, church: Church, person: Person, communityId: number) {
  const from = today(church)
  const rows = await findAll<AssignmentRecord>(req, 'serving-assignments',
    { and: [{ person: { equals: person.id } }, { date: { greater_than_equal: from } }] }, ['date', 'id'])
  const eventIds = [...new Set(rows.map(row => refId(row.event)).filter(Boolean))] as number[]
  const teamIds = [...new Set(rows.map(row => refId(row.team)).filter(Boolean))] as number[]
  const [events, teams, away] = await Promise.all([
    eventIds.length ? findAll<EventRecord>(req, 'events', { id: { in: eventIds } }) : [],
    teamIds.length ? findAll<{ id: number; name: string }>(req, 'teams', { id: { in: teamIds } }) : [],
    findAll<BlockoutRecord>(req, 'serving-blockouts', { and: [{ person: { equals: person.id } }, { endDate: { greater_than_equal: from } }] },
      ['startDate', 'id']),
  ])
  const eventById = new Map(events.map(event => [event.id, event]))
  const teamById = new Map(teams.map(team => [team.id, team.name]))
  return {
    churchName: church.name || 'Church',
    name: firstName(person),
    assignments: rows.map(row => {
      const event = eventById.get(refId(row.event) ?? 0)
      const service = event ? serviceOn(event, row.date) : null
      return { id: row.id, service: `${refId(row.event)}:${row.date}`, date: row.date, startsAt: service?.startsAt ?? null, timeZone: service?.timeZone ?? (canonicalTimeZone(church.timeZone) || 'UTC'),
        title: event?.title || '', location: event?.location || null, cancelled: !service,
        team: teamById.get(refId(row.team) ?? 0) || '', position: row.position, status: row.status, note: row.note || null }
    }),
    away: away.map(row => ({ id: row.id, startDate: row.startDate, endDate: row.endDate, reason: row.reason || null })),
    // Home groups this person leads: "meeting this week?" for the next few meetings.
    groups: await groupsLedBy(req, communityId, person.id, from),
  }
}

async function notifyDecline(req: PayloadRequest, church: Church, person: Person, row: AssignmentRecord, note: string | null) {
  const schedulerId = refId((row as { scheduledBy?: unknown }).scheduledBy as number)
  if (!schedulerId) return
  const scheduler = (await findAll<{ email?: string; preferredLanguage?: string | null }>(req, 'users', { id: { equals: schedulerId } }))[0]
  if (!scheduler?.email) return
  const [event, team] = await Promise.all([
    findAll<EventRecord>(req, 'events', { id: { equals: refId(row.event) } }).then(docs => docs[0]),
    findAll<{ name: string }>(req, 'teams', { id: { equals: refId(row.team) } }).then(docs => docs[0]),
  ])
  const language = scheduler.preferredLanguage || 'en'
  const service = event ? serviceOn(event, row.date) : null
  const url = `${publicUrl}/admin/serving?service=${encodeURIComponent(`${refId(row.event)}:${row.date}`)}`
  await sendServingEmail(req.payload, scheduler.email, servingDeclineContent({
    language, churchName: church.name || 'Church', name: person.fullName, role: [team?.name, row.position].filter(Boolean).join(' — '),
    service: `${event?.title || ''}, ${service ? formatServiceTime(service.startsAt, service.timeZone, language) : formatServiceDay(row.date, language, true)}`,
    dateLabel: formatServiceDay(row.date, language, true), note, url,
  }))
}

const volunteer = (path: string, handler: (req: PayloadRequest, body: Record<string, unknown>,
  link: Awaited<ReturnType<typeof openLink>>) => Promise<unknown>): Endpoint => ({
  path: `/community/serving/${path}`, method: 'post', handler: async req => {
    try {
      const blocked = await limited(req, `link:${clientAddress(req)}`, 120)
      if (blocked) return blocked
      const body = await readBody(req)
      // The private link from the email, or (without one) the signed-in member themselves.
      const link = body.token ? await openLink(req, body.token) : await signedInPerson(req)
      await handler(req, body, link)
      const schedules = 'schedules' in link ? Boolean(link.schedules) : false
      return json(req, { ...await volunteerSummary(req, link.church, link.person, link.communityId), schedules })
    } catch (error) { return failure(req, error, `Serving ${path} failed`) }
  },
})

export const servingEndpoints: Endpoint[] = [
  // The volunteer's private page.
  volunteer('me', async () => undefined),

  volunteer('respond', async (req, body, { church, person }) => {
    const answer = body.answer
    if (answer !== 'accepted' && answer !== 'declined') throw new ServingError('Choose accept or decline.')
    const id = refId(body.assignmentId as number)
    const row = id ? (await findAll<AssignmentRecord & { scheduledBy?: unknown }>(req, 'serving-assignments',
      { and: [{ id: { equals: id } }, { person: { equals: person.id } }] }))[0] : null
    if (!row) throw new ServingError('This serving date was removed from the schedule.', 404)
    if (row.date < today(church)) throw new ServingError('This date has already passed.', 409)
    const note = cleanNote(body.note)
    await req.payload.update({ collection: 'serving-assignments', id: row.id, overrideAccess: true, req, context: system, depth: 0,
      data: { status: answer, respondedAt: new Date().toISOString(), note, requestedAt: row.requestedAt || new Date().toISOString() } })
    if (answer === 'declined' && row.status !== 'declined') await notifyDecline(req, church, person, row, note)
  }),

  volunteer('away', async (req, body, { church, communityId, person }) => {
    if (String(body.endDate || body.startDate || '') < today(church)) throw new ServingError('Choose dates from today onward.')
    const upcoming = await req.payload.count({ collection: 'serving-blockouts', overrideAccess: true, req,
      where: { and: [{ person: { equals: person.id } }, { endDate: { greater_than_equal: today(church) } }] } })
    if (upcoming.totalDocs >= MAX_AWAY) throw new ServingError('Remove some older away dates first.', 409)
    await req.payload.create({ collection: 'serving-blockouts', overrideAccess: true, req, context: system, depth: 0,
      data: { community: communityId, person: person.id, startDate: String(body.startDate || ''),
        endDate: String(body.endDate || body.startDate || ''), reason: cleanNote(body.reason) } })
  }),

  volunteer('group-week', async (req, body, { church, communityId, person }) => {
    const group = await findGroup(req, communityId, body.groupId)
    if (!group || !leaderIds(group).includes(person.id)) throw new ServingError('You are not a leader of this group.', 404)
    const date = String(body.date || '')
    if (!upcomingMeetingDates(group.weekday, today(church), WEEKS_AHEAD).includes(date)) throw new ServingError('Choose one of the next meeting days.')
    const status = MEETING_STATUSES.includes(body.status as MeetingStatus) ? body.status as MeetingStatus : null
    await saveGroupWeek(req, communityId, group.id, date, status, body.note)
  }),

  volunteer('away/remove', async (req, body, { person }) => {
    const id = refId(body.id as number)
    if (!id) return
    await req.payload.delete({ collection: 'serving-blockouts', overrideAccess: true, req, context: system,
      where: { and: [{ id: { equals: id } }, { person: { equals: person.id } }] } })
  }),

  // The church app's page for one service date, for any signed-in member: when and where, each
  // team's positions with who serves and how they answered, and the order of service from "Plan a
  // service" with songs linked to the song library. Away reasons and contact details stay out.
  { path: '/community/serving/service', method: 'post', handler: async req => {
    try {
      const communityId = await getConfiguredCommunityId(req.payload)
      if (!communityId) throw new ServingError('Church settings are unavailable.', 503)
      const access = await communityRequestAccess(req.payload, req.headers, communityId)
      if (!access.user) throw new ServingError('Sign in to see the plan for this service.', 401)
      if (!access.authenticated) throw new ServingError('Your account is not part of this church yet.', 403)
      const body = await readBody(req)
      const key = parseServiceKey(body.service)
      const event = key ? (await findAll<EventRecord & { description?: string | null }>(req, 'events', { and: [{ id: { equals: key.eventId } }, { community: { equals: communityId } }] }))[0] : null
      const occurrence = event && key ? (eventOccurrences(event, key.date, key.date, { includeCancelled: true }) as Array<Record<string, any>>).find(item => item.date === key.date) : null
      if (!event || !key || !occurrence) throw new ServingError('This service is not on the calendar.', 404)
      const [plans, rows, teams, me] = await Promise.all([
        findAll<DateTeamsRecord>(req, 'serving-date-teams', { and: [{ event: { equals: event.id } }, { date: { equals: key.date } }] }),
        findAll<AssignmentRecord>(req, 'serving-assignments', { and: [{ event: { equals: event.id } }, { date: { equals: key.date } }] }, ['id']),
        findAll<TeamRecord & { leaders?: unknown[] }>(req, 'teams', { community: { equals: communityId } }),
        findAll<Person>(req, 'people', { and: [{ community: { equals: communityId } }, { user: { equals: access.user.id } }] }),
      ])
      const serving = teamsOn(event, key.date, plans).teams
      const teamIds = [...new Set([...serving, ...rows.map(row => refId(row.team) ?? 0)])].filter(Boolean)
      const personIds = [...new Set(rows.map(row => refId(row.person)).filter(Boolean))] as number[]
      const people = personIds.length ? await findAll<Person & { photo?: unknown }>(req, 'people', { id: { in: personIds } }) : []
      const personById = new Map(people.map(person => [person.id, person]))
      const myId = me[0]?.id ?? null
      const ledTeams = access.can('schedule') ? null : await ledTeamIds(req, access.user.id, communityId)
      // The order of service, when "Plan a service" has a plan for this date.
      const start = `${key.date}T00:00:00.000Z`, end = `${addDays(key.date, 1)}T00:00:00.000Z`
      const documents = await req.payload.find({ collection: 'service-documents', depth: 0, limit: 5, overrideAccess: true, req, sort: '-updatedAt',
        where: { and: [{ community: { equals: communityId } }, { purpose: { equals: 'service' } }, { status: { not_equals: 'archived' } },
          { serviceDate: { greater_than_equal: start } }, { serviceDate: { less_than: end } }] } })
      const lines = documents.docs.length ? serviceOrder((documents.docs[0] as unknown as Record<string, unknown>).documentSource) : null
      const slugs = [...new Set((lines || []).map(line => line.songSlug).filter(Boolean))] as string[]
      const songs = slugs.length ? (await req.payload.find({ collection: 'songs', depth: 0, limit: 100, overrideAccess: true, req,
        where: { and: [{ community: { equals: communityId } }, { slug: { in: slugs } }, { status: { not_equals: 'archived' } }] } })).docs as Array<Record<string, any>> : []
      const songBySlug = new Map(songs.map(song => [String(song.slug), song]))
      return json(req, {
        key: `${event.id}:${key.date}`, eventId: event.id, date: key.date, startsAt: occurrence.startsAt, endsAt: occurrence.endsAt ?? null,
        timeZone: canonicalTimeZone(event.timeZone) || 'UTC', title: occurrence.title || event.title, location: occurrence.location || event.location || null,
        cancelled: Boolean(occurrence.cancelled), note: occurrence.note || null,
        mine: rows.filter(row => myId && refId(row.person) === myId).map(row => ({ id: row.id, team: refId(row.team), position: row.position, status: row.status })),
        schedules: access.can('schedule') || (ledTeams?.some(id => teamIds.includes(id)) ?? false),
        teams: teamIds.map(id => teams.find(team => team.id === id)).filter((team): team is TeamRecord => Boolean(team)).map(team => {
          const teamRows = rows.filter(row => refId(row.team) === team.id)
          const positions = teamPositions(team)
          const known = new Set(positions.map(position => position.id))
          return {
            id: team.id, name: team.name, serving: serving.includes(team.id), mine: teamRows.some(row => myId && refId(row.person) === myId),
            positions: [...positions, ...[...new Set(teamRows.filter(row => !known.has(row.positionId)).map(row => row.position))].map(name => ({ id: `gone:${name}`, name, needed: 0 }))]
              .map(position => ({ name: position.name, needed: position.needed,
                people: teamRows.filter(row => row.positionId === position.id || (position.id.startsWith('gone:') && !known.has(row.positionId) && row.position === position.name))
                  .map(row => ({ ...personCard(personById.get(refId(row.person) ?? 0)), status: row.status, asked: Boolean(row.requestedAt), me: Boolean(myId && refId(row.person) === myId) })) })),
          }
        }).sort((a, b) => Number(b.mine) - Number(a.mine) || a.name.localeCompare(b.name)),
        order: lines && lines.map(line => {
          const song = line.songSlug ? songBySlug.get(line.songSlug) : null
          const open = song && song.songbookVisibility !== 'private'
          return { kind: line.kind, title: song?.title ? [song.title, song.russianTitle && song.russianTitle !== song.title ? song.russianTitle : ''].filter(Boolean).join(' / ') : line.title,
            songId: open ? String(song.id) : null, key: song?.key || null }
        }),
      })
    } catch (error) { return failure(req, error, 'Serving service page failed') }
  } },

  // The church app's "Teams you lead": the overview, and each change a leader makes there. Changes go
  // through the same collection rules and checks as the Serving screen, acting as the signed-in person.
  { path: '/community/serving/lead', method: 'post', handler: async req => {
    try {
      const blocked = await limited(req, `lead:${clientAddress(req)}`, 600)
      if (blocked) return blocked
      const { communityId, user, teams: scope } = await scheduler(req)
      const body = await readBody(req)
      req.user = user as never
      const as = { req, user: user as never, overrideAccess: false, depth: 0 } as const
      const id = (value: unknown) => {
        const found = refId(value as number)
        if (!found) throw new ServingError('Choose something to change.')
        return found
      }
      const service = () => {
        const key = parseServiceKey(body.service)
        if (!key) throw new ServingError('Choose a service date.')
        return key
      }
      switch (body.action) {
        case undefined: case null: case '': break
        case 'assign': {
          const key = service()
          await req.payload.create({ collection: 'serving-assignments', ...as, data: { event: key.eventId, date: key.date,
            team: id(body.teamId), positionId: String(body.positionId || ''), person: id(body.personId) } as never })
          break
        }
        case 'remove':
          await req.payload.delete({ collection: 'serving-assignments', id: id(body.assignmentId), ...as })
          break
        case 'answer': {
          if (!ASSIGNMENT_STATUSES.includes(body.status as AssignmentStatus)) throw new ServingError('Choose an answer.')
          await req.payload.update({ collection: 'serving-assignments', id: id(body.assignmentId), ...as, data: { status: body.status } as never })
          break
        }
        case 'date-teams': {
          const key = service()
          const chosen = uniqueIds(Array.isArray(body.teams) ? body.teams as never : [])
          const event = (await findAll<EventRecord>(req, 'events', { and: [{ id: { equals: key.eventId } }, { community: { equals: communityId } }] }))[0]
          if (!event || !serviceOn(event, key.date)) throw new ServingError('This service is not on the calendar.', 404)
          const plan = (await findAll<DateTeamsRecord>(req, 'serving-date-teams', { and: [{ event: { equals: event.id } }, { date: { equals: key.date } }] }))[0]
          const usual = usualTeams(event, key.date)
          const same = chosen.length === usual.length && chosen.every(team => usual.includes(team))
          if (same) { if (plan?.id) await req.payload.delete({ collection: 'serving-date-teams', id: plan.id, ...as }) }
          else if (plan?.id) await req.payload.update({ collection: 'serving-date-teams', id: plan.id, ...as, data: { teams: chosen } as never })
          else await req.payload.create({ collection: 'serving-date-teams', ...as, data: { event: event.id, date: key.date, teams: chosen } as never })
          break
        }
        case 'members':
          await req.payload.update({ collection: 'teams', id: id(body.teamId), ...as,
            data: { members: uniqueIds(Array.isArray(body.members) ? body.members as never : []) } as never })
          break
        default: throw new ServingError('This change is not available.')
      }
      const access = await communityRequestAccess(req.payload, req.headers, communityId)
      const invite = access.can('invite') ? 'all' as const : await ledTeamIds(req, user.id, communityId)
      return json(req, await leadOverview(req, communityId, await churchOf(req, communityId), scope, invite))
    } catch (error) { return failure(req, error, 'Serving lead failed') }
  } },

  // Managers and team leaders: email everyone (on their teams) on one service who has not been asked yet.
  { path: '/community/serving/send', method: 'post', handler: async req => {
    try {
      const { communityId, user, teams: ledTeams } = await scheduler(req)
      const body = await readBody(req)
      const key = parseServiceKey(body.service)
      const event = key ? (await findAll<EventRecord>(req, 'events', { and: [{ id: { equals: key.eventId } }, { community: { equals: communityId } }] }))[0] : null
      const service = event && key ? serviceOn(event, key.date) : null
      if (!event || !service) throw new ServingError('This service is not on the calendar.', 404)
      const rows = await findAll<AssignmentRecord>(req, 'serving-assignments', { and: [{ event: { equals: event.id } },
        { date: { equals: service.date } }, { status: { equals: 'pending' } }, { requestedAt: { exists: false } },
        ...(ledTeams ? [{ team: { in: ledTeams } }] : [])] }, ['id'])
      const personIds = [...new Set(rows.map(row => refId(row.person)))] as number[]
      const teamIds = [...new Set(rows.map(row => refId(row.team)))] as number[]
      const [people, teams, church] = await Promise.all([
        personIds.length ? findAll<Person>(req, 'people', { id: { in: personIds } }) : [],
        teamIds.length ? findAll<{ id: number; name: string }>(req, 'teams', { id: { in: teamIds } }) : [],
        churchOf(req, communityId),
      ])
      const userIds = people.map(person => refId(person.user as number)).filter(Boolean) as number[]
      const accounts = userIds.length ? await findAll<{ id: number; preferredLanguage?: string | null }>(req, 'users', { id: { in: userIds } }) : []
      const languageOf = new Map(accounts.map(account => [account.id, account.preferredLanguage]))
      const teamName = new Map(teams.map(team => [team.id, team.name]))
      const emailOn = servingEmailEnabled()
      const sent: string[] = [], withoutEmail: Array<{ personId: number; name: string }> = [], failed: Array<{ personId: number; name: string }> = []
      for (const person of people.sort((a, b) => a.fullName.localeCompare(b.fullName))) {
        if (!emailOn || !person.email) { withoutEmail.push({ personId: person.id, name: person.fullName }); continue }
        const version = (await linkVersion(req, person.id))?.version ?? 1
        const language = languageOf.get(refId(person.user as number) ?? 0) || user.preferredLanguage || 'en'
        const roles = rows.filter(row => refId(row.person) === person.id).map(row => `${teamName.get(refId(row.team) ?? 0) || ''} — ${row.position}`)
        const ok = await sendServingEmail(req.payload, person.email, servingRequestContent({
          language, churchName: church.name || 'Church', name: firstName(person), dateLabel: formatServiceDay(service.date, language, true),
          url: servingLinkUrl(person.id, version),
          services: [{ title: event.title, when: formatServiceTime(service.startsAt, service.timeZone, language), location: event.location, roles }],
        }))
        if (!ok) { failed.push({ personId: person.id, name: person.fullName }); continue }
        await markRequested(req, [{ person: { equals: person.id } }, { event: { equals: event.id } }, { date: { equals: service.date } },
          ...(ledTeams ? [{ team: { in: ledTeams } }] : [])])
        sent.push(person.fullName)
      }
      return json(req, { emailEnabled: emailOn, sent, withoutEmail, failed })
    } catch (error) { return failure(req, error, 'Serving requests failed') }
  } },

  // Managers: a person's private link to share by text message. Sharing it for
  // a service counts as asking them.
  { path: '/community/serving/link', method: 'post', handler: async req => {
    try {
      const { communityId, teams: ledTeams } = await scheduler(req)
      const body = await readBody(req)
      const person = await churchPerson(req, communityId, body.personId)
      // A team leader shares links only with people on, or scheduled for, the teams they lead.
      if (ledTeams) {
        const [onTeam, scheduled] = await Promise.all([
          req.payload.count({ collection: 'teams', overrideAccess: true, req, where: { and: [{ id: { in: ledTeams } }, { members: { in: [person.id] } }] } }),
          req.payload.count({ collection: 'serving-assignments', overrideAccess: true, req, where: { and: [{ team: { in: ledTeams } }, { person: { equals: person.id } }] } }),
        ])
        if (!onTeam.totalDocs && !scheduled.totalDocs) throw new ServingError('This person is not on your teams.', 403)
      }
      const version = (await linkVersion(req, person.id))?.version ?? 1
      const key = parseServiceKey(body.service)
      if (key) await markRequested(req, [{ person: { equals: person.id } }, { event: { equals: key.eventId } }, { date: { equals: key.date } },
        ...(ledTeams ? [{ team: { in: ledTeams } }] : [])])
      return json(req, { name: person.fullName, url: servingLinkUrl(person.id, version) })
    } catch (error) { return failure(req, error, 'Serving link failed') }
  } },

  // Managers: stop every older link for one person (for example, after it was forwarded).
  { path: '/community/serving/reset-link', method: 'post', handler: async req => {
    try {
      const { communityId } = await manager(req)
      const body = await readBody(req)
      const person = await churchPerson(req, communityId, body.personId)
      const result = await transactionDatabase(req).execute(sql`
        UPDATE "people" SET "serving_link_version" = COALESCE("serving_link_version", 1) + 1
        WHERE "id" = ${person.id} AND "community_id" = ${communityId} RETURNING "serving_link_version" AS "version"`)
      return json(req, { name: person.fullName, url: servingLinkUrl(person.id, Number(result.rows?.[0]?.version)) })
    } catch (error) { return failure(req, error, 'Serving link reset failed') }
  } },
]
