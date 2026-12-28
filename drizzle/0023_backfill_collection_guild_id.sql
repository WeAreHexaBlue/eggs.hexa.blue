UPDATE "user_collected_eggs" AS uce
SET "guild_id" = adc."guild_id"
FROM (
	SELECT DISTINCT ON ("claimed_by_user_id", "egg_id")
		"claimed_by_user_id",
		"egg_id",
		"guild_id"
	FROM "auto_drop_claim"
	WHERE "guild_id" IS NOT NULL
	ORDER BY "claimed_by_user_id", "egg_id", "claimed_at" DESC
) AS adc
WHERE uce."guild_id" IS NULL
	AND uce."user_id" = adc."claimed_by_user_id"
	AND uce."egg_id" = adc."egg_id"
	AND EXISTS (SELECT 1 FROM "guild" g WHERE g."id" = adc."guild_id");--> statement-breakpoint
UPDATE "user_collected_eggs" AS uce
SET "guild_id" = b."guild_id"
FROM (
	SELECT DISTINCT ON ("winner_user_id", "stolen_egg_id")
		"winner_user_id",
		"stolen_egg_id",
		"guild_id"
	FROM "battle"
	WHERE "stolen_at" IS NOT NULL
		AND "stolen_egg_id" IS NOT NULL
		AND "winner_user_id" IS NOT NULL
		AND "guild_id" IS NOT NULL
	ORDER BY "winner_user_id", "stolen_egg_id", "stolen_at" DESC
) AS b
WHERE uce."guild_id" IS NULL
	AND uce."user_id" = b."winner_user_id"
	AND uce."egg_id" = b."stolen_egg_id"
	AND EXISTS (SELECT 1 FROM "guild" g WHERE g."id" = b."guild_id");
