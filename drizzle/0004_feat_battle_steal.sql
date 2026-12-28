ALTER TABLE "battle" ADD COLUMN IF NOT EXISTS "stolen_egg_id" integer;
--> statement-breakpoint
ALTER TABLE "battle" ADD COLUMN IF NOT EXISTS "stolen_at" timestamp with time zone;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "battle" ADD CONSTRAINT "fk_battle_stolen_egg" FOREIGN KEY ("stolen_egg_id") REFERENCES "public"."egg"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
