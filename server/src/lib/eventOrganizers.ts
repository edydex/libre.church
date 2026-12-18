// Organizers of one event. Church-wide checkboxes give "Events" (add events and change any of them)
// and "All sign-ups" (see who signed up for every event). An event's own organizers reach just that
// event: an "organizer" changes it and sees its sign-ups; "sign-ups only" sees and manages its
// sign-ups. So someone planning the youth retreat sees its sign-ups and not the kids camp's.
import { sql } from 'drizzle-orm'
import type { Payload, PayloadRequest } from 'payload'
import type { Permission } from './churchPermissions'

export const ORGANIZER_ROLES = ['organizer', 'signups'] as const
export type OrganizerRole = typeof ORGANIZER_ROLES[number]
export const isOrganizerRole = (value: unknown): value is OrganizerRole => (ORGANIZER_ROLES as readonly unknown[]).includes(value)

type Database = { execute: (query: unknown) => Promise<{ rows?: Array<Record<string, unknown>> }> }
const database = (payload: Payload) => (payload.db as unknown as { drizzle?: Database }).drizzle

/**
 * The events this account organizes, each with its strongest role. Remembered for the request when
 * one is given, since every access check of a request asks again.
 */
export function organizedEvents(payload: Payload, userId: unknown, req?: PayloadRequest): Promise<Map<number, OrganizerRole>> {
  const id = Number(userId)
  if (!Number.isSafeInteger(id) || id < 1) return Promise.resolve(new Map())
  const context = req ? (req.context ||= {}) as Record<string, unknown> : null
  const key = `heritage:organized-events:${id}`
  if (context?.[key]) return context[key] as Promise<Map<number, OrganizerRole>>
  const found = (async () => {
    const db = database(payload)
    const events = new Map<number, OrganizerRole>()
    if (!db?.execute) return events
    const result = await db.execute(sql`
      SELECT o."_parent_id" AS "event", o."role" AS "role"
      FROM "events_organizers" o JOIN "people" p ON p."id" = o."person_id"
      WHERE p."user_id" = ${id}`)
    for (const row of result.rows ?? []) {
      const event = Number(row.event)
      if (!Number.isSafeInteger(event) || !isOrganizerRole(row.role)) continue
      if (events.get(event) !== 'organizer') events.set(event, row.role)
    }
    return events
  })()
  if (context) context[key] = found
  return found
}

export type EventAbilities = {
  /** Change the event's details and its sign-up form. */
  edit: boolean
  /** See who signed up, add people, mark payments and download the list. */
  signups: boolean
  /** Choose the event's organizers. */
  organizers: boolean
  /** The person's own role among the event's organizers, if any. */
  role: OrganizerRole | null
}

type AccessLike = { user: { id?: unknown } | null; administrator: boolean; can: (...wanted: Permission[]) => boolean }

/** What this person may do with one event of their church. */
export async function eventAbilities(payload: Payload, access: AccessLike, eventId: unknown, req?: PayloadRequest): Promise<EventAbilities> {
  const role = access.user ? (await organizedEvents(payload, access.user.id, req)).get(Number(eventId)) ?? null : null
  const allSignups = access.can('signups')
  return {
    edit: access.can('events') || role === 'organizer',
    signups: allSignups || role !== null,
    organizers: access.administrator || allSignups || role === 'organizer',
    role,
  }
}

/** The organizers as stored: one row per person, the stronger role kept, at most 30. */
export function normalizeOrganizers(value: unknown): Array<{ person: number; role: OrganizerRole }> {
  if (!Array.isArray(value)) return []
  const people = new Map<number, OrganizerRole>()
  for (const row of value) {
    const raw = row && typeof row === 'object' ? (row as Record<string, unknown>) : {}
    const person = Number(raw.person && typeof raw.person === 'object' ? (raw.person as { id?: unknown }).id : raw.person)
    if (!Number.isSafeInteger(person) || person < 1) continue
    const role = isOrganizerRole(raw.role) ? raw.role : 'organizer'
    if (people.get(person) !== 'organizer') people.set(person, role)
    if (people.size >= 30) break
  }
  return [...people].map(([person, role]) => ({ person, role }))
}
