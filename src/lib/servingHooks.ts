import { APIError, type CollectionBeforeChangeHook, type CollectionBeforeDeleteHook, type PayloadRequest } from 'payload'
import { membershipCommunityIds } from '@/access'
import { getConfiguredCommunityId } from './configuredCommunity'
import { cleanNote, refId, serviceOn, teamPositions, teamsOn, uniqueIds, usualTeams, validateBlockout, type DateTeamsRecord, type EventRecord, type TeamRecord } from './serving'
import { canScheduleTeam, ledTeamIds, managedChurchIds } from './servingLeaders'

/** Set by the volunteer-link endpoints, which act for the volunteer rather than a signed-in user. */
export const SERVING_SYSTEM_WRITE = 'heritage:serving-system-write'
const MANAGER_ROLES = ['owner', 'admin', 'leader']

const fail = (message: string, status = 400) => new APIError(message, status, null, true)

function systemWrite(req: PayloadRequest) {
  return Boolean((req.context as Record<string, unknown> | undefined)?.[SERVING_SYSTEM_WRITE])
}

/**
 * Collection access already requires a church manager. This also stops a
 * manager of one church from writing into another church on the same server.
 * Server code without a user (seeding, tests) has already bypassed access.
 */
async function assertManager(req: PayloadRequest, communityId: number | null) {
  if (!communityId) throw fail('Choose a church.')
  if (systemWrite(req) || !req.user || req.user.systemRole === 'system-admin') return
  const ids = await membershipCommunityIds(req, MANAGER_ROLES)
  if (!ids.map(String).includes(String(communityId))) throw fail('You can only manage your own church’s serving schedule.', 403)
}

async function find<T>(req: PayloadRequest, collection: 'events' | 'teams' | 'people', id: unknown): Promise<T | null> {
  const key = refId(id as number)
  if (!key) return null
  try {
    return await req.payload.findByID({ collection, id: key, depth: 0, overrideAccess: true, req }) as T
  } catch {
    return null
  }
}

async function communityFor(req: PayloadRequest, value: unknown) {
  return refId(value as number) ?? await getConfiguredCommunityId(req.payload)
}

type PersonRef = { id: number; community: unknown; firstName?: string; fullName?: string }

export const prepareTeam: CollectionBeforeChangeHook = async ({ data, originalDoc, operation, req }) => {
  const next = { ...data }
  const communityId = operation === 'update' ? refId(originalDoc?.community) : await communityFor(req, next.community)
  if (operation === 'create') {
    await assertManager(req, communityId)
    next.community = communityId
  } else {
    next.community = originalDoc?.community
  }
  if (typeof next.name === 'string') next.name = next.name.trim()
  if (Array.isArray(next.positions)) {
    const seen = new Set<string>()
    for (const position of next.positions as Array<{ name?: string }>) {
      position.name = String(position.name || '').trim()
      const key = position.name.toLocaleLowerCase()
      if (seen.has(key)) throw fail(`The position “${position.name}” is listed twice.`)
      seen.add(key)
    }
  }
  for (const [field, message] of [['members', 'Choose team members from this church’s directory.'],
    ['leaders', 'Choose team leaders from this church’s directory.']] as const) {
    if (!Array.isArray(next[field])) continue
    const ids = [...new Set((next[field] as unknown[]).map(value => refId(value as number)).filter((id): id is number => id != null))]
    if (ids.length) {
      const found = await req.payload.count({ collection: 'people', overrideAccess: true, req,
        where: { and: [{ id: { in: ids } }, { community: { equals: communityId } }] } })
      if (found.totalDocs !== ids.length) throw fail(message)
    }
    next[field] = ids
  }
  return next
}

const FIXED_ASSIGNMENT_FIELDS = ['community', 'event', 'date', 'team', 'positionId', 'position', 'person', 'scheduledBy'] as const

export const prepareServingAssignment: CollectionBeforeChangeHook = async ({ data, originalDoc, operation, req, context }) => {
  const next = { ...data }
  const system = systemWrite(req)
  if (operation === 'update' && originalDoc) {
    // Who, when and where never change; remove the assignment and schedule again instead.
    // The one exception is server code giving that date its own event: the event changes, the date stays.
    const movedEvent = context?.moveServingToEvent != null ? Number(context.moveServingToEvent) : null
    for (const key of FIXED_ASSIGNMENT_FIELDS) next[key] = key === 'event' && movedEvent ? movedEvent : originalDoc[key]
    if (!system) next.requestedAt = originalDoc.requestedAt ?? null
  } else {
    const communityId = await communityFor(req, next.community)
    if (!communityId) throw fail('Choose a church.')
    const [event, team, person] = await Promise.all([
      find<EventRecord & { community: unknown }>(req, 'events', next.event),
      find<TeamRecord & { community: unknown }>(req, 'teams', next.team),
      find<PersonRef>(req, 'people', next.person),
    ])
    if (!team || refId(team.community as number) !== communityId) throw fail('Choose one of this church’s teams.')
    // Church managers schedule every team; a team leader schedules only the teams they lead.
    if (!system && req.user && !(await canScheduleTeam(req, communityId, team.id))) throw fail('You can only schedule the teams you lead.', 403)
    if (!event || refId(event.community as number) !== communityId) throw fail('Choose a service from this church’s calendar.')
    const date = String(next.date || '')
    if (!serviceOn(event, date)) throw fail('This service does not take place on that date.')
    const plans = await req.payload.find({ collection: 'serving-date-teams', depth: 0, limit: 1, overrideAccess: true, req,
      where: { and: [{ event: { equals: event.id } }, { date: { equals: date } }] } })
    if (!teamsOn(event, date, plans.docs as unknown as DateTeamsRecord[]).teams.includes(team.id)) {
      throw fail(`${team.name} is not serving at this service on that date. Choose the teams for that date first.`)
    }
    const position = teamPositions(team).find(item => item.id === String(next.positionId || ''))
    if (!position) throw fail('Choose one of the team’s positions.')
    if (!person || refId(person.community as number) !== communityId) throw fail('Choose someone from this church’s directory.')
    const duplicate = await req.payload.count({ collection: 'serving-assignments', overrideAccess: true, req, where: { and: [
      { event: { equals: event.id } }, { date: { equals: next.date } }, { team: { equals: team.id } },
      { positionId: { equals: position.id } }, { person: { equals: person.id } }] } })
    if (duplicate.totalDocs) throw fail(`${person.fullName || person.firstName || 'This person'} is already scheduled for ${position.name}.`, 409)
    Object.assign(next, { community: communityId, event: event.id, team: team.id, positionId: position.id, position: position.name,
      person: person.id, scheduledBy: system ? next.scheduledBy ?? null : req.user?.id ?? null, requestedAt: null })
  }
  const previous = operation === 'update' ? originalDoc?.status : undefined
  const status = next.status ?? previous ?? 'pending'
  next.status = status
  if (!system) next.respondedAt = status === previous ? originalDoc?.respondedAt ?? null : status === 'pending' ? null : new Date().toISOString()
  next.note = cleanNote(next.note === undefined ? originalDoc?.note : next.note)
  return next
}

export const prepareServingBlockout: CollectionBeforeChangeHook = async ({ data, originalDoc, operation, req }) => {
  const next = { ...data }
  const communityId = operation === 'update' ? refId(originalDoc?.community) : await communityFor(req, next.community)
  if (operation === 'create') await assertManager(req, communityId)
  next.community = communityId
  const personId = operation === 'update' ? refId(originalDoc?.person) : refId(next.person as number)
  const person = await find<PersonRef>(req, 'people', personId)
  if (!person || refId(person.community as number) !== communityId) throw fail('Choose someone from this church’s directory.')
  next.person = person.id
  const startDate = next.startDate ?? originalDoc?.startDate
  const endDate = next.endDate ?? originalDoc?.endDate ?? startDate
  const valid = validateBlockout(startDate, endDate)
  if (valid !== true) throw fail(valid)
  Object.assign(next, { startDate, endDate, reason: cleanNote(next.reason === undefined ? originalDoc?.reason : next.reason) })
  return next
}

/**
 * Choosing the teams for one date. Church managers may choose any; a team leader may only take
 * their own teams off a date or put them on, for example swapping Worship A for Worship B.
 */
async function assertDateTeamsChange(req: PayloadRequest, communityId: number, before: number[], after: number[]) {
  if (systemWrite(req) || !req.user || req.user.systemRole === 'system-admin') return
  if ((await managedChurchIds(req)).map(String).includes(String(communityId))) return
  const led = await ledTeamIds(req, req.user.id, communityId)
  const changed = [...before.filter(id => !after.includes(id)), ...after.filter(id => !before.includes(id))]
  if (!led.length || changed.some(id => !led.includes(id))) throw fail('You can only change the teams you lead for this date.', 403)
}

type DateTeamsDoc = DateTeamsRecord & { community?: unknown }

export const prepareServingDateTeams: CollectionBeforeChangeHook = async ({ data, originalDoc, operation, req }) => {
  const next = { ...data }
  const updating = operation === 'update' && originalDoc
  const communityId = updating ? refId(originalDoc.community) : await communityFor(req, next.community)
  if (!communityId) throw fail('Choose a church.')
  const date = String(updating ? originalDoc.date : next.date || '')
  const event = await find<EventRecord & { community: unknown }>(req, 'events', updating ? originalDoc.event : next.event)
  if (!event || refId(event.community as number) !== communityId) throw fail('Choose a service from this church’s calendar.')
  if (!serviceOn(event, date)) throw fail('This service does not take place on that date.')
  const teams = uniqueIds((next.teams ?? originalDoc?.teams) as never)
  if (teams.length) {
    const found = await req.payload.count({ collection: 'teams', overrideAccess: true, req,
      where: { and: [{ id: { in: teams } }, { community: { equals: communityId } }] } })
    if (found.totalDocs !== teams.length) throw fail('Choose this church’s teams.')
  }
  if (!updating) {
    const existing = await req.payload.count({ collection: 'serving-date-teams', overrideAccess: true, req,
      where: { and: [{ event: { equals: event.id } }, { date: { equals: date } }] } })
    if (existing.totalDocs) throw fail('Teams for this date were just changed by someone else. Reload and try again.', 409)
  }
  await assertDateTeamsChange(req, communityId, updating ? uniqueIds(originalDoc.teams) : usualTeams(event, date), teams)
  Object.assign(next, { community: communityId, event: event.id, date, teams })
  return next
}

/** Going back to the usual teams is a change too: a team leader may only do it when it touches their own teams. */
export const checkServingDateTeamsDelete: CollectionBeforeDeleteHook = async ({ id, req, context }) => {
  // Giving the date its own page moves its teams there; that is the event editor's change, already checked.
  if (context?.moveServingToEvent != null) return
  let doc: DateTeamsDoc | null = null
  try { doc = await req.payload.findByID({ collection: 'serving-date-teams', id, depth: 0, overrideAccess: true, req }) as unknown as DateTeamsDoc } catch { return }
  const communityId = refId(doc.community as number)
  const event = await find<EventRecord>(req, 'events', doc.event)
  if (!communityId || !event) return
  await assertDateTeamsChange(req, communityId, uniqueIds(doc.teams), usualTeams(event, doc.date))
}
