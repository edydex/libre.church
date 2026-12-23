// Who may open the church workspace (the admin panel), and which of its pages. Owners and
// administrators see everything. Custom access opens the workspace only with a workspace checkbox
// (events, songs, media, service slides, sermons, live translation) and shows just those pages.
// Everyone else, team leaders and "Schedule people"/"Invite people" only included, uses the
// church app (libre.church). The server administrator may always enter.
import type { PayloadRequest } from 'payload'
import { getConfiguredCommunityId } from './configuredCommunity'
import { grants, permissionsOf, WORKSPACE_PERMISSIONS, type Permission } from './churchPermissions'

export type WorkspaceRole = 'server' | 'owner' | 'admin' | 'leader'
export type WorkspaceAccess = { role: WorkspaceRole | null; permissions: Set<Permission> }

/** This account's place in the church's workspace: role null when the workspace is not for them. */
export async function workspaceAccess(req: PayloadRequest): Promise<WorkspaceAccess> {
  const context = (req.context ||= {}) as Record<string, unknown>
  const user = req.user as { id?: number | string; systemRole?: string | null; collection?: string } | null | undefined
  const key = `heritage:workspace-access:${user?.id ?? 'anonymous'}`
  if (!context[key]) context[key] = (async (): Promise<WorkspaceAccess> => {
    const none = { role: null, permissions: new Set<Permission>() }
    if (!user?.id || (user.collection && user.collection !== 'users')) return none
    if (user.systemRole === 'system-admin') return { role: 'server', permissions: permissionsOf({ role: 'owner' }) }
    const communityId = await getConfiguredCommunityId(req.payload)
    if (!communityId) return none
    const membership = (await req.payload.find({ collection: 'memberships', depth: 0, limit: 1, overrideAccess: true, req,
      where: { and: [{ community: { equals: communityId } }, { user: { equals: user.id } }] } })).docs[0] as { role?: string | null; permissions?: unknown } | undefined
    const role = String(membership?.role || '')
    if (role === 'owner' || role === 'admin') return { role, permissions: permissionsOf(membership) }
    if (role === 'leader' && grants(membership, ...WORKSPACE_PERMISSIONS)) return { role, permissions: permissionsOf(membership) }
    return none
  })()
  return context[key] as Promise<WorkspaceAccess>
}

export async function workspaceRole(req: PayloadRequest): Promise<WorkspaceRole | null> {
  return (await workspaceAccess(req)).role
}

/** Payload's admin-panel door (the Users collection's `access.admin`). */
export async function canOpenWorkspace({ req }: { req: PayloadRequest }) {
  return Boolean(await workspaceRole(req))
}

/** Owners, administrators and the server administrator see the church administration pages. */
export const isWorkspaceAdministrator = (role: WorkspaceRole | null) => role === 'server' || role === 'owner' || role === 'admin'

/** The workspace pages, and the checkboxes that show each one (none listed: administrators only). */
export const WORKSPACE_PAGES: Record<string, Permission[]> = {
  '/admin/plan-service': ['services'],
  '/admin/live-translation': ['translation'],
  '/admin/prepare-sermon': ['sermons', 'own-sermons'],
  '/admin/sermon-publications': ['sermons'],
  '/admin/collections/songs': ['songs'],
  '/admin/song-report': ['songs'],
  '/admin/collections/sermons': ['sermons'],
  '/admin/collections/media': ['media'],
  '/admin/collections/events': ['events'],
  '/admin/sign-ups': ['events', 'signups'],
  '/admin/serving': ['schedule'],
  '/admin/people': [],
  '/admin/collections/reading-plans': [],
  '/admin/collections/books': [],
  '/admin/church-settings': [],
  '/admin/collections/gifts': [],
  '/admin/bible-translations': [],
}

/** May this person see this workspace page? Pages not listed are open to anyone in the workspace. */
export function mayOpenPage(access: WorkspaceAccess, href: string) {
  if (!access.role) return false
  if (isWorkspaceAdministrator(access.role)) return true
  const need = WORKSPACE_PAGES[href]
  if (!need) return true
  return need.some(permission => access.permissions.has(permission))
}
