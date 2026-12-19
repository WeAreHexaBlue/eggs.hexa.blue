CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS "auth";
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auth"."account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp,
	"refresh_token_expires_at" timestamp,
	"scope" text,
	"password" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "battle" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"channel_id" bigint,
	"message_id" bigint,
	"ends_at" timestamp with time zone NOT NULL,
	"status" varchar(10) DEFAULT 'OPEN' NOT NULL,
	"egg_a_id" integer,
	"egg_b_id" integer,
	"guild_id" bigint,
	"user_a_id" bigint,
	"user_b_id" bigint,
	"winner_id" integer,
	"winner_user_id" bigint
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "battle_vote" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"choice" integer NOT NULL,
	"battle_id" bigint NOT NULL,
	"voter_id" bigint NOT NULL,
	CONSTRAINT "uid_battle_vote_battle__74db0b" UNIQUE("battle_id","voter_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user" (
	"id" bigint PRIMARY KEY NOT NULL,
	"lang" varchar(5) DEFAULT '' NOT NULL,
	"banned" boolean DEFAULT false NOT NULL,
	"public" boolean DEFAULT true NOT NULL,
	"allow_explicit_dms" boolean DEFAULT false NOT NULL,
	"last_daily_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "egg" (
	"id" serial PRIMARY KEY NOT NULL,
	"text" text,
	"attach_path" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"edited_at" timestamp with time zone DEFAULT now() NOT NULL,
	"creator_id" bigint,
	"origin_id" bigint,
	"attach_hash" varchar(64),
	"attach_link" text,
	"secret" boolean DEFAULT false NOT NULL,
	"rating" varchar(12) DEFAULT 'SAFE' NOT NULL,
	"lang" varchar(5) DEFAULT 'en' NOT NULL,
	"pending_scan" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "embedhost" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"host" varchar(253) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "embedhost_host_key" UNIQUE("host")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "guild" (
	"id" bigint PRIMARY KEY NOT NULL,
	"lang" varchar(5) DEFAULT 'en' NOT NULL,
	"allow_ext_lang" boolean DEFAULT true NOT NULL,
	"description" text,
	"invite" text,
	"logch" bigint,
	"ratings" jsonb DEFAULT '{"normal":["SAFE","QUESTIONABLE"],"nsfw":["SAFE","QUESTIONABLE","EXPLICIT"]}'::jsonb NOT NULL,
	"view_join_button" boolean DEFAULT true NOT NULL,
	"battle_time" bigint DEFAULT 600000000 NOT NULL,
	"channel_ratings" jsonb DEFAULT '{"safe":[],"questionable":[],"explicit":[]}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "guild_filtered_eggs" (
	"guild_id" bigint NOT NULL,
	"egg_id" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "presence" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"text" text NOT NULL,
	"info" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"code" text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "report" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"egg_id" integer NOT NULL,
	"reporter_id" bigint NOT NULL,
	"log_message_id" bigint,
	"reason" varchar(200),
	CONSTRAINT "uid_report_egg_id_184ac7" UNIQUE("egg_id","reporter_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auth"."session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auth"."user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_collected_eggs" (
	"user_id" bigint NOT NULL,
	"egg_id" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auth"."verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "auth"."account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "battle" ADD CONSTRAINT "fk_battle_egg_a" FOREIGN KEY ("egg_a_id") REFERENCES "public"."egg"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "battle" ADD CONSTRAINT "fk_battle_egg_b" FOREIGN KEY ("egg_b_id") REFERENCES "public"."egg"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "battle" ALTER COLUMN "guild_id" DROP NOT NULL;
--> statement-breakpoint
DO $$ BEGIN
	IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'battle_guild_id_fkey') THEN
		ALTER TABLE "battle" DROP CONSTRAINT "battle_guild_id_fkey";
	END IF;
	ALTER TABLE "battle" ADD CONSTRAINT "battle_guild_id_fkey" FOREIGN KEY ("guild_id") REFERENCES "public"."guild"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "battle" ADD CONSTRAINT "fk_battle_user_a" FOREIGN KEY ("user_a_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "battle" ADD CONSTRAINT "fk_battle_user_b" FOREIGN KEY ("user_b_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "battle" ADD CONSTRAINT "fk_battle_winner" FOREIGN KEY ("winner_id") REFERENCES "public"."egg"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "battle" ADD CONSTRAINT "fk_battle_winner_user" FOREIGN KEY ("winner_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "battle_vote" ADD CONSTRAINT "battle_vote_battle_id_fkey" FOREIGN KEY ("battle_id") REFERENCES "public"."battle"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "battle_vote" ADD CONSTRAINT "battle_vote_voter_id_fkey" FOREIGN KEY ("voter_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
	IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'egg_creator_id_fkey') THEN
		ALTER TABLE "egg" DROP CONSTRAINT "egg_creator_id_fkey";
	END IF;
	ALTER TABLE "egg" ADD CONSTRAINT "egg_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
	IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'egg_origin_id_fkey') THEN
		ALTER TABLE "egg" DROP CONSTRAINT "egg_origin_id_fkey";
	END IF;
	ALTER TABLE "egg" ADD CONSTRAINT "egg_origin_id_fkey" FOREIGN KEY ("origin_id") REFERENCES "public"."guild"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
UPDATE "egg" SET "secret" = false WHERE "secret" IS NULL;
--> statement-breakpoint
ALTER TABLE "egg" ALTER COLUMN "secret" SET DEFAULT false, ALTER COLUMN "secret" SET NOT NULL;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "guild_filtered_eggs" ADD CONSTRAINT "guild_filtered_eggs_guild_id_fkey" FOREIGN KEY ("guild_id") REFERENCES "public"."guild"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "guild_filtered_eggs" ADD CONSTRAINT "guild_filtered_eggs_egg_id_fkey" FOREIGN KEY ("egg_id") REFERENCES "public"."egg"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "report" ADD CONSTRAINT "report_egg_id_fkey" FOREIGN KEY ("egg_id") REFERENCES "public"."egg"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "report" ADD CONSTRAINT "report_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "auth"."session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "user_collected_eggs" ADD CONSTRAINT "user_collected_eggs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "user_collected_eggs" ADD CONSTRAINT "user_collected_eggs_egg_id_fkey" FOREIGN KEY ("egg_id") REFERENCES "public"."egg"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_userId_idx" ON "auth"."account" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_battle_ends_at_447025" ON "battle" USING btree ("ends_at" timestamptz_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_user_id_f555bd" ON "user" USING btree ("id" int8_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_user_last_da_8314b5" ON "user" USING btree ("last_daily_at" timestamptz_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_egg_attach__91d888" ON "egg" USING btree ("attach_hash" text_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_egg_text_trgm" ON "egg" USING gin ("text" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_guild_id_b011ce" ON "guild" USING btree ("id" int8_ops);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uidx_guild_filte_guild_i_905755" ON "guild_filtered_eggs" USING btree ("guild_id" int8_ops,"egg_id" int4_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "session_userId_idx" ON "auth"."session" USING btree ("user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uidx_user_collec_user_id_29d788" ON "user_collected_eggs" USING btree ("user_id" int8_ops,"egg_id" int4_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "verification_identifier_idx" ON "auth"."verification" USING btree ("identifier");
