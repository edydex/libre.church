import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// Each event's own organizers: an "organizer" changes the event and sees its sign-ups; "sign-ups
// only" sees and manages them. Additive: no event has organizers yet, and the new "All sign-ups"
// checkbox is on for every Custom person who had all checkboxes, so nobody loses a sign-up list.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    DO $$ BEGIN
      CREATE TYPE "public"."enum_events_organizers_role" AS ENUM('organizer', 'signups');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    CREATE TABLE IF NOT EXISTS "events_organizers" (
      "_order" integer NOT NULL,
      "_parent_id" integer NOT NULL REFERENCES "events"("id") ON DELETE CASCADE,
      "id" varchar PRIMARY KEY NOT NULL,
      -- Someone removed from the directory stops organizing.
      "person_id" integer NOT NULL REFERENCES "people"("id") ON DELETE CASCADE,
      "role" "enum_events_organizers_role" DEFAULT 'organizer' NOT NULL
    );
    CREATE INDEX IF NOT EXISTS "events_organizers_order_idx" ON "events_organizers" ("_order");
    CREATE INDEX IF NOT EXISTS "events_organizers_parent_id_idx" ON "events_organizers" ("_parent_id");
    CREATE INDEX IF NOT EXISTS "events_organizers_person_idx" ON "events_organizers" ("person_id");
    -- Custom people who ticked "Events" before sign-ups had a checkbox of their own kept seeing every
    -- sign-up list; they keep that with "All sign-ups" until an administrator unticks it.
    UPDATE "memberships" SET "permissions" = "permissions" || '["signups"]'::jsonb
      WHERE "role" = 'leader' AND jsonb_typeof("permissions") = 'array'
        AND jsonb_exists("permissions", 'events') AND NOT jsonb_exists("permissions", 'signups');
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    UPDATE "memberships" SET "permissions" = "permissions" - 'signups' WHERE jsonb_typeof("permissions") = 'array';
    DROP TABLE IF EXISTS "events_organizers";
    DROP TYPE IF EXISTS "public"."enum_events_organizers_role";
  `)
}
