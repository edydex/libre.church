import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// A street address behind an event's place name ("Word of Truth Bible Church"),
// used for hover, copy and map links, plus the church's default address for new
// events. Additive: existing events keep their place name and have no address.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "events" ADD COLUMN "address" varchar;
    ALTER TABLE "communities" ADD COLUMN "calendar_default_address" varchar;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "events" DROP COLUMN IF EXISTS "address";
    ALTER TABLE "communities" DROP COLUMN IF EXISTS "calendar_default_address";
  `)
}
