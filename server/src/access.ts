import type { Access, FieldAccess, Where } from 'payload'
import { grants, isAdministratorRole, type Permission } from '@/lib/churchPermissions'
import { organizedEvents } from '@/lib/eventOrganizers'

export const isSystemAdmin: Access = ({ req }) => req.user?.systemRole === 'system-admin'
export const isAuthenticated: Access = ({ req }) => Boolean(req.user)
export const updateRelationAsSystemAdmin: FieldAccess = ({ req }) => req.user?.systemRole === 'system-admin'

export async function membershipCommunityIds(req: Parameters<Access>[0]['req'], roles?: string[]) {
  if (!req.user) return []
  const result = await req.payload.find({
    collection: 'memberships',
    depth: 0,
    limit: 500,
    overrideAccess: true,
    where: {
      and: [
        { user: { equals: req.user.id } },
        ...(roles?.length ? [{ role: { in: roles } }] : []),
      ],
    },
  })
  return result.docs.map(row => typeof row.community === 'object' ? row.community.id : row.community)
}

/** This account's memberships (church, role and checkboxes), remembered for the request. */
export function membershipRows(req: Parameters<Access>[0]['req']) {
  if (!req.user) return Promise.resolve([] as Array<{ community: number | string; role: string | null; permissions: unknown }>)
  const context = (req.context ||= {}) as Record<string, unknown>
  const key = `heritage:membership-rows:${req.user.id}`
  if (!context[key]) context[key] = req.payload.find({ collection: 'memberships', depth: 0, limit: 500, overrideAccess: true, pagination: false,
    where: { user: { equals: req.user.id } } }).then(result => result.docs.map(row => ({
    community: (typeof row.community === 'object' ? row.community.id : row.community) as number | string,
    role: (row.role as string | null) ?? null, permissions: (row as { permissions?: unknown }).permissions ?? null })))
  return context[key] as Promise<Array<{ community: number | string; role: string | null; permissions: unknown }>>
}

/** Churches where this account has any of these checkboxes (owners and administrators have them all). */
export async function permittedCommunityIds(req: Parameters<Access>[0]['req'], permissions: Permission[]) {
  return (await membershipRows(req)).filter(row => grants(row, ...permissions)).map(row => row.community)
}

/** Churches where this account is an owner or administrator. */
export async function administeredCommunityIds(req: Parameters<Access>[0]['req']) {
  return (await membershipRows(req)).filter(row => isAdministratorRole(row.role)).map(row => row.community)
}

/** Read, change or delete a church's records with any of these checkboxes. */
export const canManage = (...permissions: Permission[]): Access => async ({ req }) => {
  if (req.user?.systemRole === 'system-admin') return true
  const communityIds = await permittedCommunityIds(req, permissions)
  return communityIds.length ? { community: { in: communityIds } } : false
}

/** Add a record to a church with any of these checkboxes. */
export const canCreate = (...permissions: Permission[]): Access => async ({ req, data }) => {
  if (req.user?.systemRole === 'system-admin') return true
  const communityIds = await permittedCommunityIds(req, permissions)
  const communityId = relationId(data?.community)
  if (!communityId) return communityIds.length > 0
  return communityIds.map(String).includes(communityId)
}

const either = (clauses: Where[]): Where | false => clauses.length === 0 ? false : clauses.length === 1 ? clauses[0] : { or: clauses }

/** Change an event: "Events" reaches every event of the church; an event's own organizers reach that event. */
export const canEditEvents: Access = async ({ req }) => {
  if (req.user?.systemRole === 'system-admin') return true
  if (!req.user) return false
  const communityIds = await permittedCommunityIds(req, ['events'])
  const organized = [...(await organizedEvents(req.payload, req.user.id, req))].filter(([, role]) => role === 'organizer').map(([id]) => id)
  return either([...(communityIds.length ? [{ community: { in: communityIds } }] : []), ...(organized.length ? [{ id: { in: organized } }] : [])])
}

/** Sign-ups: "All sign-ups" reaches every event's; each event's organizers (either role) reach its own. */
export const canSeeSignups: Access = async ({ req }) => {
  if (req.user?.systemRole === 'system-admin') return true
  if (!req.user) return false
  const communityIds = await permittedCommunityIds(req, ['signups'])
  const organized = [...(await organizedEvents(req.payload, req.user.id, req)).keys()]
  return either([...(communityIds.length ? [{ community: { in: communityIds } }] : []), ...(organized.length ? [{ event: { in: organized } }] : [])])
}

/**
 * Who may choose an event's organizers: administrators, "All sign-ups", and the event's own
 * organizers (not "sign-ups only"). Anyone who may add an event names its first organizers.
 */
export const canChooseOrganizers: FieldAccess = async ({ req, doc, data }) => {
  if (req.user?.systemRole === 'system-admin') return true
  if (!req.user) return false
  // A new event: whoever may add it (the collection's create access) names its organizers.
  const id = Number((doc as { id?: unknown } | undefined)?.id)
  if (!Number.isSafeInteger(id) || id < 1) return true
  const community = relationId((doc as { community?: unknown } | undefined)?.community ?? (data as { community?: unknown } | undefined)?.community)
  const row = (await membershipRows(req)).find(item => String(item.community) === String(community))
  if (row && (isAdministratorRole(row.role) || grants(row, 'signups'))) return true
  return (await organizedEvents(req.payload, req.user.id, req)).get(id) === 'organizer'
}

/** Service documents: whole service plans need "Service slides"; sermon slides need "Sermons". */
export const manageServiceDocuments: Access = async ({ req }) => {
  if (req.user?.systemRole === 'system-admin') return true
  const [services, sermons] = await Promise.all([permittedCommunityIds(req, ['services']), permittedCommunityIds(req, ['sermons'])])
  const clauses: Where[] = []
  if (services.length) clauses.push({ and: [{ community: { in: services } }, { purpose: { not_equals: 'sermon' } }] })
  if (sermons.length) clauses.push({ and: [{ community: { in: sermons } }, { purpose: { equals: 'sermon' } }] })
  if (!clauses.length) return false
  return clauses.length === 1 ? clauses[0] : { or: clauses }
}

/** Church administration that has no checkbox (books, reading plans, home groups): owners and administrators. */
export const manageAsAdministrator: Access = async ({ req }) => {
  if (req.user?.systemRole === 'system-admin') return true
  const communityIds = await administeredCommunityIds(req)
  return communityIds.length ? { community: { in: communityIds } } : false
}

export const createAsAdministrator: Access = async ({ req, data }) => {
  if (req.user?.systemRole === 'system-admin') return true
  const communityIds = await administeredCommunityIds(req)
  const communityId = relationId(data?.community)
  if (!communityId) return communityIds.length > 0
  return communityIds.map(String).includes(communityId)
}

export const readPublishedOrMember: Access = async ({ req }) => {
  if (req.user?.systemRole === 'system-admin') return true
  const communityIds = await membershipCommunityIds(req)
  const clauses: Where[] = [{ status: { equals: 'published' } }]
  if (communityIds.length) clauses.push({ community: { in: communityIds } })
  return { or: clauses }
}

function relationId(value: unknown) {
  if (value && typeof value === 'object' && 'id' in value) return String(value.id)
  return value == null ? '' : String(value)
}

export const createMemberCommunityContent: Access = async ({ req, data }) => {
  if (req.user?.systemRole === 'system-admin') return true
  const communityIds = await membershipCommunityIds(req)
  const communityId = relationId(data?.community)
  if (!communityId) return communityIds.length > 0
  return communityIds.map(String).includes(communityId)
}

export const readCommunityMembership: Access = async ({ req }) => {
  if (req.user?.systemRole === 'system-admin') return true
  if (!req.user) return false
  return { user: { equals: req.user.id } }
}

export const readMemberCommunityContent: Access = async ({ req }) => {
  if (req.user?.systemRole === 'system-admin') return true
  if (!req.user) return false
  const communityIds = await membershipCommunityIds(req)
  if (!communityIds.length) return false
  return { community: { in: communityIds } }
}

// Raw library records are for church managers. Public readers receive only the
// explicit Songbook publication snapshot through the public content routes.
export const readSongsByVisibility: Access = canManage('songs', 'services')

export const readSharedPlanNotes: Access = async ({ req }) => {
  if (req.user?.systemRole === 'system-admin') return true
  if (!req.user) return false
  const communityIds = await membershipCommunityIds(req)
  const leaderCommunityIds = await membershipCommunityIds(req, ['owner', 'admin', 'leader'])
  const where: Where = {
    or: [
      { author: { equals: req.user.id } },
      {
        community: { in: communityIds },
        visibility: { equals: 'shared' },
      },
      ...(leaderCommunityIds.length ? [{
        community: { in: leaderCommunityIds },
        visibility: { equals: 'leaders' },
      }] : []),
    ],
  }
  return where
}

export const readBooksByVisibility: Access = async ({req}) => {
 if(req.user?.systemRole==='system-admin')return true
 const members=await membershipCommunityIds(req), managers=await membershipCommunityIds(req,['owner','admin','leader'])
 const where:Where={or:[{and:[{status:{equals:'published'}},{or:[{visibility:{equals:'public'}},...(members.length?[{community:{in:members}}]:[])]}]},...(managers.length?[{community:{in:managers}}]:[])]}
 return where
}

// People and households hold private contact details (including children's).
// Owners and church administrators manage them; leaders may look people up
// (for example to schedule volunteers) but cannot change them or read notes.
const PEOPLE_VIEW_ROLES = ['owner', 'admin', 'leader']
const PEOPLE_EDIT_ROLES = ['owner', 'admin']

/** Membership lookups repeat for every field and document; remember them for this request. */
function requestCommunityIds(req: Parameters<Access>[0]['req'], roles: string[]) {
  const context = (req.context ||= {}) as Record<string, unknown>
  const key = `heritage:community-ids:${req.user?.id ?? 'anonymous'}:${roles.join(',')}`
  if (!context[key]) context[key] = membershipCommunityIds(req, roles)
  return context[key] as Promise<Array<number | string>>
}

export const readChurchPeople: Access = async ({ req }) => {
  if (req.user?.systemRole === 'system-admin') return true
  const communityIds = await requestCommunityIds(req, PEOPLE_VIEW_ROLES)
  return communityIds.length ? { community: { in: communityIds } } : false
}

export const manageChurchPeople: Access = async ({ req }) => {
  if (req.user?.systemRole === 'system-admin') return true
  const communityIds = await requestCommunityIds(req, PEOPLE_EDIT_ROLES)
  return communityIds.length ? { community: { in: communityIds } } : false
}

export const createChurchPeople: Access = async ({ req, data }) => {
  if (req.user?.systemRole === 'system-admin') return true
  const communityIds = await requestCommunityIds(req, PEOPLE_EDIT_ROLES)
  const communityId = relationId(data?.community)
  if (!communityId) return communityIds.length > 0
  return communityIds.map(String).includes(communityId)
}

/** Private notes: only owners and church administrators of that church. */
export const churchPeopleEditorField: FieldAccess = async ({ req, doc, data, siblingData }) => {
  if (req.user?.systemRole === 'system-admin') return true
  if (!req.user) return false
  const communityIds = await requestCommunityIds(req, PEOPLE_EDIT_ROLES)
  const communityId = relationId(doc?.community ?? data?.community ?? siblingData?.community)
  if (!communityId) return communityIds.length > 0
  return communityIds.map(String).includes(communityId)
}

/**
 * Church events: owners, administrators and leaders see every event of their
 * church; other members see everything except "Leaders only" events.
 */
export const readChurchEvents: Access = async ({ req }) => {
  if (req.user?.systemRole === 'system-admin') return true
  if (!req.user) return false
  const [all, managed] = await Promise.all([membershipCommunityIds(req), membershipCommunityIds(req, ['owner', 'admin', 'leader'])])
  if (!all.length) return false
  const managedIds = managed.map(String)
  const memberOnly = all.filter(id => !managedIds.includes(String(id)))
  const clauses: Where[] = []
  if (managed.length) clauses.push({ community: { in: managed } })
  if (memberOnly.length) clauses.push({ and: [{ community: { in: memberOnly } }, { visibility: { not_equals: 'leaders' } }] })
  return clauses.length === 1 ? clauses[0] : { or: clauses }
}
