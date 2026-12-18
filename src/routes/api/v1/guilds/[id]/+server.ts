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
import { hasGuildManagePermission } from "$lib/server/discord";
import { normalizeChannelRatings } from "$lib/server/guild-settings";
import {
    deleteGuildRow,
    findGuildRow,
    getGuildWithCounts,
    getOrCreateGuildRow,
    serializeGuild,
    updateGuildRow
} from "$lib/server/services/guilds";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const guildId = parseSnowflake(event.params.id, "guild_id");
        if (actor.kind === "user") {
            const ok = await hasGuildManagePermission(actor.discordUserId, guildId);
            if (!ok) {
                throw new ApiError(403, "forbidden", "You cannot manage this server.");
            }
        }

        const withCounts = event.url.searchParams.get("with_counts") === "true";
        const ensure = event.url.searchParams.get("ensure") === "true";

        if (withCounts) {
            const withCountsData = await getGuildWithCounts(guildId);
            if (!withCountsData) {
                throw new ApiError(404, "not_found", "Guild not found.");
            }
            return jsonOk({ guild: withCountsData });
        }

        const row = ensure ? await getOrCreateGuildRow(guildId) : await findGuildRow(guildId);
        if (!row) {
            throw new ApiError(404, "not_found", "Guild not found.");
        }

        return jsonOk({ guild: serializeGuild(row) });
    });
}

export async function PATCH(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const guildId = parseSnowflake(event.params.id, "guild_id");
        if (actor.kind === "user") {
            const ok = await hasGuildManagePermission(actor.discordUserId, guildId);
            if (!ok) {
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

        const updated = await updateGuildRow(guildId, patch);
        return jsonOk({ guild: serializeGuild(updated) });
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
