import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// Teams at an event (a kids camp's Boys 8–10, …), who leads them and who is in them; who is here on
// each day and who picked them up; and emails organizers and team leaders sent to families. Plain
// tables, read and written only by endpoints/eventTeams, which decides what each person may see.
// People in a sign-up have no row of their own: they are the sign-up and their place in it (0, 1, …).
// Additive: an event has no teams until its organizers make them.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "event_team_settings" (
      "event_id" integer PRIMARY KEY REFERENCES "events"("id") ON DELETE CASCADE,
      "settings" jsonb NOT NULL,
      "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL
    );
    CREATE TABLE IF NOT EXISTS "event_teams" (
      "id" serial PRIMARY KEY,
      "event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE CASCADE,
      "name" varchar(80) NOT NULL,
      -- The gender question's answer this team takes; null takes everyone.
      "gender" varchar(120),
      "age_from" integer,
      "age_to" integer,
      "size" integer,
      "position" integer DEFAULT 0 NOT NULL
    );
    CREATE INDEX IF NOT EXISTS "event_teams_event_idx" ON "event_teams" ("event_id", "position");
    CREATE TABLE IF NOT EXISTS "event_team_leaders" (
      "team_id" integer NOT NULL REFERENCES "event_teams"("id") ON DELETE CASCADE,
      -- Someone removed from the directory stops leading (and seeing) the team.
      "person_id" integer NOT NULL REFERENCES "people"("id") ON DELETE CASCADE,
      PRIMARY KEY ("team_id", "person_id")
    );
    CREATE INDEX IF NOT EXISTS "event_team_leaders_person_idx" ON "event_team_leaders" ("person_id");
    CREATE TABLE IF NOT EXISTS "event_team_members" (
      "registration_id" integer NOT NULL REFERENCES "event_registrations"("id") ON DELETE CASCADE,
      "person_index" integer NOT NULL,
      -- Null with by_hand: an organizer left them out of every team.
      "team_id" integer REFERENCES "event_teams"("id") ON DELETE CASCADE,
      "by_hand" boolean DEFAULT false NOT NULL,
      PRIMARY KEY ("registration_id", "person_index")
    );
    CREATE INDEX IF NOT EXISTS "event_team_members_team_idx" ON "event_team_members" ("team_id");
    CREATE TABLE IF NOT EXISTS "event_check_ins" (
      "registration_id" integer NOT NULL REFERENCES "event_registrations"("id") ON DELETE CASCADE,
      "person_index" integer NOT NULL,
      "day" date NOT NULL,
      "in_at" timestamp(3) with time zone NOT NULL,
      "in_by" varchar(200) NOT NULL,
      "out_at" timestamp(3) with time zone,
      "out_by" varchar(200),
      "picked_up_by" varchar(120),
      PRIMARY KEY ("registration_id", "person_index", "day")
    );
    CREATE TABLE IF NOT EXISTS "event_messages" (
      "id" serial PRIMARY KEY,
      "event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE CASCADE,
      "team_id" integer REFERENCES "event_teams"("id") ON DELETE SET NULL,
      "audience" varchar(20) NOT NULL,
      "audience_name" varchar(120) NOT NULL,
      "subject" varchar(200) NOT NULL,
      "body" text NOT NULL,
      "sender_user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
      "sender_name" varchar(200) NOT NULL,
      "total" integer NOT NULL,
      "sent" integer DEFAULT 0 NOT NULL,
      "failed" integer DEFAULT 0 NOT NULL,
      "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      "finished_at" timestamp(3) with time zone
    );
    CREATE INDEX IF NOT EXISTS "event_messages_event_idx" ON "event_messages" ("event_id", "created_at");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DROP TABLE IF EXISTS "event_messages";
    DROP TABLE IF EXISTS "event_check_ins";
    DROP TABLE IF EXISTS "event_team_members";
    DROP TABLE IF EXISTS "event_team_leaders";
    DROP TABLE IF EXISTS "event_teams";
    DROP TABLE IF EXISTS "event_team_settings";
  `)
}
