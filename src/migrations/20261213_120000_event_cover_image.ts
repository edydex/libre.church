import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// Events: an optional cover picture for the event page and link previews. Additive.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "cover_image_id" integer;
    DO $$ BEGIN
      ALTER TABLE "events" ADD CONSTRAINT "events_cover_image_id_media_id_fk" FOREIGN KEY ("cover_image_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    CREATE INDEX IF NOT EXISTS "events_cover_image_idx" ON "events" ("cover_image_id");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "events" DROP CONSTRAINT IF EXISTS "events_cover_image_id_media_id_fk";
    DROP INDEX IF EXISTS "events_cover_image_idx";
    ALTER TABLE "events" DROP COLUMN IF EXISTS "cover_image_id";
  `)
}
