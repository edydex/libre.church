import { sql, type MigrateUpArgs, type MigrateDownArgs } from '@payloadcms/db-postgres'

// A song's "Tags" become its Category, named by the church: Communal, Choir, Solo and Youth to
// start, and any the church adds. The values move from a fixed list to the song's text lists,
// spelled as they show ("choir" becomes "Choir"); the sort key stays lowercase.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    INSERT INTO "songs_texts" ("order", "parent_id", "path", "text")
      SELECT "order", "parent_id", 'tags',
        CASE "value"::text WHEN 'choir' THEN 'Choir' WHEN 'communal' THEN 'Communal' WHEN 'solo' THEN 'Solo' END
      FROM "songs_tags" WHERE "value" IS NOT NULL;
    DROP TABLE "songs_tags";
    DROP TYPE "enum_songs_tags";
  `)
}

// Back to the fixed list: the three it knew are kept, and any other category is dropped.
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    CREATE TYPE "enum_songs_tags" AS ENUM ('solo', 'choir', 'communal');
    CREATE TABLE "songs_tags" ("id" serial PRIMARY KEY, "order" integer NOT NULL, "parent_id" integer NOT NULL, "value" "enum_songs_tags");
    ALTER TABLE "songs_tags" ADD CONSTRAINT "songs_tags_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "songs"("id") ON DELETE cascade;
    CREATE INDEX "songs_tags_order_idx" ON "songs_tags" ("order");
    CREATE INDEX "songs_tags_parent_idx" ON "songs_tags" ("parent_id");
    CREATE INDEX "songs_tags_value_idx" ON "songs_tags" ("value");
    INSERT INTO "songs_tags" ("order", "parent_id", "value")
      SELECT row_number() OVER (PARTITION BY "parent_id" ORDER BY "order"), "parent_id", lower("text")::"enum_songs_tags"
      FROM "songs_texts" WHERE "path" = 'tags' AND lower("text") IN ('solo', 'choir', 'communal');
    DELETE FROM "songs_texts" WHERE "path" = 'tags';
    UPDATE "songs" SET "tag_sort_key" = coalesce(
      (SELECT string_agg("value"::text, ',' ORDER BY "order") FROM "songs_tags" WHERE "parent_id" = "songs"."id"), '~');
  `)
}
