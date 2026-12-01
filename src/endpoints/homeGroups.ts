import { headersWithCors, type Endpoint, type PayloadRequest } from 'payload'
import { consumePersistentRateLimit } from '@/lib/authRateLimit'
import { communityRequestAccess } from '@/lib/communityMemberRequest'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { visitRequestContent } from '@/lib/homeGroupEmail'
import { findGroup, saveGroupWeek } from '@/lib/homeGroupStore'
import {
  leaderIds, MEETING_STATUSES, normalizeVisitRequest, sortGroups, upcomingMeetingDates, weekStatus, WEEKDAYS,
  type GroupWeekRecord, type HomeGroupRecord, type MeetingStatus,
} from '@/lib/homeGroups'
import { servingEmailEnabled } from '@/lib/servingEmail'
import { addDays, canonicalTimeZone, localDate, validDate } from '../../packages/calendar-core/index.js'

const HOUR = 60 * 60 * 1000

class GroupError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

function json(req: PayloadRequest, body: unknown, status = 200) {
  const headers = headersWithCors({ req, headers: new Headers({ 'Cache-Control': 'private, no-store', Vary: 'Authorization, Cookie', 'X-Content-Type-Options': 'nosniff' }) })
  return Response.json(body, { status, headers })
}

function failure(req: PayloadRequest, error: unknown, what: string) {
  if (error instanceof GroupError) return json(req, { error: error.message }, error.status)
  req.payload.logger.error({ err: error }, what)
  return json(req, { error: 'Something went wrong. Please try again.' }, 500)
}

const clientAddress = (req: PayloadRequest) => req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local'

async function limit(req: PayloadRequest, key: string, maximum: number, windowMs: number) {
  const result = await consumePersistentRateLimit({ payload: req.payload, key: `home-groups:${key}`, maximum, windowMs })
  if (!result.allowed) throw new GroupError('Too many attempts. Please wait a little and try again.', 429)
}

async function readBody(req: PayloadRequest) {
  const raw = await req.text?.()
  if (!raw || raw.length > 8192) throw new GroupError('The form is empty or too large.')
  try { return JSON.parse(raw) as Record<string, unknown> } catch { throw new GroupError('The form could not be read.') }
}

async function church(req: PayloadRequest) {
  const communityId = await getConfiguredCommunityId(req.payload)
  if (!communityId) throw new GroupError('Church settings are unavailable.', 503)
  const doc = await req.payload.findByID({ collection: 'communities', id: communityId, depth: 0, overrideAccess: true, req })
  return { communityId, name: doc.name || 'Church', today: localDate(new Date(), canonicalTimeZone(doc.timeZone) || 'UTC') }
}

const visible = (group: HomeGroupRecord) => group.showOnWebsite !== false && group.active !== false

export const homeGroupEndpoints: Endpoint[] = [
  // The website's list: day, name, who it is for, leaders' names and the next meeting. No phones, emails or addresses.
  { path: '/community/groups', method: 'get', handler: async req => {
    try {
      const { communityId, name, today } = await church(req)
      const groups = sortGroups(((await req.payload.find({ collection: 'home-groups', overrideAccess: true, req, depth: 0, limit: 200, pagination: false,
        where: { community: { equals: communityId } } })).docs as unknown as HomeGroupRecord[]).filter(visible))
      const personIds = [...new Set(groups.flatMap(leaderIds))]
      const [people, weeks] = await Promise.all([
        personIds.length ? req.payload.find({ collection: 'people', overrideAccess: true, req, depth: 0, limit: 500, pagination: false,
          where: { id: { in: personIds } }, select: { fullName: true } }).then(result => result.docs as unknown as Array<{ id: number; fullName: string }>) : [],
        groups.length ? req.payload.find({ collection: 'home-group-weeks', overrideAccess: true, req, depth: 0, limit: 500, pagination: false,
          where: { and: [{ group: { in: groups.map(group => group.id) } }, { date: { greater_than_equal: today } }, { date: { less_than_equal: addDays(today, 6) } }] } })
          .then(result => result.docs as unknown as GroupWeekRecord[]) : [],
      ])
      const names = new Map(people.map(person => [person.id, person.fullName]))
      return json(req, { churchName: name, today, groups: groups.map(group => {
        const next = upcomingMeetingDates(group.weekday, today, 1)[0]
        return { id: group.id, name: group.name, weekday: group.weekday, audience: group.audience || 'all', description: group.description || null,
          leaders: leaderIds(group).map(id => names.get(id)).filter(Boolean), next: { date: next, ...weekStatus(group.id, next, weeks) } }
      }) })
    } catch (error) { return failure(req, error, 'Home groups failed') }
  } },

  // "I'd like to visit": emailed to the group's leaders (or the church's administrators when no leader has an email).
  { path: '/community/groups/:id/visit', method: 'post', handler: async req => {
    try {
      await limit(req, `ip:${clientAddress(req)}`, 10, HOUR)
      const body = await readBody(req)
      if (typeof body.website === 'string' && body.website.trim()) throw new GroupError('The form could not be sent.')
      const request = normalizeVisitRequest(body)
      if (typeof request === 'string') throw new GroupError(request)
      const { communityId, name } = await church(req)
      const group = await findGroup(req, communityId, req.routeParams?.id)
      if (!group || !visible(group)) throw new GroupError('This group is not taking visitors on the website right now.', 404)
      await limit(req, `visit:${group.id}:${request.contact.toLowerCase()}`, 3, 24 * HOUR)
      if (!servingEmailEnabled()) throw new GroupError('Requests cannot be sent right now. Please ask at church on Sunday.', 503)
      const leaders = leaderIds(group)
      let recipients = leaders.length ? ((await req.payload.find({ collection: 'people', overrideAccess: true, req, depth: 0, limit: 50, pagination: false,
        where: { id: { in: leaders } }, select: { email: true } })).docs as unknown as Array<{ email?: string | null }>).map(person => person.email).filter(Boolean) as string[] : []
      if (!recipients.length) {
        const managers = (await req.payload.find({ collection: 'memberships', overrideAccess: true, req, depth: 1, limit: 20, pagination: false,
          where: { and: [{ community: { equals: communityId } }, { role: { in: ['owner', 'admin'] } }] } })).docs as unknown as Array<{ user?: { email?: string } | number }>
        recipients = managers.map(row => typeof row.user === 'object' ? row.user?.email : undefined).filter(Boolean) as string[]
      }
      const content = visitRequestContent({ churchName: name, groupName: group.name, weekdayIndex: WEEKDAYS.indexOf(group.weekday), request })
      const replyTo = /@/.test(request.contact) ? request.contact : undefined
      let sent = 0
      for (const to of [...new Set(recipients)]) {
        try { await req.payload.sendEmail({ to, ...content, ...(replyTo ? { replyTo } : {}) }); sent++ } catch (error) { req.payload.logger.error({ err: error }, 'Visit request email failed') }
      }
      if (!sent) throw new GroupError('The request could not be sent. Please ask at church on Sunday.', 502)
      return json(req, { ok: true })
    } catch (error) { return failure(req, error, 'Visit request failed') }
  } },

  // Church managers can answer for a group from the workspace.
  { path: '/community/groups/:id/week', method: 'post', handler: async req => {
    try {
      const { communityId, today } = await church(req)
      const access = await communityRequestAccess(req.payload, req.headers, communityId)
      if (!access.manager) throw new GroupError('Sign in as a church owner, administrator or leader.', access.authenticated ? 403 : 401)
      const body = await readBody(req)
      const group = await findGroup(req, communityId, req.routeParams?.id)
      if (!group) throw new GroupError('This group was not found.', 404)
      const date = String(body.date || '')
      if (!validDate(date) || date < today || WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()] !== group.weekday) {
        throw new GroupError('Choose one of the group’s upcoming meeting days.')
      }
      const status = MEETING_STATUSES.includes(body.status as MeetingStatus) ? body.status as MeetingStatus : null
      await saveGroupWeek(req, communityId, group.id, date, status, body.note)
      return json(req, { ok: true })
    } catch (error) { return failure(req, error, 'Home group week failed') }
  } },
]
