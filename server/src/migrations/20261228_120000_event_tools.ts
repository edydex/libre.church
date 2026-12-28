import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// Teams, Check-in and Messages became choices in each event's Form settings. Until now every event with
// sign-ups had all three, so the events that use them keep them: all three where there are teams,
// otherwise the ones that were used. Other events start without, and their organizers turn them on.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    UPDATE "events" e SET "registration" = jsonb_set(e."registration", '{tools}', CASE
      WHEN EXISTS (SELECT 1 FROM "event_teams" t WHERE t."event_id" = e."id") THEN '["teams", "check-in", "messages"]'::jsonb
      ELSE (CASE WHEN EXISTS (SELECT 1 FROM "event_check_ins" c JOIN "event_registrations" r ON r."id" = c."registration_id" WHERE r."event_id" = e."id") THEN '["check-in"]'::jsonb ELSE '[]'::jsonb END)
        || (CASE WHEN EXISTS (SELECT 1 FROM "event_messages" m WHERE m."event_id" = e."id") THEN '["messages"]'::jsonb ELSE '[]'::jsonb END) END)
    WHERE jsonb_typeof(e."registration") = 'object' AND NOT e."registration" ? 'tools';
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`UPDATE "events" SET "registration" = "registration" - 'tools' WHERE jsonb_typeof("registration") = 'object'`)
}
