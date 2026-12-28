import { resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseOptionalSnowflake } from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import {
    getLeaderboard,
    isServerLeaderboardCategory,
    type LeaderboardCategory
} from "$lib/server/services/leaderboards";

const VALID_CATEGORIES = new Set<LeaderboardCategory>([
    "collections",
    "creations",
    "battles",
    "battlers",
    "votes",
    "server_creations",
    "server_collections",
    "servers"
]);

export async function GET(event) {
    const { params, url } = event;
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const isBot = actor.kind === "bot";
        const isMod = actor.kind === "user" ? await isGlobalMod(actor.discordUserId) : false;
        const canQueryArbitrarySelf = isBot || isMod;

        const category = params.category as LeaderboardCategory;
        if (!VALID_CATEGORIES.has(category)) {
            throw new ApiError(400, "invalid_category", "Invalid leaderboard category.");
        }

        const limitRaw = url.searchParams.get("limit");
        const parsedLimit = limitRaw !== null ? Number(limitRaw) : NaN;
        const limit = Number.isFinite(parsedLimit)
            ? Math.min(Math.max(Math.trunc(parsedLimit), 1), 100)
            : 15;
        const selfId = canQueryArbitrarySelf
            ? parseOptionalSnowflake(url.searchParams.get("self_id"), "self_id")
            : actor.kind === "user"
              ? actor.discordUserId
              : null;

        const result = await getLeaderboard(category, { limit, selfId });

        if (isBot || isMod || isServerLeaderboardCategory(category)) {
            return jsonOk(result);
        }

        const viewerIdStr = actor.kind === "user" ? actor.discordUserId.toString() : null;
        const isEggCategory = category === "votes" || category === "battles";
        const entries = result.entries.map((entry) => {
            if (isEggCategory) {
                if (
                    entry.creator_public === false &&
                    entry.creator_id !== null &&
                    entry.creator_id !== viewerIdStr
                ) {
                    return { ...entry, creator_id: null };
                }
                return entry;
            }
            if (entry.public === false && entry.id !== viewerIdStr) {
                return { ...entry, id: "" };
            }
            return entry;
        });

        return jsonOk({ ...result, entries });
    });
}
