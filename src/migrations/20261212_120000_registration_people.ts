import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// Sign-ups: each person's answers (questions asked for each person), and no email needed for
// someone an organizer adds by hand. Additive; down restores NOT NULL only when no row lacks an email.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "event_registrations" ADD COLUMN IF NOT EXISTS "people" jsonb;
    ALTER TABLE "event_registrations" ALTER COLUMN "email" DROP NOT NULL;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "event_registrations" DROP COLUMN IF EXISTS "people";
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM "event_registrations" WHERE "email" IS NULL) THEN
        ALTER TABLE "event_registrations" ALTER COLUMN "email" SET NOT NULL;
      END IF;
    END $$;
  `)
}
