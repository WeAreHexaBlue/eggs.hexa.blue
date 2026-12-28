ALTER TABLE "user" ADD COLUMN "daily_last_claim_date" varchar(10);--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "daily_streak" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "daily_best_streak" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "daily_egg_id" integer;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "daily_egg_was_new" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "daily_reroll_date" varchar(10);--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "daily_freeze_week" varchar(10);--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "daily_freezes_used" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "daily_last_dm_date" varchar(10);--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_daily_egg_id_fkey" FOREIGN KEY ("daily_egg_id") REFERENCES "public"."egg"("id") ON DELETE set null ON UPDATE no action;