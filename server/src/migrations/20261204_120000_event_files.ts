import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// Files attached to events (brochures, lesson material, camp paperwork), stored under
// media/event-files so the existing media backup and restore include them. Additive.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TYPE "enum_event_files_visibility" AS ENUM ('event', 'members', 'leaders', 'private');
    CREATE TABLE "event_files" (
      "id" serial PRIMARY KEY NOT NULL,
      "community_id" integer NOT NULL REFERENCES "communities"("id") ON DELETE CASCADE,
      "event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE CASCADE,
      "title" varchar,
      "visibility" "enum_event_files_visibility" DEFAULT 'event' NOT NULL,
      "date" varchar,
      "uploaded_by_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
      "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      "url" varchar,
      "thumbnail_u_r_l" varchar,
      "filename" varchar,
      "mime_type" varchar,
      "filesize" numeric,
      "width" numeric,
      "height" numeric,
      "focal_x" numeric,
      "focal_y" numeric
    );
    CREATE INDEX "event_files_community_idx" ON "event_files" ("community_id");
    CREATE INDEX "event_files_event_idx" ON "event_files" ("event_id");
    CREATE INDEX "event_files_date_idx" ON "event_files" ("date");
    CREATE INDEX "event_files_uploaded_by_idx" ON "event_files" ("uploaded_by_id");
    CREATE INDEX "event_files_updated_at_idx" ON "event_files" ("updated_at");
    CREATE INDEX "event_files_created_at_idx" ON "event_files" ("created_at");
    CREATE UNIQUE INDEX "event_files_filename_idx" ON "event_files" ("filename");
    ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "event_files_id" integer REFERENCES "event_files"("id") ON DELETE CASCADE;
    CREATE INDEX "payload_locked_documents_rels_event_files_id_idx" ON "payload_locked_documents_rels" ("event_files_id");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "payload_locked_documents_rels" DROP COLUMN IF EXISTS "event_files_id";
    DROP TABLE IF EXISTS "event_files";
    DROP TYPE IF EXISTS "enum_event_files_visibility";
  `)
}
