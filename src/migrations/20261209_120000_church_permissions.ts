import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// Custom access: each church membership (and each invitation) can carry the checkboxes it grants,
// as a JSON list. A missing list means "every checkbox", so leaders keep what they had until an
// administrator changes it. Additive.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "memberships" ADD COLUMN IF NOT EXISTS "permissions" jsonb;
    ALTER TABLE "community_invites" ADD COLUMN IF NOT EXISTS "permissions" jsonb;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "memberships" DROP COLUMN IF EXISTS "permissions";
    ALTER TABLE "community_invites" DROP COLUMN IF EXISTS "permissions";
  `)
}
