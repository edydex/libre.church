// Events from the church app (libre.church): add an event, change it, build its sign-up form, choose
// its organizers, and see who signed up. The app shows less than the workspace (no files or serving
// teams); everything here goes through the same access rules as the workspace, as the signed-in
// person, so "Events", "All sign-ups" and each event's organizers mean the same in both places.
import { headersWithCors, ValidationError, type Endpoint, type PayloadRequest } from 'payload'
import { communityRequestAccess } from '@/lib/communityMemberRequest'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { isCoverPreset } from '@/lib/coverPresets'
import { eventAbilities, normalizeOrganizers, organizedEvents, type EventAbilities } from '@/lib/eventOrganizers'
import { answerText, asksForPayment, emptyRegistrationSettings, eventTools, normalizeRegistrationSettings, previewForm, withUnsaid, publicForm, REGISTRATION_STATUSES, RegistrationError, storedRegistrationSettings, type RegistrationStatus } from '@/lib/eventRegistration'
import { hasSignups, peoplePages } from '@/lib/eventPages'
import { confirmCheckouts, stripeKeyFor } from '@/endpoints/stripe'
import { relationId } from '@/lib/peopleProfiles'
import { initials, photoUrl } from '@/lib/peoplePhotos'
import { publicUrl } from '@/lib/publicConfig'
import { workspaceAccess } from '@/lib/workspaceAccess'
import { addDays, canonicalTimeZone, localDateTime, localToInstant, validDate } from '../../packages/calendar-core/index.js'

class ManageError extends Error {
  constructor(readonly status: number, message: string, readonly field?: string) { super(message) }
}

function json(req: PayloadRequest, body: unknown, status = 200) {
  const headers = headersWithCors({ req, headers: new Headers({ 'Cache-Control': 'private, no-store', Vary: 'Authorization, Cookie', 'X-Content-Type-Options': 'nosniff' }) })
  return Response.json(body, { status, headers })
}

function failure(req: PayloadRequest, error: unknown, what: string) {
  if (error instanceof ManageError || error instanceof RegistrationError) return json(req, { error: error.message, field: error.field }, error.status)
  if (error instanceof ValidationError) {
    const first = (error.data as { errors?: Array<{ path?: string; message?: string }> } | undefined)?.errors?.[0]
    return json(req, { error: first?.message || 'Check the event’s details.', field: first?.path }, 400)
  }
  req.payload.logger.error({ err: error }, what)
  return json(req, { error: 'Something went wrong. Please try again.' }, 500)
}

async function readBody(req: PayloadRequest): Promise<Record<string, unknown>> {
  try {
    const value = typeof req.json === 'function' ? await req.json() : null
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  } catch { return {} }
}

/** The signed-in member of this church, or an error to send. */
async function signedIn(req: PayloadRequest) {
  const communityId = await getConfiguredCommunityId(req.payload)
  if (!communityId) throw new ManageError(503, 'Church settings are unavailable.')
  const access = await communityRequestAccess(req.payload, req.headers, communityId)
  if (!access.user) throw new ManageError(401, 'Sign in first.')
  if (!access.authenticated) throw new ManageError(403, 'Your account is not part of this church yet.')
  const church = await req.payload.findByID({ collection: 'communities', id: communityId, depth: 0, overrideAccess: true, req }) as Record<string, any>
  return { communityId, access, church }
}

async function eventOf(req: PayloadRequest, communityId: number | string, id: unknown) {
  if (!/^\d+$/.test(String(id ?? ''))) throw new ManageError(404, 'Choose a valid event.')
  const event = (await req.payload.find({ collection: 'events', depth: 0, limit: 1, overrideAccess: true, req,
    where: { and: [{ id: { equals: String(id) } }, { community: { equals: communityId } }] } })).docs[0] as Record<string, any> | undefined
  if (!event) throw new ManageError(404, 'This event was not found.')
  return event
}

const VISIBILITY = ['inherit', 'public', 'members', 'leaders'] as const
const RECURRENCE = ['none', 'weekly', 'monthly'] as const
const MONTHLY = ['date', 'weekday', 'last-weekday'] as const

const text = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : ''
const optional = (value: unknown, max: number) => text(value, max) || null
const wholeNumber = (value: unknown, min: number, max: number) => {
  const number = Number(value)
  return value === null || value === '' || value === undefined || !Number.isFinite(number) ? null : Math.min(max, Math.max(min, Math.round(number)))
}

/** "YYYY-MM-DDTHH:mm" (or "YYYY-MM-DD" for a whole day) in the event's time zone, as stored. */
function instant(value: unknown, zone: string, field: string) {
  const local = String(value ?? '')
  const withTime = /^\d{4}-\d{2}-\d{2}$/.test(local) ? `${local}T00:00` : local
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(withTime) || !validDate(withTime.slice(0, 10))) throw new ManageError(400, 'Choose a valid date and time.', field)
  return localToInstant(withTime, zone)
}

/** What the app's editor shows: dates and times in the event's own time zone. */
function editable(event: Record<string, any>, churchZone: string) {
  const zone = canonicalTimeZone(event.timeZone) || churchZone
  const starts = event.startsAt ? localDateTime(event.startsAt, zone) : ''
  // A whole-day event ends at the midnight after its last day; the editor shows the last day.
  const ends = event.endsAt ? (event.allDay ? addDays(localDateTime(event.endsAt, zone).slice(0, 10), -1) : localDateTime(event.endsAt, zone)) : null
  const settings = storedRegistrationSettings(event.registration)
  return {
    id: event.id, title: event.title || '', allDay: Boolean(event.allDay), starts: event.allDay ? starts.slice(0, 10) : starts, ends, timeZone: zone,
    location: event.location || '', address: event.address || '', description: event.description || '',
    visibility: VISIBILITY.includes(event.visibility) ? event.visibility : 'inherit', cancelled: Boolean(event.cancelled),
    recurrence: RECURRENCE.includes(event.recurrence) ? event.recurrence : 'none', monthlyPattern: MONTHLY.includes(event.monthlyPattern) ? event.monthlyPattern : 'date',
    repeatInterval: Number(event.repeatInterval) || 1, repeatUntil: event.repeatUntil || null,
    coverPreset: isCoverPreset(event.coverPreset) ? event.coverPreset : null, hasCoverImage: Boolean(event.coverImage),
    rsvpEnabled: event.rsvpEnabled !== false,
    signup: settings ? { enabled: settings.enabled, capacity: settings.capacity, waitlist: settings.waitlist,
      closes: settings.closesAt ? localDateTime(settings.closesAt, zone) : null, questions: settings.questions.length } : null,
  }
}

/** The changes the app may make, from its editor's fields. */
function changes(body: Record<string, unknown>, event: Record<string, any> | null, zone: string) {
  const data: Record<string, unknown> = {}
  if ('title' in body) {
    data.title = text(body.title, 200)
    if (!data.title) throw new ManageError(400, 'Give the event a title.', 'title')
  }
  if ('location' in body) data.location = optional(body.location, 200)
  if ('address' in body) data.address = optional(body.address, 300)
  if ('description' in body) data.description = optional(body.description, 10_000)
  if ('visibility' in body) data.visibility = VISIBILITY.includes(body.visibility as never) ? body.visibility : 'inherit'
  if ('cancelled' in body) data.cancelled = body.cancelled === true
  if ('rsvpEnabled' in body) data.rsvpEnabled = body.rsvpEnabled !== false
  if ('coverPreset' in body) data.coverPreset = isCoverPreset(body.coverPreset) ? body.coverPreset : null
  const allDay = 'allDay' in body ? body.allDay === true : Boolean(event?.allDay)
  if ('allDay' in body) data.allDay = allDay
  if ('starts' in body || 'allDay' in body) {
    const starts = 'starts' in body ? body.starts : event?.startsAt ? localDateTime(event.startsAt, zone) : null
    data.startsAt = instant(allDay ? String(starts ?? '').slice(0, 10) : starts, zone, 'starts')
  }
  if ('ends' in body) {
    const ends = body.ends
    if (ends === null || ends === '') data.endsAt = null
    else data.endsAt = allDay ? instant(addDays(String(ends).slice(0, 10), 1), zone, 'ends') : instant(ends, zone, 'ends')
  }
  if ('recurrence' in body) data.recurrence = RECURRENCE.includes(body.recurrence as never) ? body.recurrence : 'none'
  if ('monthlyPattern' in body) data.monthlyPattern = MONTHLY.includes(body.monthlyPattern as never) ? body.monthlyPattern : 'date'
  if ('repeatInterval' in body) data.repeatInterval = wholeNumber(body.repeatInterval, 1, 52) ?? 1
  if ('repeatUntil' in body) {
    const until = body.repeatUntil
    if (until !== null && until !== '' && !validDate(until)) throw new ManageError(400, 'Choose a valid last date.', 'repeatUntil')
    data.repeatUntil = until || null
  }
  if ('form' in body) {
    // The whole form, from the app's form builder. An event has one way to sign up: a form here takes the place of a Zeffy one.
    const form = normalizeRegistrationSettings(withUnsaid(body.form, event?.registration))
    if (!form) throw new ManageError(400, 'The form is empty.', 'form')
    data.registration = form
    if (form.enabled && event?.zeffyUrl) data.zeffyUrl = null
  } else if ('signup' in body) {
    // From an app without the form builder: on, off, the number of places and when it closes. The
    // questions and prices stay as they are; a new form asks for a name and email.
    const signup = body.signup && typeof body.signup === 'object' ? body.signup as Record<string, unknown> : null
    const current = storedRegistrationSettings(event?.registration)
    if (!signup || signup.enabled !== true) data.registration = current ? { ...current, enabled: false } : null
    else {
      const closes = signup.closes ? instant(signup.closes, zone, 'closes') : null
      data.registration = { ...(current ?? emptyRegistrationSettings()), enabled: true,
        capacity: wholeNumber(signup.capacity, 1, 100_000), waitlist: signup.waitlist === true, closesAt: closes }
    }
  }
  return data
}

/** Directory people who can be organizers or lead a team: those with an account in this church. */
export async function churchPeople(req: PayloadRequest, communityId: number | string) {
  const people = await req.payload.find({ collection: 'people', depth: 0, limit: 1000, pagination: false, overrideAccess: true, req, sort: 'fullName',
    where: { and: [{ community: { equals: communityId } }, { user: { exists: true } }] } })
  return people.docs.map(person => card(person as Record<string, any>))
}

const card = (person: Record<string, any>) => {
  const name = String(person.fullName || '').trim()
  return { id: person.id, name, initials: initials(name), photoUrl: photoUrl(`${publicUrl}/api`, relationId(person.photo as never)) }
}

async function organizersOf(req: PayloadRequest, event: Record<string, any>) {
  const rows = normalizeOrganizers(event.organizers)
  if (!rows.length) return []
  const people = await req.payload.find({ collection: 'people', depth: 0, limit: rows.length, overrideAccess: true, req,
    where: { id: { in: rows.map(row => row.person) } } })
  const byId = new Map(people.docs.map(person => [Number(person.id), person as Record<string, any>]))
  return rows.filter(row => byId.has(row.person)).map(row => ({ ...card(byId.get(row.person)!), role: row.role }))
}

async function counts(req: PayloadRequest, eventId: number | string) {
  const result: Record<RegistrationStatus, { signups: number; people: number }> = {
    confirmed: { signups: 0, people: 0 }, waitlisted: { signups: 0, people: 0 }, cancelled: { signups: 0, people: 0 } }
  const rows = await req.payload.find({ collection: 'event-registrations', depth: 0, limit: 5000, pagination: false, overrideAccess: true, req,
    select: { status: true, partySize: true } as never, where: { event: { equals: eventId } } })
  for (const row of rows.docs as Array<{ status?: RegistrationStatus; partySize?: number }>) {
    const bucket = result[row.status ?? 'confirmed'] ?? result.confirmed
    bucket.signups++
    bucket.people += Number(row.partySize) || 1
  }
  return result
}

/** The full event as the app's editor needs it, with what this person may do. */
async function manageView(req: PayloadRequest, signed: Awaited<ReturnType<typeof signedIn>>, event: Record<string, any>, abilities: EventAbilities) {
  const workspace = (await workspaceAccess(req)).permissions.has('events')
  const settings = storedRegistrationSettings(event.registration)
  return {
    // The sign-up form for the app's form builder, or null while the event has none. `overnight`: this server knows overnight check-in.
    form: abilities.edit ? settings : null, builds: true, overnight: true, zeffy: !settings?.enabled && Boolean(event.zeffyUrl),
    onlinePayments: abilities.edit ? (await stripeKeyFor(req))?.mode ?? null : null,
    pages: peoplePages(event, await hasSignups(req, event), abilities.signups),
    event: editable(event, canonicalTimeZone(signed.church.timeZone) || 'UTC'),
    can: { edit: abilities.edit, signups: abilities.signups, organizers: abilities.organizers, role: abilities.role },
    organizers: abilities.edit || abilities.signups ? await organizersOf(req, event) : [],
    // Counts only; names stay with those who may see sign-ups.
    counts: settings ? await counts(req, event.id) : null,
    // Files and serving teams are in the workspace.
    workspaceUrl: workspace && abilities.edit ? `${publicUrl}/admin/collections/events/${encodeURIComponent(String(event.id))}` : null,
  }
}

/**
 * Save as the signed-in person, so the workspace's own access rules apply here too. `asServer` only
 * for organizers chosen by someone who may choose them without changing the event ("All sign-ups").
 */
async function save(req: PayloadRequest, user: Record<string, any>, id: number | string | null, data: Record<string, unknown>, asServer = false) {
  const as = asServer ? { overrideAccess: true } : { overrideAccess: false, user }
  if (id === null) return req.payload.create({ collection: 'events', ...as, req, data: data as never }) as unknown as Record<string, any>
  return req.payload.update({ collection: 'events', id, ...as, req, data: data as never }) as unknown as Record<string, any>
}

async function organizerChanges(req: PayloadRequest, communityId: number | string, body: Record<string, unknown>, abilities: Pick<EventAbilities, 'organizers'>) {
  if (!('organizers' in body)) return {}
  if (!abilities.organizers) throw new ManageError(403, 'Only administrators, people with “All sign-ups” and this event’s organizers choose its organizers.', 'organizers')
  const rows = normalizeOrganizers(body.organizers)
  if (rows.length) {
    const found = await req.payload.find({ collection: 'people', depth: 0, limit: rows.length, overrideAccess: true, req,
      where: { and: [{ id: { in: rows.map(row => row.person) } }, { community: { equals: communityId } }] } })
    if (found.docs.length !== rows.length) throw new ManageError(400, 'Choose organizers from your church’s people.', 'organizers')
  }
  return { organizers: rows }
}

export const eventManageEndpoints: Endpoint[] = [
  // What the app offers this person: adding events, and the events they organize.
  { path: '/community/manage/events', method: 'get', handler: async req => {
    try {
      const signed = await signedIn(req)
      const organized = await organizedEvents(req.payload, signed.access.user!.id, req)
      return json(req, { canAdd: signed.access.can('events'), builds: true, allSignups: signed.access.can('signups'),
        organizing: [...organized].map(([event, role]) => ({ event, role })) })
    } catch (error) { return failure(req, error, 'Event management failed') }
  } },

  { path: '/community/manage/events', method: 'post', handler: async req => {
    try {
      const signed = await signedIn(req)
      if (!signed.access.can('events')) throw new ManageError(403, 'Only people with “Events” add events.')
      const body = await readBody(req)
      const zone = canonicalTimeZone(signed.church.timeZone) || 'UTC'
      if (!('starts' in body)) throw new ManageError(400, 'Choose when the event starts.', 'starts')
      const data: Record<string, unknown> = { ...changes(body, null, zone), ...await organizerChanges(req, signed.communityId, body, { organizers: true }),
        community: signed.communityId, timeZone: zone }
      if (!data.title) throw new ManageError(400, 'Give the event a title.', 'title')
      const created = await save(req, signed.access.user as Record<string, any>, null, data)
      const abilities = await eventAbilities(req.payload, signed.access, created.id)
      return json(req, await manageView(req, signed, created, abilities), 201)
    } catch (error) { return failure(req, error, 'Adding an event failed') }
  } },

  { path: '/community/manage/events/:id', method: 'get', handler: async req => {
    try {
      const signed = await signedIn(req)
      const event = await eventOf(req, signed.communityId, req.routeParams?.id)
      const abilities = await eventAbilities(req.payload, signed.access, event.id, req)
      if (!abilities.edit && !abilities.signups) throw new ManageError(403, 'Only this event’s organizers can open it here.')
      return json(req, await manageView(req, signed, event, abilities))
    } catch (error) { return failure(req, error, 'Opening an event failed') }
  } },

  { path: '/community/manage/events/:id', method: 'patch', handler: async req => {
    try {
      const signed = await signedIn(req)
      const event = await eventOf(req, signed.communityId, req.routeParams?.id)
      const abilities = await eventAbilities(req.payload, signed.access, event.id, req)
      const body = await readBody(req)
      const organizers = await organizerChanges(req, signed.communityId, body, abilities)
      const { organizers: _ignored, ...rest } = body
      const data = changes(rest, event, canonicalTimeZone(event.timeZone) || canonicalTimeZone(signed.church.timeZone) || 'UTC')
      if (Object.keys(data).length && !abilities.edit) throw new ManageError(403, 'Only people with “Events” and this event’s organizers change it.')
      if (!Object.keys(data).length && !Object.keys(organizers).length) return json(req, await manageView(req, signed, event, abilities))
      // Organizers alone may be chosen by "All sign-ups" without "Events" (checked above).
      const updated = await save(req, signed.access.user as Record<string, any>, event.id, { ...data, ...organizers }, !abilities.edit)
      // Organizers changed: what this person may do may have changed too.
      const after = await eventAbilities(req.payload, signed.access, updated.id)
      return json(req, await manageView(req, signed, updated, after))
    } catch (error) { return failure(req, error, 'Changing an event failed') }
  } },

  // The form being built as visitors would see it, and what they would see after sending it. Nothing is saved.
  { path: '/community/manage/form-preview', method: 'post', handler: async req => {
    try {
      const signed = await signedIn(req)
      const organizes = [...(await organizedEvents(req.payload, signed.access.user!.id, req)).values()].includes('organizer')
      if (!signed.access.can('events') && !organizes) throw new ManageError(403, 'Only people who organize events build sign-up forms.')
      const body = await readBody(req)
      return json(req, previewForm(body.form, body.submission))
    } catch (error) { return failure(req, error, 'Previewing a form failed') }
  } },

  // People who can be chosen as organizers.
  { path: '/community/manage/people', method: 'get', handler: async req => {
    try {
      const signed = await signedIn(req)
      const organizes = [...(await organizedEvents(req.payload, signed.access.user!.id, req)).values()].includes('organizer')
      if (!signed.access.administrator && !signed.access.can('events', 'signups') && !organizes) throw new ManageError(403, 'Only people who organize events see this list.')
      return json(req, { people: await churchPeople(req, signed.communityId) })
    } catch (error) { return failure(req, error, 'Listing people failed') }
  } },

  // Who signed up, for the app's sign-ups screen.
  { path: '/community/manage/events/:id/registrations', method: 'get', handler: async req => {
    try {
      const signed = await signedIn(req)
      const event = await eventOf(req, signed.communityId, req.routeParams?.id)
      const abilities = await eventAbilities(req.payload, signed.access, event.id, req)
      if (!abilities.signups) throw new ManageError(403, 'Only this event’s organizers can see its sign-ups.')
      const settings = storedRegistrationSettings(event.registration)
      const stripe = settings?.paymentMethods.some(method => method.kind === 'stripe') ? await stripeKeyFor(req) : null
      const list = () => req.payload.find({ collection: 'event-registrations', depth: 0, limit: 5000, pagination: false, overrideAccess: true, req,
        sort: ['createdAt', 'id'], where: { event: { equals: event.id } } })
      let rows = await list()
      if (stripe && await confirmCheckouts(req, stripe, rows.docs as unknown as Array<Record<string, any>>)) rows = await list()
      const answers = (list: unknown) => (Array.isArray(list) ? list : []).map((answer: any) => ({ label: String(answer?.label || ''), value: answerText(answer?.value) }))
        .filter(answer => answer.label && answer.value)
      // The same answers by question, as the app's editor needs them (saved through /community/registrations/:id).
      const byQuestion = (list: unknown) => Object.fromEntries((Array.isArray(list) ? list : []).filter((answer: any) => typeof answer?.id === 'string').map((answer: any) => [answer.id, answer.value]))
      return json(req, {
        event: { id: event.id, title: event.title }, currency: settings?.currency || 'USD', capacity: settings?.capacity ?? null,
        form: settings ? publicForm(settings) : null,
        // The pages about the event's people, as its organizers chose in Form settings; an older server says nothing.
        // (`offers` is for an app that was opened before `pages`.)
        pages: peoplePages(event, rows.docs.length > 0, true), offers: eventTools(event), canBuild: abilities.edit, onlinePayments: stripe?.mode ?? null,
        signups: (rows.docs as Array<Record<string, any>>).map(row => ({
          id: row.id, status: row.status, name: row.name, email: row.email || null, phone: row.phone || null, partySize: Number(row.partySize) || 1,
          amountDueCents: row.amountDueCents ?? null, toPay: asksForPayment(settings, row), paid: Boolean(row.paid), paidNote: row.paidNote || '', createdAt: row.createdAt,
          fromZeffy: Boolean(row.zeffyPaymentId), paidOnline: Boolean(row.stripePaymentIntentId),
          answers: answers(row.answers), people: (Array.isArray(row.people) ? row.people : []).map((person: any) => answers(person?.answers)),
          entry: { answers: byQuestion(row.answers), people: (Array.isArray(row.people) ? row.people : []).map((person: any) => byQuestion(person?.answers)) },
        })),
      })
    } catch (error) { return failure(req, error, 'Listing sign-ups failed') }
  } },

  // Mark paid, add a payment note, or move a sign-up between confirmed, waitlist and cancelled.
  { path: '/community/manage/registrations/:id', method: 'patch', handler: async req => {
    try {
      const signed = await signedIn(req)
      const id = String(req.routeParams?.id || '')
      if (!/^\d+$/.test(id)) throw new ManageError(404, 'Choose a valid sign-up.')
      const row = await req.payload.findByID({ collection: 'event-registrations', id: Number(id), depth: 0, overrideAccess: true, req, disableErrors: true }) as Record<string, any> | null
      if (!row || String(relationId(row.community)) !== String(signed.communityId)) throw new ManageError(404, 'This sign-up was not found.')
      if (!(await eventAbilities(req.payload, signed.access, relationId(row.event), req)).signups) throw new ManageError(403, 'Only this event’s organizers can change its sign-ups.')
      const body = await readBody(req)
      const data: Record<string, unknown> = {}
      if ('paid' in body) data.paid = body.paid === true
      if ('paidNote' in body) data.paidNote = optional(body.paidNote, 200)
      if ('status' in body) {
        if (!REGISTRATION_STATUSES.includes(body.status as RegistrationStatus)) throw new ManageError(400, 'Choose confirmed, waitlist or cancelled.', 'status')
        data.status = body.status
        if (body.status === 'cancelled' && row.status !== 'cancelled') data.cancelledAt = new Date().toISOString()
      }
      if (!Object.keys(data).length) throw new ManageError(400, 'Nothing to change.')
      const updated = await req.payload.update({ collection: 'event-registrations', id: row.id, overrideAccess: true, req, data: data as never }) as Record<string, any>
      return json(req, { signup: { id: updated.id, status: updated.status, paid: Boolean(updated.paid), paidNote: updated.paidNote || '' } })
    } catch (error) { return failure(req, error, 'Changing a sign-up failed') }
  } },
]
