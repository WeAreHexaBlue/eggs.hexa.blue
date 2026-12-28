ALTER TABLE "egg" ADD COLUMN "pending_scan_actor_id" bigint;--> statement-breakpoint
ALTER TABLE "egg" ADD COLUMN "pending_scan_is_edit" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "dm_locked_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "dm_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_battle_guild_id" ON "battle" USING btree ("guild_id" int8_ops);--> statement-breakpoint
CREATE INDEX "idx_egg_attach_path" ON "egg" USING btree ("attach_path" text_ops);--> statement-breakpoint
CREATE INDEX "idx_egg_pending_secret_rating" ON "egg" USING btree ("pending_scan" bool_ops,"secret" bool_ops,"rating" text_ops);--> statement-breakpoint
CREATE INDEX "idx_egg_pending_created_at" ON "egg" USING btree ("pending_scan" bool_ops,"created_at" timestamptz_ops);