CREATE TABLE IF NOT EXISTS "egg_vote" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"egg_id" integer NOT NULL,
	"voter_id" bigint NOT NULL,
	"value" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uid_egg_vote_egg_voter" UNIQUE("egg_id","voter_id"),
	CONSTRAINT "chk_egg_vote_value" CHECK ("egg_vote"."value" IN (-1, 1))
);
--> statement-breakpoint
ALTER TABLE "egg" ADD COLUMN IF NOT EXISTS "vote_score" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "egg_vote" ADD CONSTRAINT "egg_vote_egg_id_fkey" FOREIGN KEY ("egg_id") REFERENCES "public"."egg"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "egg_vote" ADD CONSTRAINT "egg_vote_voter_id_fkey" FOREIGN KEY ("voter_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_egg_vote_egg_id" ON "egg_vote" USING btree ("egg_id" int4_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_egg_vote_voter_id" ON "egg_vote" USING btree ("voter_id" int8_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_egg_vote_score" ON "egg" USING btree ("vote_score" DESC NULLS LAST int4_ops);
