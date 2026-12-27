// Which teams an account leads (event teams, not the church's serving teams). Leading a team opens
// that team's people to them, as far as the event's organizers chose, and nothing else of the event.
import { sql } from 'drizzle-orm'
import type { Payload } from 'payload'

type Database = { execute: (query: unknown) => Promise<{ rows?: Array<Record<string, unknown>> }> }
const database = (payload: Payload) => (payload.db as unknown as { drizzle?: Database }).drizzle

/** The teams of one event this account leads. It ends two weeks after the event: nobody keeps children's details for good. */
export async function ledEventTeams(payload: Payload, userId: unknown, eventId: unknown): Promise<number[]> {
  const user = Number(userId), event = Number(eventId), db = database(payload)
  if (!Number.isSafeInteger(user) || user < 1 || !Number.isSafeInteger(event) || event < 1 || !db?.execute) return []
  const result = await db.execute(sql`
    SELECT t."id" FROM "event_team_leaders" l
    JOIN "event_teams" t ON t."id" = l."team_id"
    JOIN "events" e ON e."id" = t."event_id"
    JOIN "people" p ON p."id" = l."person_id"
    WHERE p."user_id" = ${user} AND t."event_id" = ${event} AND COALESCE(e."ends_at", e."starts_at") > now() - interval '14 days'
    ORDER BY t."position", t."id"`)
  return (result.rows ?? []).map(row => Number(row.id))
}

/** Every team this account leads at an event that is not over yet, with its event. */
export async function upcomingLedTeams(payload: Payload, userId: unknown, communityId: unknown) {
  const user = Number(userId), community = Number(communityId), db = database(payload)
  if (!Number.isSafeInteger(user) || user < 1 || !Number.isSafeInteger(community) || !db?.execute) return []
  const result = await db.execute(sql`
    SELECT e."id" AS "event", t."name" AS "team" FROM "event_team_leaders" l
    JOIN "event_teams" t ON t."id" = l."team_id"
    JOIN "events" e ON e."id" = t."event_id"
    JOIN "people" p ON p."id" = l."person_id"
    WHERE p."user_id" = ${user} AND e."community_id" = ${community} AND e."cancelled" IS NOT TRUE
      AND COALESCE(e."ends_at", e."starts_at") > now() - interval '1 day'
    ORDER BY e."starts_at", t."position", t."id"`)
  const events = new Map<number, string[]>()
  for (const row of result.rows ?? []) events.set(Number(row.event), [...(events.get(Number(row.event)) ?? []), String(row.team)])
  return [...events].map(([event, teams]) => ({ event, teams }))
}
