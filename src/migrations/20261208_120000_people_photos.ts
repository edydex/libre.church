import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// Profile photos: a private upload store (with a small square version for the app) and each
// directory entry's photo. Additive.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TABLE "people_photos" (
      "id" serial PRIMARY KEY NOT NULL,
      "community_id" integer NOT NULL REFERENCES "communities"("id") ON DELETE CASCADE,
      "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      "url" varchar,
      "thumbnail_u_r_l" varchar,
      "filename" varchar,
      "mime_type" varchar,
      "filesize" numeric,
      "width" numeric,
      "height" numeric,
      "focal_x" numeric,
      "focal_y" numeric,
      "sizes_avatar_url" varchar,
      "sizes_avatar_width" numeric,
      "sizes_avatar_height" numeric,
      "sizes_avatar_mime_type" varchar,
      "sizes_avatar_filesize" numeric,
      "sizes_avatar_filename" varchar
    );
    CREATE INDEX "people_photos_community_idx" ON "people_photos" ("community_id");
    CREATE INDEX "people_photos_updated_at_idx" ON "people_photos" ("updated_at");
    CREATE INDEX "people_photos_created_at_idx" ON "people_photos" ("created_at");
    CREATE UNIQUE INDEX "people_photos_filename_idx" ON "people_photos" ("filename");
    CREATE INDEX "people_photos_sizes_avatar_sizes_avatar_filename_idx" ON "people_photos" ("sizes_avatar_filename");
    ALTER TABLE "people" ADD COLUMN "photo_id" integer REFERENCES "people_photos"("id") ON DELETE SET NULL;
    CREATE INDEX "people_photo_idx" ON "people" ("photo_id");
    ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "people_photos_id" integer REFERENCES "people_photos"("id") ON DELETE CASCADE;
    CREATE INDEX "payload_locked_documents_rels_people_photos_id_idx" ON "payload_locked_documents_rels" ("people_photos_id");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "payload_locked_documents_rels" DROP COLUMN IF EXISTS "people_photos_id";
    ALTER TABLE "people" DROP COLUMN IF EXISTS "photo_id";
    DROP TABLE IF EXISTS "people_photos";
  `)
}
