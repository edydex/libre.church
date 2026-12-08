import { DefaultTemplate } from '@payloadcms/next/templates'
import type { AdminViewServerProps, CollectionSlug, PayloadRequest, SelectType, Where } from 'payload'
import { redirect } from 'next/navigation'
import { workspacePageDoor } from '@/lib/workspacePageDoor'
import { grants } from '@/lib/churchPermissions'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import {
  assignmentsFor, parseServiceKey, refId, SCHEDULE_DAYS, RECENT_DAYS, servingServices, teamMemberIds, teamPositions,
  type AssignmentRecord, type BlockoutRecord, type DateTeamsRecord, type EventRecord, type PlannedService, type TeamRecord,
} from '@/lib/serving'
import { ledTeamIds } from '@/lib/servingLeaders'
import { servingEmailEnabled } from '@/lib/servingEmail'
import { addDays, canonicalTimeZone, localDate, validDate } from '../../packages/calendar-core/index.js'
import ServingWorkspace, { type ServingPerson, type ServingTab, type ServingTeam } from './ServingWorkspace'

// Team leaders cannot read the whole directory or every team's schedule through the API, but this
// page needs names, away dates and other teams' rows to suggest who is free; it reads those itself
// and hands the leader only names, dates and positions.
async function readAll<T>(req: PayloadRequest, collection: CollectionSlug, where: Where, select?: SelectType, overrideAccess = false) {
  const docs: T[] = []
  for (let page = 1; ; page += 1) {
    const result = await req.payload.find({ collection, req, overrideAccess, depth: 0, limit: 250, page, where, select })
    docs.push(...result.docs as unknown as T[])
    if (!result.hasNextPage) return docs
  }
}

export default async function Serving(props: AdminViewServerProps) {
  const { initPageResult } = props
  const { req } = initPageResult
  const door = await workspacePageDoor(initPageResult, '/admin/serving')
  if (door || !req.user) redirect(door || '/admin/login')
  const systemAdmin = req.user.systemRole === 'system-admin'
  const community = await getConfiguredCommunityId(req.payload)
  const membership = community ? (await req.payload.find({ collection: 'memberships', req, overrideAccess: true, depth: 0, limit: 1,
    where: { and: [{ community: { equals: community } }, { user: { equals: req.user.id } }] } })).docs[0] : null
  // Owners, administrators and "Schedule people" schedule every team.
  const canManage = Boolean(community) && (systemAdmin || grants(membership as never, 'schedule'))
  // Someone named as a team leader schedules just their own teams.
  const ledTeams = community && !canManage ? await ledTeamIds(req, req.user.id, community) : []
  const canSchedule = canManage || ledTeams.length > 0

  const params = (await props.searchParams) || {}
  const requestedTab = String(params.tab || '')
  const tab: ServingTab = requestedTab === 'teams' || requestedTab === 'away' ? requestedTab : 'schedule'
  const church = community ? await req.payload.findByID({ collection: 'communities', id: community, depth: 0, overrideAccess: true, req }) : null
  const today = localDate(new Date(), canonicalTimeZone(church?.timeZone) || 'UTC')
  // A link to one service (for example from a "cannot serve" email) opens the weeks that include it.
  const wanted = parseServiceKey(params.service)
  let from = validDate(params.from) ? String(params.from) : today
  if (!validDate(params.from) && wanted && (wanted.date < today || wanted.date > addDays(today, SCHEDULE_DAYS - 1))) from = wanted.date
  const to = addDays(from, SCHEDULE_DAYS - 1)

  let data = {
    services: [] as PlannedService[], teams: [] as ServingTeam[], people: [] as ServingPerson[],
    assignments: [] as AssignmentRecord[], blockouts: [] as BlockoutRecord[],
  }
  if (canSchedule && community) {
    const inChurch = { community: { equals: community } }
    const leader = !canManage
    const [events, teams, people, assignments, blockouts, plans] = await Promise.all([
      readAll<EventRecord>(req, 'events', inChurch, undefined, leader),
      readAll<TeamRecord & { leaders?: unknown[] }>(req, 'teams', inChurch, { name: true, description: true, positions: true, members: true, leaders: true }, leader),
      readAll<{ id: number; fullName: string; firstName: string; lastName?: string | null; status?: string | null; email?: string | null; phone?: string | null }>(req, 'people', inChurch, { fullName: true, firstName: true, lastName: true, status: true, email: true, phone: true }, leader),
      readAll<AssignmentRecord>(req, 'serving-assignments', { and: [inChurch,
        { date: { greater_than_equal: addDays(from, -RECENT_DAYS) } }, { date: { less_than_equal: to } }] }, undefined, leader),
      readAll<BlockoutRecord>(req, 'serving-blockouts', { and: [inChurch,
        { endDate: { greater_than_equal: from < today ? from : today } }] }, undefined, leader),
      readAll<DateTeamsRecord>(req, 'serving-date-teams', { and: [inChurch,
        { date: { greater_than_equal: from } }, { date: { less_than_equal: to } }] }),
    ])
    const led = new Set(ledTeams)
    const services = servingServices(events, plans, assignments, from, SCHEDULE_DAYS)
    data = {
      // A team leader sees the dates their teams serve (or where their teams still have people scheduled).
      services: leader ? services.filter(service => service.teams.some(id => led.has(id))
        || assignmentsFor(service, assignments).some(row => led.has(refId(row.team) ?? 0))) : services,
      teams: teams.map(team => ({ id: team.id, name: team.name, description: team.description || null,
        positions: teamPositions(team), members: teamMemberIds(team), leaders: (team.leaders || []).map(value => refId(value as number)).filter(Boolean) as number[] }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      people: people.map(person => ({ id: person.id, fullName: person.fullName, firstName: person.firstName, lastName: person.lastName || null,
        status: person.status, hasEmail: Boolean(person.email), phone: leader ? null : person.phone || null })),
      assignments: assignments.map(row => ({ id: row.id, event: row.event, date: row.date, team: row.team, positionId: row.positionId,
        position: row.position, person: row.person, status: row.status, requestedAt: row.requestedAt || null,
        respondedAt: row.respondedAt || null, note: row.note || null })),
      blockouts: blockouts.map(row => ({ id: row.id, person: row.person, startDate: row.startDate, endDate: row.endDate, reason: leader ? null : row.reason || null })),
    }
  }
  const selected = data.services.find(service => wanted && service.eventId === wanted.eventId && service.date === wanted.date)
    ?? data.services.find(service => service.date >= today) ?? data.services[0] ?? null

  return <DefaultTemplate i18n={props.i18n} locale={initPageResult.locale} params={props.params}
    payload={props.payload} permissions={initPageResult.permissions} req={req}
    searchParams={props.searchParams} user={req.user} viewActions={props.viewActions}
    viewType="serving" visibleEntities={initPageResult.visibleEntities}>
    <ServingWorkspace key={from} canManage={canManage} ledTeams={ledTeams} churchConfigured={community != null} emailEnabled={servingEmailEnabled()}
      today={today} from={from} to={to} initialTab={tab} initialService={selected?.key ?? null} {...data} />
  </DefaultTemplate>
}
