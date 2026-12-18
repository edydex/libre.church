import { DefaultTemplate } from '@payloadcms/next/templates'
import type { AdminViewServerProps } from 'payload'
import { redirect } from 'next/navigation'
import { sql } from '@payloadcms/db-postgres'
import { workspacePageDoor } from '@/lib/workspacePageDoor'
import { workspaceAccess } from '@/lib/workspaceAccess'
import { organizedEvents } from '@/lib/eventOrganizers'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { storedRegistrationSettings } from '@/lib/eventRegistration'
import { transactionDatabase } from '@/lib/syncDatabase'
import SignupsWorkspace, { type SignupEvent } from './SignupsWorkspace'

// Sign-ups: every event that takes sign-ups (the church's own form or a Zeffy form), and for the
// chosen one who signed up, who paid, each person's answers, and adding, fixing or removing sign-ups.
export default async function Signups(props: AdminViewServerProps) {
  const { initPageResult } = props
  const { req } = initPageResult
  const door = await workspacePageDoor(initPageResult, '/admin/sign-ups')
  if (door || !req.user) redirect(door || '/admin/login')
  const community = await getConfiguredCommunityId(req.payload)
  const events: SignupEvent[] = []
  if (community) {
    const counts = new Map<number, number>()
    const result = await transactionDatabase(req).execute(sql`SELECT "event_id" AS "event", count(*)::int AS "count" FROM "event_registrations"
      WHERE "community_id" = ${Number(community)} GROUP BY "event_id"`)
    for (const row of (result.rows ?? []) as Array<{ event: number; count: number }>) counts.set(Number(row.event), Number(row.count))
    const found = await req.payload.find({ collection: 'events', req, overrideAccess: true, depth: 0, limit: 500, sort: '-startsAt',
      where: { community: { equals: community } }, select: { title: true, startsAt: true, registration: true, zeffyUrl: true, cancelled: true, recurrence: true } as never })
    // Every event's sign-ups with "All sign-ups"; otherwise the events this person organizes.
    const all = (await workspaceAccess(req)).permissions.has('signups')
    const organized = all ? null : await organizedEvents(req.payload, req.user.id, req)
    for (const doc of found.docs as any[]) {
      if (organized && !organized.has(Number(doc.id))) continue
      const settings = storedRegistrationSettings(doc.registration)
      const mode = settings?.enabled ? 'form' : doc.zeffyUrl ? 'zeffy' : 'off'
      const count = counts.get(Number(doc.id)) ?? 0
      if (mode === 'off' && !count) continue
      events.push({ id: Number(doc.id), title: String(doc.title || ''), startsAt: doc.startsAt || null, cancelled: Boolean(doc.cancelled), mode, settings, count })
    }
  }
  const params = (props.searchParams || {}) as Record<string, string | string[] | undefined>
  const wanted = Number(Array.isArray(params.event) ? params.event[0] : params.event)
  const now = Date.now()
  // The asked-for event, else the next one coming up, else the latest.
  const upcoming = [...events].filter(event => event.startsAt && Date.parse(event.startsAt) >= now - 86400000)
    .sort((a, b) => Date.parse(a.startsAt!) - Date.parse(b.startsAt!))[0]
  const initial = events.find(event => event.id === wanted)?.id ?? upcoming?.id ?? events[0]?.id ?? null
  return <DefaultTemplate i18n={props.i18n} locale={initPageResult.locale} params={props.params}
    payload={props.payload} permissions={initPageResult.permissions} req={req}
    searchParams={props.searchParams} user={req.user} viewActions={props.viewActions}
    viewType="sign-ups" visibleEntities={initPageResult.visibleEntities}>
    <SignupsWorkspace events={events} initialEvent={initial} />
  </DefaultTemplate>
}
