import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// Media in the service editors: what planners pinned, renamed, hid or uploaded to keep. The pictures
// and videos themselves are found in the church's services, so nothing else is stored.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE "communities" ADD COLUMN IF NOT EXISTS "presentation_media" jsonb;`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE "communities" DROP COLUMN IF EXISTS "presentation_media";`)
}
