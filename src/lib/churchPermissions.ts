// What a person may do in their church, beyond being a member. Owners and administrators may do
// everything. A "Custom" person (stored as the `leader` role) may do what their checkboxes allow;
// a leader saved before the checkboxes existed (no list stored) keeps every checkbox, so nothing
// changes for them until an administrator untick something. Basic members have no checkboxes
// (team leaders still schedule and invite for their own teams).

export const PERMISSIONS = ['schedule', 'invite', 'events', 'signups', 'songs', 'media', 'services', 'sermons', 'own-sermons', 'translation'] as const
export type Permission = typeof PERMISSIONS[number]

/** The checkboxes, in the order the People screen shows them. */
export const PERMISSION_LABELS: Record<Permission, { label: string; means: string }> = {
  schedule: { label: 'Schedule people', means: 'Schedule every team, and change teams, positions and who is on them.' },
  invite: { label: 'Invite people', means: 'Invite people to the church app (as Basic members).' },
  events: { label: 'Events', means: 'Add events and change any event. They see sign-ups only for events they organize.' },
  signups: { label: 'All sign-ups', means: 'See and manage who signed up for every event.' },
  songs: { label: 'Songs', means: 'Add and change songs, and share them.' },
  media: { label: 'Media', means: 'Add and change pictures and videos in the media library.' },
  services: { label: 'Service slides', means: 'Plan whole services and pair SyncShow.' },
  sermons: { label: 'Sermons', means: 'Prepare and publish any sermon.' },
  'own-sermons': { label: 'Own sermons', means: 'Prepare the sermons where they are the preacher.' },
  translation: { label: 'Live translation', means: 'Change live translation settings and run it.' },
}

/** Checkboxes that work in the church workspace (the admin panel); the others are used in the church app. */
export const WORKSPACE_PERMISSIONS: Permission[] = ['events', 'signups', 'songs', 'media', 'services', 'sermons', 'own-sermons', 'translation']

export const isPermission = (value: unknown): value is Permission => (PERMISSIONS as readonly unknown[]).includes(value)

/** A clean list from a request or a stored value; null means "every checkbox" (and is only kept as null). */
export function normalizePermissions(value: unknown): Permission[] | null {
  if (value === null || value === undefined) return null
  if (!Array.isArray(value)) return []
  return PERMISSIONS.filter(permission => value.includes(permission))
}

type MembershipLike = { role?: string | null; permissions?: unknown } | null | undefined

/** Every checkbox this membership has. */
export function permissionsOf(membership: MembershipLike): Set<Permission> {
  const role = String(membership?.role || '')
  if (role === 'owner' || role === 'admin') return new Set(PERMISSIONS)
  if (role !== 'leader') return new Set()
  const listed = normalizePermissions(membership?.permissions)
  const set = new Set<Permission>(listed ?? PERMISSIONS)
  // Whoever prepares any sermon also prepares their own.
  if (set.has('sermons')) set.add('own-sermons')
  return set
}

export function grants(membership: MembershipLike, ...wanted: Permission[]) {
  const set = permissionsOf(membership)
  return wanted.some(permission => set.has(permission))
}

export const isAdministratorRole = (role: unknown) => role === 'owner' || role === 'admin'
