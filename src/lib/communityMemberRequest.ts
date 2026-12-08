import type { Payload } from 'payload'
import { grants, permissionsOf, type Permission } from '@/lib/churchPermissions'

const none = () => false
const every = () => true

export async function communityRequestAccess(
  payload: Payload,
  headers: Headers,
  communityId: number | string,
) {
  const { user } = await payload.auth({ headers })
  if (!user) return { authenticated: false, manager: false, administrator: false, can: none as (...wanted: Permission[]) => boolean, permissions: new Set<Permission>(), user: null }
  if (user.systemRole === 'system-admin') return { authenticated: true, manager: true, administrator: true, can: every as (...wanted: Permission[]) => boolean, permissions: permissionsOf({ role: 'owner' }), user }

  const membership = (await payload.find({
    collection: 'memberships',
    depth: 0,
    limit: 1,
    overrideAccess: true,
    where: {
      and: [
        { user: { equals: user.id } },
        { community: { equals: communityId } },
      ],
    },
  })).docs[0]
  return {
    authenticated: Boolean(membership),
    // Owners, administrators and Custom (leader) members: they may see "leaders only" things.
    manager: Boolean(membership && ['owner', 'admin', 'leader'].includes(String(membership.role))),
    administrator: Boolean(membership && ['owner', 'admin'].includes(String(membership.role))),
    // What their checkboxes allow (owners and administrators: everything).
    can: (...wanted: Permission[]) => grants(membership as never, ...wanted),
    permissions: permissionsOf(membership as never),
    user,
  }
}

export async function isCommunityMemberRequest(
  payload: Payload,
  headers: Headers,
  communityId: number | string,
): Promise<boolean> {
  return (await communityRequestAccess(payload, headers, communityId)).authenticated
}
