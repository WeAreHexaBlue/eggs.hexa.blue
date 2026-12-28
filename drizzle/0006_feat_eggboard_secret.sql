ALTER TABLE "guild" ADD COLUMN IF NOT EXISTS "eggboard_secret_enabled" boolean DEFAULT true NOT NULL;
