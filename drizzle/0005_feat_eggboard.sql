CREATE TABLE IF NOT EXISTS "eggboard_entry" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"guild_id" bigint NOT NULL,
	"source_channel_id" bigint NOT NULL,
	"source_message_id" bigint NOT NULL,
	"board_channel_id" bigint NOT NULL,
	"board_message_id" bigint,
	"egg_id" integer,
	"reaction_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uid_eggboard_entry_source_msg" UNIQUE("guild_id","source_message_id")
);
--> statement-breakpoint
ALTER TABLE "egg" ADD COLUMN IF NOT EXISTS "eggboard" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "guild" ADD COLUMN IF NOT EXISTS "eggboard_channel_id" bigint;
--> statement-breakpoint
ALTER TABLE "guild" ADD COLUMN IF NOT EXISTS "eggboard_threshold" integer DEFAULT 5 NOT NULL;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "eggboard_entry" ADD CONSTRAINT "eggboard_entry_guild_id_fkey" FOREIGN KEY ("guild_id") REFERENCES "public"."guild"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "eggboard_entry" ADD CONSTRAINT "eggboard_entry_egg_id_fkey" FOREIGN KEY ("egg_id") REFERENCES "public"."egg"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_eggboard_entry_egg_id" ON "eggboard_entry" USING btree ("egg_id" int4_ops);
