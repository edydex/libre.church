import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// Serving teams belong to events: each event lists its teams (several in one row take turns),
// one date can have other teams, and teams have leaders (stored with the team's members in
// teams_rels, so no change there). Additive. Events that already have people scheduled get
// the teams those people serve on, so nothing scheduled disappears from the Serving screen.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TABLE "events_serving_teams" (
      "_order" integer NOT NULL,
      "_parent_id" integer NOT NULL REFERENCES "events"("id") ON DELETE CASCADE,
      "id" varchar PRIMARY KEY NOT NULL,
      "turn_every" numeric DEFAULT 1,
      "turns_from" varchar
    );
    CREATE INDEX "events_serving_teams_order_idx" ON "events_serving_teams" ("_order");
    CREATE INDEX "events_serving_teams_parent_id_idx" ON "events_serving_teams" ("_parent_id");
    CREATE TABLE "events_rels" (
      "id" serial PRIMARY KEY NOT NULL,
      "order" integer,
      "parent_id" integer NOT NULL REFERENCES "events"("id") ON DELETE CASCADE,
      "path" varchar NOT NULL,
      "teams_id" integer REFERENCES "teams"("id") ON DELETE CASCADE
    );
    CREATE INDEX "events_rels_order_idx" ON "events_rels" ("order");
    CREATE INDEX "events_rels_parent_idx" ON "events_rels" ("parent_id");
    CREATE INDEX "events_rels_path_idx" ON "events_rels" ("path");
    CREATE INDEX "events_rels_teams_id_idx" ON "events_rels" ("teams_id");

    CREATE TABLE "serving_date_teams" (
      "id" serial PRIMARY KEY NOT NULL,
      "community_id" integer NOT NULL REFERENCES "communities"("id") ON DELETE CASCADE,
      "event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE CASCADE,
      "date" varchar NOT NULL,
      "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
    );
    CREATE INDEX "serving_date_teams_community_idx" ON "serving_date_teams" ("community_id");
    CREATE INDEX "serving_date_teams_event_idx" ON "serving_date_teams" ("event_id");
    CREATE INDEX "serving_date_teams_date_idx" ON "serving_date_teams" ("date");
    CREATE INDEX "serving_date_teams_updated_at_idx" ON "serving_date_teams" ("updated_at");
    CREATE INDEX "serving_date_teams_created_at_idx" ON "serving_date_teams" ("created_at");
    CREATE UNIQUE INDEX "event_date_idx" ON "serving_date_teams" ("event_id", "date");
    CREATE TABLE "serving_date_teams_rels" (
      "id" serial PRIMARY KEY NOT NULL,
      "order" integer,
      "parent_id" integer NOT NULL REFERENCES "serving_date_teams"("id") ON DELETE CASCADE,
      "path" varchar NOT NULL,
      "teams_id" integer REFERENCES "teams"("id") ON DELETE CASCADE
    );
    CREATE INDEX "serving_date_teams_rels_order_idx" ON "serving_date_teams_rels" ("order");
    CREATE INDEX "serving_date_teams_rels_parent_idx" ON "serving_date_teams_rels" ("parent_id");
    CREATE INDEX "serving_date_teams_rels_path_idx" ON "serving_date_teams_rels" ("path");
    CREATE INDEX "serving_date_teams_rels_teams_id_idx" ON "serving_date_teams_rels" ("teams_id");
    ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "serving_date_teams_id" integer REFERENCES "serving_date_teams"("id") ON DELETE CASCADE;
    CREATE INDEX "payload_locked_documents_rels_serving_date_teams_id_idx" ON "payload_locked_documents_rels" ("serving_date_teams_id");

    -- Each team already scheduled at an event becomes one of its serving teams.
    CREATE TEMPORARY TABLE "serving_backfill" ON COMMIT DROP AS
      SELECT "event_id", "team_id", (row_number() OVER (PARTITION BY "event_id" ORDER BY "team_id"))::integer - 1 AS "position",
        substr(md5(random()::text || clock_timestamp()::text || "event_id"::text || "team_id"::text), 1, 24) AS "row_id"
      FROM (SELECT DISTINCT "event_id", "team_id" FROM "serving_assignments" WHERE "event_id" IS NOT NULL AND "team_id" IS NOT NULL) AS "pairs";
    INSERT INTO "events_serving_teams" ("_order", "_parent_id", "id", "turn_every")
      SELECT "position" + 1, "event_id", "row_id", 1 FROM "serving_backfill";
    INSERT INTO "events_rels" ("order", "parent_id", "path", "teams_id")
      SELECT 1, "event_id", 'servingTeams.' || "position" || '.teams', "team_id" FROM "serving_backfill";
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "payload_locked_documents_rels" DROP COLUMN IF EXISTS "serving_date_teams_id";
    DROP TABLE IF EXISTS "serving_date_teams_rels";
    DROP TABLE IF EXISTS "serving_date_teams";
    DROP TABLE IF EXISTS "events_rels";
    DROP TABLE IF EXISTS "events_serving_teams";
  `)
}
