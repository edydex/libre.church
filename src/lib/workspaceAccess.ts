// Who may open the church workspace (the admin panel). Church owners, administrators and leaders
// work there; everyone else, team leaders included, uses the church app (libre.church), where
// their serving, the calendar and songs are. The server administrator may always enter.
import type { PayloadRequest } from 'payload'
import { getConfiguredCommunityId } from './configuredCommunity'

export const WORKSPACE_ROLES = ['owner', 'admin', 'leader'] as const
export type WorkspaceRole = 'server' | typeof WORKSPACE_ROLES[number]

/** This account's role in the church's workspace, or null when the workspace is not for them. */
export async function workspaceRole(req: PayloadRequest): Promise<WorkspaceRole | null> {
  const user = req.user as { id?: number | string; systemRole?: string | null; collection?: string } | null | undefined
  if (!user?.id || (user.collection && user.collection !== 'users')) return null
  if (user.systemRole === 'system-admin') return 'server'
  const communityId = await getConfiguredCommunityId(req.payload)
  if (!communityId) return null
  const membership = (await req.payload.find({ collection: 'memberships', depth: 0, limit: 1, overrideAccess: true, req,
    where: { and: [{ community: { equals: communityId } }, { user: { equals: user.id } }] } })).docs[0] as { role?: string | null } | undefined
  const role = String(membership?.role || '')
  return (WORKSPACE_ROLES as readonly string[]).includes(role) ? role as WorkspaceRole : null
}

/** Payload's admin-panel door (the Users collection's `access.admin`). */
export async function canOpenWorkspace({ req }: { req: PayloadRequest }) {
  return Boolean(await workspaceRole(req))
}

/** Owners, administrators and the server administrator see the church administration pages. */
export const isWorkspaceAdministrator = (role: WorkspaceRole | null) => role === 'server' || role === 'owner' || role === 'admin'
