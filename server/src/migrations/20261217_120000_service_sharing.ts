import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// Sharing a service or a sermon's slides (see lib/serviceSharing): its general access and link,
// the people and teams it is shared with, and comments with suggested changes. Plain tables, read
// and written only by the sharing endpoints. Additive: nothing is shared until someone shares it.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "service_document_sharing" (
      "service_document_id" integer PRIMARY KEY REFERENCES "service_documents"("id") ON DELETE CASCADE,
      "community_id" integer NOT NULL REFERENCES "communities"("id") ON DELETE CASCADE,
      "access" varchar NOT NULL DEFAULT 'restricted' CHECK ("access" IN ('restricted', 'members', 'link')),
      "link_token" varchar UNIQUE,
      "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL
    );
    CREATE TABLE IF NOT EXISTS "service_document_shares" (
      "id" serial PRIMARY KEY,
      "service_document_id" integer NOT NULL REFERENCES "service_documents"("id") ON DELETE CASCADE,
      "community_id" integer NOT NULL REFERENCES "communities"("id") ON DELETE CASCADE,
      -- Someone removed from the directory, or a team deleted, stops having access.
      "person_id" integer REFERENCES "people"("id") ON DELETE CASCADE,
      "team_id" integer REFERENCES "teams"("id") ON DELETE CASCADE,
      "role" varchar NOT NULL CHECK ("role" IN ('viewer', 'commenter', 'editor')),
      "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      CHECK (("person_id" IS NULL) <> ("team_id" IS NULL))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS "service_document_shares_person_idx" ON "service_document_shares" ("service_document_id", "person_id") WHERE "person_id" IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS "service_document_shares_team_idx" ON "service_document_shares" ("service_document_id", "team_id") WHERE "team_id" IS NOT NULL;
    CREATE INDEX IF NOT EXISTS "service_document_shares_by_person_idx" ON "service_document_shares" ("person_id");
    CREATE INDEX IF NOT EXISTS "service_document_shares_by_team_idx" ON "service_document_shares" ("team_id");
    CREATE TABLE IF NOT EXISTS "service_document_comments" (
      "id" serial PRIMARY KEY,
      "service_document_id" integer NOT NULL REFERENCES "service_documents"("id") ON DELETE CASCADE,
      "community_id" integer NOT NULL REFERENCES "communities"("id") ON DELETE CASCADE,
      "parent_id" integer REFERENCES "service_document_comments"("id") ON DELETE CASCADE,
      "item_id" varchar(200),
      "screen" varchar(64),
      "body" text DEFAULT '' NOT NULL,
      "suggestion" jsonb,
      "status" varchar DEFAULT 'open' NOT NULL CHECK ("status" IN ('open', 'resolved', 'accepted', 'declined')),
      "author_user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
      "author_name" varchar(200) NOT NULL,
      "resolved_by_name" varchar(200),
      "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL
    );
    CREATE INDEX IF NOT EXISTS "service_document_comments_document_idx" ON "service_document_comments" ("service_document_id", "created_at");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DROP TABLE IF EXISTS "service_document_comments";
    DROP TABLE IF EXISTS "service_document_shares";
    DROP TABLE IF EXISTS "service_document_sharing";
  `)
}
