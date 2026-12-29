import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// Where people stay overnight, someone checked in on one day is picked up on another. The day of the
// pickup is the one chosen in the list, not always the day it was written down. Empty: the same day.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE "event_check_ins" ADD COLUMN IF NOT EXISTS "out_day" date`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE "event_check_ins" DROP COLUMN IF EXISTS "out_day"`)
}
