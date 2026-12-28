import { requireAuth, requireBot, resolveActor } from "$lib/server/api/auth";
import {
    ApiError,
    handleApi,
    jsonOk,
    parseJsonBody,
    parseOptionalSnowflake,
    parseRatingsList,
    parseSnowflake
} from "$lib/server/api/http";
import { isValidAutoDropInterval } from "$lib/server/boosts";
import { hasGuildManagePermission, isGlobalMod } from "$lib/server/discord";
import { normalizeChannelRatings } from "$lib/server/guild-settings";
import { getGuildBoostSummary } from "$lib/server/services/boosts";
import {
    deleteGuildRow,
    findGuildRow,
    getGuildWithCounts,
    getOrCreateGuildRow,
    serializeGuild,
    updateGuildRow,
    validateGuildDiscordPatch
} from "$lib/server/services/guilds";
import { createCooldownTracker } from "$lib/server/web-ratelimit";

const guildPatchLimiter = createCooldownTracker(1_000);

function attachBoostFields<T extends ReturnType<typeof serializeGuild>>(
    serialized: T,
    boost: Awaited<ReturnType<typeof getGuildBoostSummary>>
) {
    return {
        ...serialized,
        boost_count: boost.boost_count,
        boost_tier: boost.boost_tier,
        effective_eggboard_emoji: boost.effective_eggboard_emoji,
        effective_auto_drop_interval_hours: boost.effective_auto_drop_interval_hours
    };
}

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const guildId = parseSnowflake(event.params.id, "guild_id");
        if (actor.kind === "user") {
            const [canManage, isMod] = await Promise.all([
                hasGuildManagePermission(actor.discordUserId, guildId),
                isGlobalMod(actor.discordUserId)
            ]);
            if (!canManage && !isMod) {
                throw new ApiError(403, "forbidden", "You cannot manage this server.");
            }
        }

        const withCounts = event.url.searchParams.get("with_counts") === "true";
        const ensure = event.url.searchParams.get("ensure") === "true";

        if (withCounts) {
            const [withCountsData, boost] = await Promise.all([
                getGuildWithCounts(guildId),
                getGuildBoostSummary(guildId)
            ]);
            if (!withCountsData) {
                throw new ApiError(404, "not_found", "Guild not found.");
            }
            return jsonOk({ guild: attachBoostFields(withCountsData, boost) });
        }

        const [row, boost] = await Promise.all([
            ensure ? getOrCreateGuildRow(guildId) : findGuildRow(guildId),
            getGuildBoostSummary(guildId)
        ]);
        if (!row) {
            throw new ApiError(404, "not_found", "Guild not found.");
        }

        return jsonOk({ guild: attachBoostFields(serializeGuild(row), boost) });
    });
}

export async function PATCH(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const guildId = parseSnowflake(event.params.id, "guild_id");
        if (actor.kind === "user") {
            const rl = guildPatchLimiter.checkAndConsume(actor.discordUserId.toString());
            if (!rl.allowed) {
                throw new ApiError(429, "cooldown", "Please wait before updating settings again.", {
                    retry_after_ms: rl.retryAfterMs
                });
            }
            const [canManage, isMod] = await Promise.all([
                hasGuildManagePermission(actor.discordUserId, guildId),
                isGlobalMod(actor.discordUserId)
            ]);
            if (!canManage && !isMod) {
                throw new ApiError(403, "forbidden", "You cannot manage this server.");
            }
        }

        const body = await parseJsonBody<Record<string, unknown>>(event.request);
        const patch: Parameters<typeof updateGuildRow>[1] = {};

        if (typeof body.lang === "string") patch.lang = body.lang;
        if (typeof body.allow_ext_lang === "boolean") patch.allow_ext_lang = body.allow_ext_lang;
        if (body.description !== undefined) {
            patch.description = typeof body.description === "string" ? body.description : null;
        }
        if (body.invite !== undefined) {
            patch.invite = typeof body.invite === "string" ? body.invite : null;
        }
        if (body.logch !== undefined) {
            patch.logch = parseOptionalSnowflake(body.logch, "logch");
        }
        if (body.view_join_button === true || body.view_join_button === false) {
            patch.view_join_button = body.view_join_button;
        }
        if (body.ratings && typeof body.ratings === "object") {
            const r = body.ratings as Record<string, unknown>;
            patch.ratings = {
                normal: parseRatingsList(r.normal, "ratings.normal"),
                nsfw: parseRatingsList(r.nsfw, "ratings.nsfw")
            };
        }
        if (typeof body.battle_time_minutes === "number") {
            patch.battle_time_minutes = body.battle_time_minutes;
        } else if (typeof body.battle_time_us === "number") {
            patch.battle_time_us = body.battle_time_us;
        }
        if (body.channel_ratings !== undefined) {
            patch.channel_ratings = normalizeChannelRatings(body.channel_ratings);
        }
        if (body.eggboard_channel_id !== undefined) {
            patch.eggboard_channel_id = parseOptionalSnowflake(
                body.eggboard_channel_id,
                "eggboard_channel_id"
            );
        }
        if (body.eggboard_threshold !== undefined) {
            if (typeof body.eggboard_threshold !== "number") {
                throw new ApiError(
                    400,
                    "invalid_eggboard_threshold",
                    "Eggboard threshold must be between 1 and 1000."
                );
            }
            patch.eggboard_threshold = body.eggboard_threshold;
        }
        if (typeof body.eggboard_secret_enabled === "boolean") {
            patch.eggboard_secret_enabled = body.eggboard_secret_enabled;
        }
        if (body.eggboard_emoji !== undefined) {
            patch.eggboard_emoji =
                typeof body.eggboard_emoji === "string" ? body.eggboard_emoji : null;
        }
        if (body.auto_drop_channel_id !== undefined) {
            patch.auto_drop_channel_id = parseOptionalSnowflake(
                body.auto_drop_channel_id,
                "auto_drop_channel_id"
            );
        }
        if (body.auto_drop_interval_hours !== undefined) {
            if (body.auto_drop_interval_hours === null) {
                patch.auto_drop_interval_hours = null;
            } else if (
                typeof body.auto_drop_interval_hours === "number" &&
                isValidAutoDropInterval(body.auto_drop_interval_hours)
            ) {
                patch.auto_drop_interval_hours = body.auto_drop_interval_hours;
            } else {
                throw new ApiError(
                    400,
                    "invalid_auto_drop_interval",
                    "Auto-Drop interval must be 3, 6, 12, or 24 hours."
                );
            }
        }

        const settingEmoji =
            patch.eggboard_emoji !== undefined &&
            patch.eggboard_emoji !== null &&
            patch.eggboard_emoji.trim() !== "";
        const settingAutoDrop =
            (patch.auto_drop_channel_id !== undefined && patch.auto_drop_channel_id !== null) ||
            (patch.auto_drop_interval_hours !== undefined &&
                patch.auto_drop_interval_hours !== null);

        if (settingEmoji || settingAutoDrop) {
            const boost = await getGuildBoostSummary(guildId);
            if (boost.boost_tier < 1) {
                throw new ApiError(
                    403,
                    "boost_required",
                    "This server needs at least 1 active 💎 Supporter Boost to configure this perk."
                );
            }
            if (patch.auto_drop_interval_hours === 3 && boost.boost_tier < 2) {
                throw new ApiError(
                    403,
                    "boost_tier_2_required",
                    "3-hour Auto-Drop requires Tier 2 (2+ active 💎 Supporter Boosts)."
                );
            }
            if (settingEmoji && patch.eggboard_emoji && actor.kind === "user") {
                await validateGuildDiscordPatch(guildId, patch, {
                    verifyCustomEmoji: true,
                    verifyChannels: false
                });
            }
        }

        if (actor.kind === "user") {
            await validateGuildDiscordPatch(guildId, patch, {
                verifyCustomEmoji: false,
                verifyChannels: true
            });
        }

        const updated = await updateGuildRow(guildId, patch);
        const updatedBoost = await getGuildBoostSummary(guildId);
        return jsonOk({ guild: attachBoostFields(serializeGuild(updated), updatedBoost) });
    });
}

export async function DELETE(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const guildId = parseSnowflake(event.params.id, "guild_id");
        const deleted = await deleteGuildRow(guildId);
        return jsonOk({ deleted });
    });
}
