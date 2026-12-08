// Who may sign in and what they may do, shown and changed from the People list.
// The rules live here so the page and the server agree; the server always re-checks them.
import { normalizePermissions, PERMISSIONS, type Permission } from './churchPermissions'

export type ChurchRole = 'owner' | 'admin' | 'leader' | 'member'
export const ASSIGNABLE_ROLES = ['member', 'leader', 'admin'] as const
export type AssignableRole = typeof ASSIGNABLE_ROLES[number]
export const isAssignableRole = (value: unknown): value is AssignableRole => ASSIGNABLE_ROLES.includes(value as AssignableRole)

/** The person making a change: their account, whether they run the server, and their role in this church. */
export type AccessActor = { userId: number | string | null; systemAdmin: boolean; role: ChurchRole | null }

/** Church owners and administrators (and the server's administrator) manage access. */
export function canManageAccess(actor: AccessActor) {
  return actor.systemAdmin || actor.role === 'owner' || actor.role === 'admin'
}

/** Why this change is not allowed, or null when it is. */
export function roleChangeProblem(actor: AccessActor, target: { userId: number | string; role: ChurchRole | null }, next: unknown) {
  if (!canManageAccess(actor)) return 'Only the church owner or an administrator can change access.'
  if (!isAssignableRole(next)) return 'Choose Basic, Custom or Administrator.'
  if (!actor.systemAdmin && String(target.userId) === String(actor.userId)) return 'You cannot change your own access. Ask another administrator.'
  if (target.role === 'owner' && !actor.systemAdmin) return 'Only the server administrator can change the owner’s access.'
  return null
}

export function inviteProblem(actor: AccessActor, role: unknown, email: string | null | undefined) {
  if (!canManageAccess(actor)) return 'Only the church owner or an administrator can send invitations.'
  if (!isAssignableRole(role)) return 'Choose Basic, Custom or Administrator.'
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Add an email address to this person first.'
  return null
}

export type PersonAccess =
  | { state: 'account'; role: ChurchRole | null; serverAdmin: boolean; self: boolean; permissions: Permission[] | null }
  | { state: 'invited'; role: AssignableRole; sentAt: string | null; invitationId: number; permissions: Permission[] | null }
  | { state: 'none'; canInvite: boolean }

type PersonRow = { id: number | string; email?: string | null; user?: unknown }
type AccountRow = { id: number | string; systemRole?: string | null }
type MembershipRow = { user?: unknown; role?: string | null; permissions?: unknown }
type InvitationRow = { id: number; email?: string | null; role?: string | null; active?: boolean | null; emailSentAt?: string | null; permissions?: unknown }

/** Custom access's checkboxes as the People page shows them (an unchanged older leader: every checkbox). */
export const customPermissions = (role: unknown, stored: unknown): Permission[] | null => role === 'leader' ? (normalizePermissions(stored) ?? [...PERMISSIONS]) : null

const idOf = (value: unknown) => value && typeof value === 'object' ? (value as { id?: unknown }).id ?? null : value ?? null
const emailKey = (value: unknown) => String(value || '').trim().toLowerCase()

/** Each directory person's access, plus active invitations that match no one in the directory. */
export function peopleAccess(people: PersonRow[], accounts: AccountRow[], memberships: MembershipRow[], invitations: InvitationRow[], actorUserId: number | string | null) {
  const roleByUser = new Map(memberships.map(row => [String(idOf(row.user)), row.role as ChurchRole]))
  const permissionsByUser = new Map(memberships.map(row => [String(idOf(row.user)), customPermissions(row.role, row.permissions)]))
  const serverAdmins = new Set(accounts.filter(row => row.systemRole === 'system-admin').map(row => String(row.id)))
  const activeInvites = new Map(invitations.filter(row => row.active).map(row => [emailKey(row.email), row]))
  const access: Record<string, PersonAccess> = {}
  const matched = new Set<string>()
  for (const person of people) {
    const userId = idOf(person.user)
    const email = emailKey(person.email)
    if (userId != null) {
      access[String(person.id)] = { state: 'account', role: roleByUser.get(String(userId)) || null, serverAdmin: serverAdmins.has(String(userId)),
        self: actorUserId != null && String(userId) === String(actorUserId), permissions: permissionsByUser.get(String(userId)) ?? null }
      if (email) matched.add(email)
      continue
    }
    const invitation = email ? activeInvites.get(email) : undefined
    if (invitation && isAssignableRole(invitation.role)) {
      access[String(person.id)] = { state: 'invited', role: invitation.role, sentAt: invitation.emailSentAt || null, invitationId: invitation.id,
        permissions: customPermissions(invitation.role, invitation.permissions) }
      matched.add(email)
    } else access[String(person.id)] = { state: 'none', canInvite: Boolean(email) }
  }
  const unmatched = [...activeInvites.entries()].filter(([email]) => !matched.has(email))
    .map(([email, row]) => ({ id: row.id, email, role: isAssignableRole(row.role) ? row.role : 'member', sentAt: row.emailSentAt || null }))
  return { access, unmatched }
}
