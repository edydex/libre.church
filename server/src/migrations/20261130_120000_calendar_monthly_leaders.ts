import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// "First Friday of the month" and "last Monday of the month" repeats, and
// "Leaders only" events. Additive: existing monthly events keep repeating on
// the same date, and existing visibility choices are unchanged.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TYPE "enum_events_monthly_pattern" AS ENUM ('date', 'weekday', 'last-weekday');
    ALTER TABLE "events" ADD COLUMN "monthly_pattern" "enum_events_monthly_pattern" DEFAULT 'date';
    ALTER TYPE "enum_events_visibility" ADD VALUE IF NOT EXISTS 'leaders';
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // PostgreSQL cannot remove an enum value; leaders-only events become members-only.
  await db.execute(sql`
    UPDATE "events" SET "visibility" = 'members' WHERE "visibility"::text = 'leaders';
    ALTER TABLE "events" DROP COLUMN IF EXISTS "monthly_pattern";
    DROP TYPE IF EXISTS "enum_events_monthly_pattern";
  `)
}
