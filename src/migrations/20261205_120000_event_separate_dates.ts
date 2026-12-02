import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// One date of a repeating event can get its own one-time event (its own page, sign-ups and
// files). The series remembers which, and skips that date. Deleting that event sets this to
// null, so the date returns to the series. Additive.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "events_exceptions" ADD COLUMN "separate_event_id" integer REFERENCES "events"("id") ON DELETE SET NULL;
    CREATE INDEX "events_exceptions_separate_event_idx" ON "events_exceptions" ("separate_event_id");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DROP INDEX IF EXISTS "events_exceptions_separate_event_idx";
    ALTER TABLE "events_exceptions" DROP COLUMN IF EXISTS "separate_event_id";
  `)
}
