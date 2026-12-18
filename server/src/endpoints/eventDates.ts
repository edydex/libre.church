import { normalizeOrganizers } from '@/lib/eventOrganizers'
import { commitTransaction, headersWithCors, initTransaction, killTransaction, type Endpoint, type PayloadRequest } from 'payload'
import { canonicalTimeZone, eventOccurrences, validDate } from '../../packages/calendar-core/index.js'
import { relationId } from '@/lib/peopleProfiles'
import { teamsOn, type DateTeamsRecord, type EventRecord } from '@/lib/serving'

class DateError extends Error {
  constructor(readonly status: number, message: string, readonly extra: Record<string, unknown> = {}) { super(message) }
}

function json(req: PayloadRequest, body: unknown, status = 200) {
  const headers = headersWithCors({ req, headers: new Headers({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }) })
  return Response.json(body, { status, headers })
}

/**
 * Give one date of a repeating event its own one-time event: its own page, sign-ups, Zeffy
 * form and files. The new event starts as that date looks now (including its date change);
 * files pinned to that date and the people serving on it move with it; the series skips the
 * date from then on. Everything happens together or not at all.
 */
export async function separateDateResponse(req: PayloadRequest) {
  let started = false
  try {
    const { user } = await req.payload.auth({ headers: req.headers })
    if (!user) throw new DateError(401, 'Sign in as a church leader.')
    const seriesId = Number(req.routeParams?.id)
    const date = String(req.routeParams?.date || '')
    if (!Number.isSafeInteger(seriesId) || seriesId < 1 || !validDate(date)) throw new DateError(400, 'Choose a date of a repeating event.')
    started = await initTransaction(req)
    // Read and change the series as the signed-in person, so the usual event permissions apply.
    const series = await req.payload.findByID({ collection: 'events', id: seriesId, depth: 0, overrideAccess: false, user, req, disableErrors: true }) as Record<string, any> | null
    if (!series) throw new DateError(404, 'That event was not found.')
    if (!series.recurrence || series.recurrence === 'none') throw new DateError(400, 'Only a repeating event has dates to separate.')
    const exceptions: Array<Record<string, any>> = Array.isArray(series.exceptions) ? series.exceptions : []
    const existing = exceptions.find(row => row.date === date && row.separateEvent)
    if (existing) throw new DateError(409, 'This date already has its own page.', { id: relationId(existing.separateEvent) })
    const zone = canonicalTimeZone(series.timeZone) || 'UTC'
    const occurrence = eventOccurrences({ ...series, timeZone: zone }, date, date, { includeCancelled: true }).find(item => item.date === date)
    if (!occurrence) throw new DateError(400, 'That is not one of this event’s dates.')
    if (occurrence.cancelled) throw new DateError(400, 'This date is cancelled. Restore it first with Undo the change.')

    // The teams serving that date keep serving it on its own page.
    const plans = req.payload.collections?.['serving-date-teams'] ? (await req.payload.find({ collection: 'serving-date-teams', depth: 0, limit: 1,
      overrideAccess: true, req, where: { and: [{ event: { equals: seriesId } }, { date: { equals: date } }] } })).docs as unknown as DateTeamsRecord[] : []
    const servingTeams = teamsOn({ ...series, id: seriesId } as EventRecord, date, plans).teams.map(team => ({ teams: [team] }))

    const created = await req.payload.create({ collection: 'events', overrideAccess: false, user, req, data: {
      community: relationId(series.community), title: occurrence.title, allDay: Boolean(series.allDay),
      startsAt: occurrence.startsAt, endsAt: occurrence.endsAt ?? null, timeZone: zone,
      location: occurrence.location ?? null, address: occurrence.address ?? null,
      description: [series.description, occurrence.note].filter(Boolean).join('\n\n') || null,
      visibility: series.visibility || 'inherit', url: series.url ?? null, rsvpEnabled: series.rsvpEnabled ?? true,
      defaultReminderMinutes: series.defaultReminderMinutes ?? null, recurrence: 'none', servingTeams,
      // The series' organizers run its separated date too.
      organizers: normalizeOrganizers(series.organizers),
    } as any }) as Record<string, any>
    for (const plan of plans) await req.payload.delete({ collection: 'serving-date-teams', id: plan.id!, overrideAccess: true, req, context: { moveServingToEvent: created.id } })

    await req.payload.update({ collection: 'events', id: seriesId, overrideAccess: false, user, req, data: {
      exceptions: [...exceptions.filter(row => row.date !== date), { date, cancelled: false, separateEvent: created.id }],
    } as any })

    // What belonged to that date goes with it.
    let files = 0, serving = 0
    if (req.payload.collections?.['event-files']) {
      const rows = (await req.payload.find({ collection: 'event-files', depth: 0, limit: 500, overrideAccess: true, req,
        where: { and: [{ event: { equals: seriesId } }, { date: { equals: date } }] } })).docs
      for (const row of rows) {
        await req.payload.update({ collection: 'event-files', id: row.id, overrideAccess: true, req, context: { moveEventFile: true },
          data: { event: created.id, date: null } as any })
        files++
      }
    }
    if (req.payload.collections?.['serving-assignments']) {
      const rows = (await req.payload.find({ collection: 'serving-assignments', depth: 0, limit: 500, overrideAccess: true, req,
        where: { and: [{ event: { equals: seriesId } }, { date: { equals: date } }] } })).docs
      for (const row of rows) {
        await req.payload.update({ collection: 'serving-assignments', id: row.id, overrideAccess: true, req,
          context: { moveServingToEvent: created.id }, data: { event: created.id } as any })
        serving++
      }
    }
    if (started) await commitTransaction(req)
    return json(req, { id: created.id, files, serving })
  } catch (error) {
    if (started) await killTransaction(req)
    if (error instanceof DateError) return json(req, { error: error.message, ...error.extra }, error.status)
    const status = (error as { status?: number }).status
    if (status === 403) return json(req, { error: 'Only church leaders and administrators can change events.' }, 403)
    if (status === 400 && (error as { isPublic?: boolean }).isPublic) return json(req, { error: (error as Error).message }, 400)
    req.payload.logger.error({ err: error }, 'Separating an event date failed')
    return json(req, { error: 'Something went wrong. Please try again.' }, 500)
  }
}

export const eventDateEndpoints: Endpoint[] = [
  { path: '/community/calendar/events/:id/dates/:date/separate', method: 'post', handler: req => separateDateResponse(req) },
]
