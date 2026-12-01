import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// Home groups and each group's week-by-week answer (meeting or not, with an
// optional public note). Additive only; everything goes with its church, and a
// group's weeks go with the group.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TYPE "enum_home_groups_weekday" AS ENUM ('sunday','monday','tuesday','wednesday','thursday','friday','saturday');
    CREATE TYPE "enum_home_groups_audience" AS ENUM ('all','young-adults','teens');
    CREATE TYPE "enum_home_group_weeks_status" AS ENUM ('meeting','not-meeting');
    CREATE TABLE "home_groups" (
      "id" serial PRIMARY KEY,
      "community_id" integer NOT NULL REFERENCES "communities"("id") ON DELETE CASCADE,
      "name" varchar NOT NULL,
      "weekday" "enum_home_groups_weekday" DEFAULT 'tuesday' NOT NULL,
      "audience" "enum_home_groups_audience" DEFAULT 'all' NOT NULL,
      "description" varchar,
      "show_on_website" boolean DEFAULT true,
      "active" boolean DEFAULT true,
      "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
    );
    CREATE INDEX "home_groups_community_idx" ON "home_groups" ("community_id");
    CREATE INDEX "home_groups_updated_at_idx" ON "home_groups" ("updated_at");
    CREATE INDEX "home_groups_created_at_idx" ON "home_groups" ("created_at");
    CREATE TABLE "home_groups_rels" (
      "id" serial PRIMARY KEY NOT NULL,
      "order" integer,
      "parent_id" integer NOT NULL REFERENCES "home_groups"("id") ON DELETE CASCADE,
      "path" varchar NOT NULL,
      "people_id" integer REFERENCES "people"("id") ON DELETE CASCADE
    );
    CREATE INDEX "home_groups_rels_order_idx" ON "home_groups_rels" ("order");
    CREATE INDEX "home_groups_rels_parent_idx" ON "home_groups_rels" ("parent_id");
    CREATE INDEX "home_groups_rels_path_idx" ON "home_groups_rels" ("path");
    CREATE INDEX "home_groups_rels_people_id_idx" ON "home_groups_rels" ("people_id");
    CREATE TABLE "home_group_weeks" (
      "id" serial PRIMARY KEY,
      "community_id" integer NOT NULL REFERENCES "communities"("id") ON DELETE CASCADE,
      "group_id" integer NOT NULL REFERENCES "home_groups"("id") ON DELETE CASCADE,
      "date" varchar NOT NULL,
      "status" "enum_home_group_weeks_status" NOT NULL,
      "note" varchar,
      "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
    );
    CREATE INDEX "home_group_weeks_community_idx" ON "home_group_weeks" ("community_id");
    CREATE INDEX "home_group_weeks_group_idx" ON "home_group_weeks" ("group_id");
    CREATE INDEX "home_group_weeks_date_idx" ON "home_group_weeks" ("date");
    CREATE INDEX "home_group_weeks_updated_at_idx" ON "home_group_weeks" ("updated_at");
    CREATE INDEX "home_group_weeks_created_at_idx" ON "home_group_weeks" ("created_at");
    CREATE UNIQUE INDEX "home_group_weeks_group_date_idx" ON "home_group_weeks" ("group_id","date");
    ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "home_groups_id" integer REFERENCES "home_groups"("id") ON DELETE CASCADE;
    ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "home_group_weeks_id" integer REFERENCES "home_group_weeks"("id") ON DELETE CASCADE;
    CREATE INDEX "payload_locked_documents_rels_home_groups_id_idx" ON "payload_locked_documents_rels" ("home_groups_id");
    CREATE INDEX "payload_locked_documents_rels_home_group_weeks_id_idx" ON "payload_locked_documents_rels" ("home_group_weeks_id");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "payload_locked_documents_rels" DROP COLUMN IF EXISTS "home_groups_id";
    ALTER TABLE "payload_locked_documents_rels" DROP COLUMN IF EXISTS "home_group_weeks_id";
    DROP TABLE IF EXISTS "home_group_weeks";
    DROP TABLE IF EXISTS "home_groups_rels";
    DROP TABLE IF EXISTS "home_groups";
    DROP TYPE IF EXISTS "enum_home_group_weeks_status";
    DROP TYPE IF EXISTS "enum_home_groups_audience";
    DROP TYPE IF EXISTS "enum_home_groups_weekday";
  `)
}
