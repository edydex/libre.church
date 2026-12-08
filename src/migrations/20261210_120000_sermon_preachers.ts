import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// A sermon can name its preacher (a person in the church directory). Someone with "Own sermons"
// prepares only the sermons where they are the preacher. Additive.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "sermons" ADD COLUMN IF NOT EXISTS "preacher_id" integer;
    DO $$ BEGIN
      ALTER TABLE "sermons" ADD CONSTRAINT "sermons_preacher_id_people_id_fk" FOREIGN KEY ("preacher_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    CREATE INDEX IF NOT EXISTS "sermons_preacher_idx" ON "sermons" USING btree ("preacher_id");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DROP INDEX IF EXISTS "sermons_preacher_idx";
    ALTER TABLE "sermons" DROP CONSTRAINT IF EXISTS "sermons_preacher_id_people_id_fk";
    ALTER TABLE "sermons" DROP COLUMN IF EXISTS "preacher_id";
  `)
}
