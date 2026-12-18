import { DefaultTemplate } from '@payloadcms/next/templates'
import type { AdminViewServerProps, CollectionSlug, PayloadRequest, SelectType } from 'payload'
import { redirect } from 'next/navigation'
import { workspacePageDoor } from '@/lib/workspacePageDoor'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { peopleAccess } from '@/lib/peopleAccess'
import type { HouseholdRecord, PersonRecord } from '@/lib/peopleProfiles'
import type { GroupWeekRecord, HomeGroupRecord } from '@/lib/homeGroups'
import { canonicalTimeZone, localDate } from '../../packages/calendar-core/index.js'
import PeopleDirectory from './PeopleDirectory'

async function readPages<T>(req: PayloadRequest, collection: CollectionSlug, select: SelectType, community?: number | null) {
  const docs: T[] = []
  let page = 1
  for (;;) {
    const result = await req.payload.find({ collection, req, overrideAccess: false, depth: 0,
      limit: 250, page, select, ...(community ? { where: { community: { equals: community } } } : {}) })
    docs.push(...result.docs as unknown as T[])
    if (!result.hasNextPage) return docs
    page += 1
  }
}

const PERSON_FIELDS = { firstName: true, lastName: true, preferredName: true, fullName: true, status: true, gender: true,
  household: true, householdRole: true, email: true, phone: true, birthDate: true, memberSince: true, baptismDate: true,
  user: true, notes: true } as const
const HOUSEHOLD_FIELDS = { name: true, phone: true, address: true } as const

/** Each directory person's access, read without access rules (only roles and invitation state are kept). */
async function churchAccess(req: PayloadRequest, community: number, people: PersonRecord[]) {
  const all = async (collection: CollectionSlug, select: SelectType, where: Record<string, unknown>) => {
    const docs: any[] = []
    for (let page = 1; ; page++) {
      const result = await req.payload.find({ collection, req, overrideAccess: true, depth: 0, limit: 250, page, select, where: where as any })
      docs.push(...result.docs)
      if (!result.hasNextPage) return docs
    }
  }
  const userIds = [...new Set(people.map(person => person.user && typeof person.user === 'object' ? (person.user as any).id : person.user).filter(Boolean))]
  const [accounts, memberships, invitations] = await Promise.all([
    userIds.length ? all('users', { systemRole: true }, { id: { in: userIds } }) : Promise.resolve([]),
    all('memberships', { user: true, role: true, permissions: true }, { community: { equals: community } }),
    all('community-invites', { email: true, role: true, active: true, emailSentAt: true, permissions: true }, { community: { equals: community } }),
  ])
  return peopleAccess(people as any, accounts, memberships, invitations, req.user?.id ?? null)
}

export default async function People(props: AdminViewServerProps) {
  const { initPageResult } = props
  const { req } = initPageResult
  const door = await workspacePageDoor(initPageResult, '/admin/people')
  if (door || !req.user) redirect(door || '/admin/login')
  const systemAdmin = req.user.systemRole === 'system-admin'
  const community = await getConfiguredCommunityId(req.payload)
  const role = community ? (await req.payload.find({ collection: 'memberships', req, overrideAccess: true, depth: 0, limit: 1,
    where: { and: [{ community: { equals: community } }, { user: { equals: req.user.id } }] } })).docs[0]?.role ?? null : null
  const canView = systemAdmin || ['owner', 'admin', 'leader'].includes(String(role))
  const canEdit = systemAdmin || ['owner', 'admin'].includes(String(role))
  const requested = (await props.searchParams)?.tab
  const tab = requested === 'households' || requested === 'groups' ? requested : 'people'
  // Access rules still apply to every read below: leaders never receive private notes.
  const [people, households] = canView && community ? await Promise.all([
    readPages<PersonRecord>(req, 'people', PERSON_FIELDS, community),
    readPages<HouseholdRecord>(req, 'households', HOUSEHOLD_FIELDS, community),
  ]) : [[], []]
  // Home groups and their answers from today on; leaders and administrators manage them.
  const church = community ? await req.payload.findByID({ collection: 'communities', id: community, depth: 0, overrideAccess: true, req }) : null
  const today = localDate(new Date(), canonicalTimeZone(church?.timeZone) || 'UTC')
  const [homeGroups, groupWeeks] = canView && community ? await Promise.all([
    readPages<HomeGroupRecord>(req, 'home-groups', { name: true, weekday: true, audience: true, description: true, leaders: true, showOnWebsite: true, active: true }, community),
    readPages<GroupWeekRecord>(req, 'home-group-weeks', { group: true, date: true, status: true, note: true }, community)
      .then(rows => rows.filter(row => row.date >= today)),
  ]) : [[], []]
  // Access (who signs in, as what) sits next to each person. Only roles, invitation state and the
  // server-administrator flag leave the server; account details and tokens never do.
  const accessData = canView && community ? await churchAccess(req, community, people) : { access: {}, unmatched: [] }
  return <DefaultTemplate i18n={props.i18n} locale={initPageResult.locale} params={props.params}
    payload={props.payload} permissions={initPageResult.permissions} req={req}
    searchParams={props.searchParams} user={req.user} viewActions={props.viewActions}
    viewType="people" visibleEntities={initPageResult.visibleEntities}>
    <PeopleDirectory people={people} households={households} access={accessData.access} unmatchedInvitations={accessData.unmatched}
      canView={canView} canEdit={canEdit} canManageAccess={canEdit} churchConfigured={community != null} initialTab={tab}
      homeGroups={{ groups: homeGroups, weeks: groupWeeks, today }} />
  </DefaultTemplate>
}
