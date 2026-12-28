DROP INDEX "idx_user_id_f555bd";--> statement-breakpoint
DROP INDEX "idx_egg_vote_egg_id";--> statement-breakpoint
DROP INDEX "idx_guild_id_b011ce";--> statement-breakpoint
CREATE INDEX "idx_battle_status_ends_at" ON "battle" USING btree ("status" text_ops,"ends_at" timestamptz_ops);--> statement-breakpoint
CREATE INDEX "idx_battle_egg_a_id" ON "battle" USING btree ("egg_a_id" int4_ops);--> statement-breakpoint
CREATE INDEX "idx_battle_egg_b_id" ON "battle" USING btree ("egg_b_id" int4_ops);--> statement-breakpoint
CREATE INDEX "idx_battle_winner_id" ON "battle" USING btree ("winner_id" int4_ops);--> statement-breakpoint
CREATE INDEX "idx_battle_user_a_id" ON "battle" USING btree ("user_a_id" int8_ops);--> statement-breakpoint
CREATE INDEX "idx_battle_user_b_id" ON "battle" USING btree ("user_b_id" int8_ops);--> statement-breakpoint
CREATE INDEX "idx_battle_winner_user_id" ON "battle" USING btree ("winner_user_id" int8_ops);--> statement-breakpoint
CREATE INDEX "idx_battle_challenge_opponent_id" ON "battle_challenge" USING btree ("opponent_id" int8_ops);--> statement-breakpoint
CREATE INDEX "idx_battle_vote_voter_id" ON "battle_vote" USING btree ("voter_id" int8_ops);--> statement-breakpoint
CREATE INDEX "idx_egg_creator_id" ON "egg" USING btree ("creator_id" int8_ops);--> statement-breakpoint
CREATE INDEX "idx_egg_origin_id" ON "egg" USING btree ("origin_id" int8_ops);--> statement-breakpoint
CREATE INDEX "idx_egg_attach_link" ON "egg" USING btree ("attach_link" text_ops);--> statement-breakpoint
CREATE INDEX "idx_egg_pending_scan" ON "egg" USING btree ("id" int4_ops) WHERE "egg"."pending_scan" = true;--> statement-breakpoint
CREATE INDEX "idx_user_collected_eggs_egg_id" ON "user_collected_eggs" USING btree ("egg_id" int4_ops);--> statement-breakpoint
DROP INDEX IF EXISTS "idx_user_favorite_eggs_user_created";--> statement-breakpoint
CREATE INDEX "idx_user_favorite_eggs_user_created" ON "user_favorite_eggs" USING btree ("user_id" int8_ops,"created_at" DESC NULLS LAST);--> statement-breakpoint
DROP INDEX IF EXISTS "idx_notification_user_created";--> statement-breakpoint
CREATE INDEX "idx_notification_user_created" ON "notification" USING btree ("user_id" int8_ops,"created_at" DESC NULLS LAST);