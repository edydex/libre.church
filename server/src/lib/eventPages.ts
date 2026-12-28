// Which pages about an event's people the app shows: Sign-ups once there is a form or someone signed
// up, and of Teams, Check-in and Messages the ones its organizers turned on in Form settings.
import { sql } from 'drizzle-orm'
import type { PayloadRequest } from 'payload'
import { eventTools, storedRegistrationSettings } from '@/lib/eventRegistration'
import { transactionDatabase } from '@/lib/syncDatabase'

type SignupEvent = { id?: unknown; registration?: unknown; zeffyUrl?: unknown }

/** Whether anyone ever signed up, so that a closed form does not hide the people who came through it. */
export async function hasSignups(req: PayloadRequest, event: SignupEvent) {
  const found = await transactionDatabase(req).execute(sql`SELECT 1 FROM "event_registrations" WHERE "event_id" = ${Number(event.id)} LIMIT 1`)
  return Boolean(found.rows?.length)
}

/** The event takes sign-ups, or took some. */
export const takesSignups = (event: SignupEvent, signedUp: boolean) => signedUp || Boolean(event.zeffyUrl) || storedRegistrationSettings(event.registration)?.enabled === true

/** The pages, in order: an organizer's, or a team leader's. Nothing at all without sign-ups. */
export function peoplePages(event: SignupEvent, signedUp: boolean, organizer: boolean): string[] {
  const tools = eventTools(event)
  if (!takesSignups(event, signedUp)) return []
  return organizer ? ['sign-ups', ...tools] : tools.includes('teams') ? ['my-team', ...tools.filter(tool => tool !== 'teams')] : []
}
