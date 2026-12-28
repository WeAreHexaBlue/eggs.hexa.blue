CREATE TABLE IF NOT EXISTS "battle_challenge" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"code" varchar(32) NOT NULL,
	"challenger_id" bigint NOT NULL,
	"opponent_id" bigint,
	"egg_a_id" integer NOT NULL,
	"duration_minutes" integer DEFAULT 5 NOT NULL,
	"status" varchar(16) DEFAULT 'OPEN' NOT NULL,
	"battle_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "uid_battle_challenge_code" UNIQUE("code")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "battle_challenge" ADD CONSTRAINT "fk_battle_challenge_challenger" FOREIGN KEY ("challenger_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "battle_challenge" ADD CONSTRAINT "fk_battle_challenge_opponent" FOREIGN KEY ("opponent_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "battle_challenge" ADD CONSTRAINT "fk_battle_challenge_egg_a" FOREIGN KEY ("egg_a_id") REFERENCES "public"."egg"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "battle_challenge" ADD CONSTRAINT "fk_battle_challenge_battle" FOREIGN KEY ("battle_id") REFERENCES "public"."battle"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_battle_challenge_challenger" ON "battle_challenge" USING btree ("challenger_id" int8_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_battle_challenge_status" ON "battle_challenge" USING btree ("status" text_ops);
