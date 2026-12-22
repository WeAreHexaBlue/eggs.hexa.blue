CREATE TABLE "achievement" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"key" varchar(64) NOT NULL,
	"name" varchar(100) NOT NULL,
	"emoji" varchar(32) NOT NULL,
	"description" text,
	"metric" varchar(32) NOT NULL,
	"threshold" integer NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "achievement_key_key" UNIQUE("key"),
	CONSTRAINT "chk_achievement_threshold_pos" CHECK ("achievement"."threshold" >= 1)
);
--> statement-breakpoint
CREATE INDEX "idx_achievement_sort_id" ON "achievement" USING btree ("sort_order" int4_ops,"id" int8_ops);
--> statement-breakpoint
INSERT INTO "achievement" ("key", "name", "emoji", "description", "metric", "threshold", "sort_order") VALUES
	('first_egg', 'First Egg', '🥚', 'Create your first Egg.', 'created', 1, 10),
	('prolific_creator', 'Creator (10+ Eggs)', '✨', 'Create at least 10 Eggs.', 'created', 10, 20),
	('collector_10', '10% Collector', '🧺', 'Collect at least 10% of all Eggs.', 'collected_pct', 10, 30),
	('collector_25', '25% Collector', '📦', 'Collect at least 25% of all Eggs.', 'collected_pct', 25, 40),
	('collector_50', '50% Collector', '🏅', 'Collect at least 50% of all Eggs.', 'collected_pct', 50, 50),
	('collector_100', '100% Collector', '👑', 'Collect every single Egg.', 'collected_pct', 100, 60),
	('secret_hunter', 'Secret Hunter (10+)', '⭐', 'Collect at least 10 Secret Eggs.', 'collected_secret', 10, 70),
	('heist_master', 'Heist Master (5+ Steals)', '🥷', 'Steal at least 5 Eggs in challenge battles.', 'steals_count', 5, 80),
	('eggboard_legend', 'Eggboard Legend', '💎', 'Have a created Egg promoted to Secret on an Eggboard.', 'eggboard_secret_created', 1, 90),
	('polyglot', 'Polyglot (5+ Langs)', '🌍', 'Collect Eggs from at least 5 different languages.', 'collected_langs', 5, 100),
	('champion', 'Battler (10+ Wins)', '⚔️', 'Win at least 10 challenge battles.', 'wins', 10, 110),
	('streak_7', '7-Day Streak', '🔥', 'Reach a 7-day Daily Egg streak.', 'daily_best_streak', 7, 120),
	('streak_30', '30-Day Streak', '🌟', 'Reach a 30-day Daily Egg streak.', 'daily_best_streak', 30, 130)
ON CONFLICT ("key") DO NOTHING;