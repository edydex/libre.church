import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// Events: an optional cover picture for the event page and link previews, and whether the page
// shows the title on the picture or below it. Additive.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "cover_image_id" integer;
    DO $$ BEGIN
      ALTER TABLE "events" ADD CONSTRAINT "events_cover_image_id_media_id_fk" FOREIGN KEY ("cover_image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    CREATE INDEX IF NOT EXISTS "events_cover_image_idx" ON "events" ("cover_image_id");
    DO $$ BEGIN
      CREATE TYPE "public"."enum_events_cover_style" AS ENUM('overlay', 'above');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "cover_style" "enum_events_cover_style" DEFAULT 'overlay';
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "events" DROP CONSTRAINT IF EXISTS "events_cover_image_id_media_id_fk";
    DROP INDEX IF EXISTS "events_cover_image_idx";
    ALTER TABLE "events" DROP COLUMN IF EXISTS "cover_image_id";
    ALTER TABLE "events" DROP COLUMN IF EXISTS "cover_style";
    DROP TYPE IF EXISTS "public"."enum_events_cover_style";
  `)
}
