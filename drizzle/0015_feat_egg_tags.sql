ALTER TABLE "egg" ADD COLUMN "tags" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_egg_tags_gin" ON "egg" USING gin ("tags" array_ops);