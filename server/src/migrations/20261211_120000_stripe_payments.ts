import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// Stripe: the church's restricted key and webhook (sealed), Stripe references on paid sign-ups,
// and gifts (one row per payment, one-time or monthly). Additive.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "communities" ADD COLUMN IF NOT EXISTS "stripe_api_key" varchar;
    ALTER TABLE "communities" ADD COLUMN IF NOT EXISTS "stripe_webhook_secret" varchar;
    ALTER TABLE "communities" ADD COLUMN IF NOT EXISTS "stripe_mode" varchar;
    ALTER TABLE "communities" ADD COLUMN IF NOT EXISTS "stripe_last_event_at" timestamp(3) with time zone;
    ALTER TABLE "communities" ADD COLUMN IF NOT EXISTS "stripe_last_error" varchar;
    ALTER TABLE "communities" ADD COLUMN IF NOT EXISTS "giving_enabled" boolean DEFAULT false;
    ALTER TABLE "communities" ADD COLUMN IF NOT EXISTS "giving_funds" jsonb;
    ALTER TABLE "communities" ADD COLUMN IF NOT EXISTS "giving_portal_url" varchar;
    ALTER TABLE "event_registrations" ADD COLUMN IF NOT EXISTS "stripe_checkout_id" varchar;
    ALTER TABLE "event_registrations" ADD COLUMN IF NOT EXISTS "stripe_payment_intent_id" varchar;
    CREATE INDEX IF NOT EXISTS "event_registrations_stripe_checkout_id_idx" ON "event_registrations" ("stripe_checkout_id");
    CREATE UNIQUE INDEX IF NOT EXISTS "event_registrations_stripe_payment_intent_id_idx" ON "event_registrations" ("stripe_payment_intent_id");
    DO $$ BEGIN
      CREATE TYPE "public"."enum_gifts_frequency" AS ENUM('one-time', 'monthly');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    DO $$ BEGIN
      CREATE TYPE "public"."enum_gifts_status" AS ENUM('pending', 'paid', 'failed', 'refunded');
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    CREATE TABLE IF NOT EXISTS "gifts" (
      "id" serial PRIMARY KEY NOT NULL,
      "community_id" integer,
      "donor_name" varchar,
      "email" varchar,
      "amount_cents" numeric NOT NULL,
      "currency" varchar DEFAULT 'USD',
      "frequency" "enum_gifts_frequency" DEFAULT 'one-time' NOT NULL,
      "fund" varchar,
      "status" "enum_gifts_status" DEFAULT 'pending' NOT NULL,
      "mode" varchar,
      "paid_at" timestamp(3) with time zone,
      "stripe_checkout_id" varchar,
      "stripe_payment_intent_id" varchar,
      "stripe_invoice_id" varchar,
      "stripe_subscription_id" varchar,
      "stripe_customer_id" varchar,
      "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
    );
    DO $$ BEGIN
      ALTER TABLE "gifts" ADD CONSTRAINT "gifts_community_id_communities_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE set null ON UPDATE no action;
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    CREATE INDEX IF NOT EXISTS "gifts_community_idx" ON "gifts" ("community_id");
    CREATE INDEX IF NOT EXISTS "gifts_email_idx" ON "gifts" ("email");
    CREATE INDEX IF NOT EXISTS "gifts_status_idx" ON "gifts" ("status");
    CREATE INDEX IF NOT EXISTS "gifts_paid_at_idx" ON "gifts" ("paid_at");
    CREATE UNIQUE INDEX IF NOT EXISTS "gifts_stripe_checkout_id_idx" ON "gifts" ("stripe_checkout_id");
    CREATE UNIQUE INDEX IF NOT EXISTS "gifts_stripe_invoice_id_idx" ON "gifts" ("stripe_invoice_id");
    CREATE INDEX IF NOT EXISTS "gifts_stripe_payment_intent_id_idx" ON "gifts" ("stripe_payment_intent_id");
    CREATE INDEX IF NOT EXISTS "gifts_stripe_subscription_id_idx" ON "gifts" ("stripe_subscription_id");
    CREATE INDEX IF NOT EXISTS "gifts_updated_at_idx" ON "gifts" ("updated_at");
    CREATE INDEX IF NOT EXISTS "gifts_created_at_idx" ON "gifts" ("created_at");
    ALTER TABLE "payload_locked_documents_rels" ADD COLUMN IF NOT EXISTS "gifts_id" integer;
    DO $$ BEGIN
      ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_gifts_fk" FOREIGN KEY ("gifts_id") REFERENCES "public"."gifts"("id") ON DELETE cascade ON UPDATE no action;
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    CREATE INDEX IF NOT EXISTS "payload_locked_documents_rels_gifts_id_idx" ON "payload_locked_documents_rels" ("gifts_id");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_gifts_fk";
    DROP INDEX IF EXISTS "payload_locked_documents_rels_gifts_id_idx";
    ALTER TABLE "payload_locked_documents_rels" DROP COLUMN IF EXISTS "gifts_id";
    DROP TABLE IF EXISTS "gifts" CASCADE;
    DROP TYPE IF EXISTS "public"."enum_gifts_status";
    DROP TYPE IF EXISTS "public"."enum_gifts_frequency";
    DROP INDEX IF EXISTS "event_registrations_stripe_payment_intent_id_idx";
    DROP INDEX IF EXISTS "event_registrations_stripe_checkout_id_idx";
    ALTER TABLE "event_registrations" DROP COLUMN IF EXISTS "stripe_payment_intent_id";
    ALTER TABLE "event_registrations" DROP COLUMN IF EXISTS "stripe_checkout_id";
    ALTER TABLE "communities" DROP COLUMN IF EXISTS "giving_portal_url";
    ALTER TABLE "communities" DROP COLUMN IF EXISTS "giving_funds";
    ALTER TABLE "communities" DROP COLUMN IF EXISTS "giving_enabled";
    ALTER TABLE "communities" DROP COLUMN IF EXISTS "stripe_last_error";
    ALTER TABLE "communities" DROP COLUMN IF EXISTS "stripe_last_event_at";
    ALTER TABLE "communities" DROP COLUMN IF EXISTS "stripe_mode";
    ALTER TABLE "communities" DROP COLUMN IF EXISTS "stripe_webhook_secret";
    ALTER TABLE "communities" DROP COLUMN IF EXISTS "stripe_api_key";
  `)
}
