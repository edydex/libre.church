import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// Zeffy sign-up and payment forms: an event can show a Zeffy form, each Zeffy order
// becomes one sign-up (found again by its Zeffy payment id), and the church keeps its
// Zeffy API key and notification secret encrypted. Additive only.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "events" ADD COLUMN "zeffy_url" varchar;
    ALTER TABLE "events" ADD COLUMN "zeffy_campaign_id" varchar;
    ALTER TABLE "events" ADD COLUMN "zeffy_cash_rate_ids" jsonb;
    CREATE INDEX "events_zeffy_campaign_id_idx" ON "events" ("zeffy_campaign_id");
    ALTER TABLE "event_registrations" ADD COLUMN "zeffy_payment_id" varchar;
    CREATE UNIQUE INDEX "event_registrations_zeffy_payment_id_idx" ON "event_registrations" ("zeffy_payment_id");
    ALTER TABLE "communities" ADD COLUMN "zeffy_api_key" varchar;
    ALTER TABLE "communities" ADD COLUMN "zeffy_webhook_secret" varchar;
    ALTER TABLE "communities" ADD COLUMN "zeffy_last_event_at" timestamp(3) with time zone;
    ALTER TABLE "communities" ADD COLUMN "zeffy_last_error" varchar;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DROP INDEX IF EXISTS "event_registrations_zeffy_payment_id_idx";
    DROP INDEX IF EXISTS "events_zeffy_campaign_id_idx";
    ALTER TABLE "event_registrations" DROP COLUMN IF EXISTS "zeffy_payment_id";
    ALTER TABLE "events" DROP COLUMN IF EXISTS "zeffy_url";
    ALTER TABLE "events" DROP COLUMN IF EXISTS "zeffy_campaign_id";
    ALTER TABLE "events" DROP COLUMN IF EXISTS "zeffy_cash_rate_ids";
    ALTER TABLE "communities" DROP COLUMN IF EXISTS "zeffy_api_key";
    ALTER TABLE "communities" DROP COLUMN IF EXISTS "zeffy_webhook_secret";
    ALTER TABLE "communities" DROP COLUMN IF EXISTS "zeffy_last_event_at";
    ALTER TABLE "communities" DROP COLUMN IF EXISTS "zeffy_last_error";
  `)
}
