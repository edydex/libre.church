import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// Events: a built-in cover background (Night lights, Autumn, …) instead of an uploaded picture. Additive.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    DO $$ BEGIN
      CREATE TYPE "public"."enum_events_cover_preset" AS ENUM('night', 'autumn', 'spring', 'summer', 'winter', 'sunny');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "cover_preset" "enum_events_cover_preset";
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "events" DROP COLUMN IF EXISTS "cover_preset";
    DROP TYPE IF EXISTS "public"."enum_events_cover_preset";
  `)
}
