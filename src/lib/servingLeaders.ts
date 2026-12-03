// Team leaders: people named as leaders of a serving team can schedule that team (and change who
// is on it) without being church administrators. Their account reaches the team through its
// entry in the church directory (people.user).
import type { Access, FieldAccess, PayloadRequest, Where } from 'payload'
import { membershipCommunityIds } from '@/access'
import { refId } from './serving'

export const SERVING_MANAGER_ROLES = ['owner', 'admin', 'leader']

type Req = Parameters<Access>[0]['req'] | PayloadRequest

function remembered<T>(req: Req, key: string, load: () => Promise<T>): Promise<T> {
  const context = (req.context ||= {}) as Record<string, unknown>
  if (!context[key]) context[key] = load()
  return context[key] as Promise<T>
}

/** Churches where the signed-in account schedules every team (owner, administrator or church-wide leader). */
export function managedChurchIds(req: Req) {
  return remembered(req, `heritage:serving-managed:${req.user?.id ?? 'anonymous'}`, () => membershipCommunityIds(req, SERVING_MANAGER_ROLES))
}

/** The teams an account leads. `communityId` narrows it to one church. */
export function ledTeamIds(req: Req, userId: number | string | null | undefined = req.user?.id, communityId?: number | null) {
  if (userId == null) return Promise.resolve([] as number[])
  return remembered(req, `heritage:serving-led:${userId}:${communityId ?? 'any'}`, async () => {
    const people = await req.payload.find({ collection: 'people', depth: 0, limit: 50, overrideAccess: true, pagination: false, req,
      where: { and: [{ user: { equals: userId } }, ...(communityId ? [{ community: { equals: communityId } }] : [])] } })
    const personIds = people.docs.map(person => person.id)
    if (!personIds.length) return []
    const teams = await req.payload.find({ collection: 'teams', depth: 0, limit: 200, overrideAccess: true, pagination: false, req,
      where: { leaders: { in: personIds } } })
    return teams.docs.map(team => Number(team.id))
  })
}

const isServerAdmin = (req: Req) => req.user?.systemRole === 'system-admin'

/** Read or change a team: the church's managers, or (by `id`) a team the account leads. */
export const teamsOfManagersOrLeaders: Access = async ({ req }) => {
  if (isServerAdmin(req)) return true
  if (!req.user) return false
  const [churches, teams] = await Promise.all([managedChurchIds(req), ledTeamIds(req)])
  const clauses: Where[] = []
  if (churches.length) clauses.push({ community: { in: churches } })
  if (teams.length) clauses.push({ id: { in: teams } })
  return clauses.length ? { or: clauses } : false
}

/** Serving rows (assignments) of the church's managers' churches, or of teams the account leads. */
export const servingOfManagersOrLeaders: Access = async ({ req }) => {
  if (isServerAdmin(req)) return true
  if (!req.user) return false
  const [churches, teams] = await Promise.all([managedChurchIds(req), ledTeamIds(req)])
  const clauses: Where[] = []
  if (churches.length) clauses.push({ community: { in: churches } })
  if (teams.length) clauses.push({ team: { in: teams } })
  return clauses.length ? { or: clauses } : false
}

/** Creating: a manager, or someone who leads at least one team (the save hook checks which team). */
export const createByManagerOrLeader: Access = async ({ req }) => {
  if (isServerAdmin(req)) return true
  if (!req.user) return false
  const [churches, teams] = await Promise.all([managedChurchIds(req), ledTeamIds(req)])
  return churches.length > 0 || teams.length > 0
}

/** Date team choices are read by managers and team leaders alike; who may change what is checked on save. */
export const churchOfManagersOrLeaders: Access = async ({ req }) => {
  if (isServerAdmin(req)) return true
  if (!req.user) return false
  const [churches, teams] = await Promise.all([managedChurchIds(req), ledTeamIds(req)])
  if (churches.length) return { community: { in: churches } }
  if (!teams.length) return false
  const led = await req.payload.find({ collection: 'teams', depth: 0, limit: 200, overrideAccess: true, pagination: false, req,
    where: { id: { in: teams } } })
  const ids = [...new Set(led.docs.map(team => refId(team.community as never)).filter(Boolean))]
  return ids.length ? { community: { in: ids } } : false
}

/** A team's name, positions and leaders are the church managers' to change; team leaders change who is on it. */
export const managerOnlyField: FieldAccess = async ({ req, doc }) => {
  if (isServerAdmin(req)) return true
  if (!req.user) return false
  const churches = (await managedChurchIds(req)).map(String)
  const community = refId((doc as { community?: never } | undefined)?.community)
  return community ? churches.includes(String(community)) : churches.length > 0
}

/** Is this account allowed to schedule this team? */
export async function canScheduleTeam(req: Req, communityId: number, teamId: number) {
  if (isServerAdmin(req)) return true
  if (!req.user) return false
  const [churches, teams] = await Promise.all([managedChurchIds(req), ledTeamIds(req, req.user.id, communityId)])
  return churches.map(String).includes(String(communityId)) || teams.includes(teamId)
}
