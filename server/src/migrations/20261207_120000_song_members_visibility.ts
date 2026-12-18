import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// Songs gain a "Members" publication level: signed-in members of the church see them in member
// apps such as libre.church, and anyone with the song page's link; the website songbook and the
// anonymous catalog never list them. New songs default to Members (set by the app, so the column's
// database default stays as it was: a new enum value cannot be used in the transaction that adds it).
// Additive: existing songs keep their setting.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`ALTER TYPE "enum_songs_songbook_visibility" ADD VALUE IF NOT EXISTS 'members' BEFORE 'unlisted';`)
}

// Postgres cannot drop an enum value; going back makes Members songs Private again (and drops
// their shared words), which is what older servers expect.
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    UPDATE "songs" SET "songbook_visibility" = 'private', "songbook_content" = NULL WHERE "songbook_visibility" = 'members';
  `)
}
