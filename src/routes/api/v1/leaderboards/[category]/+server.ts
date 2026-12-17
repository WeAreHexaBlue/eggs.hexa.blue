import { ApiError, handleApi, jsonOk, parseOptionalSnowflake } from "$lib/server/api/http";
import { getLeaderboard, type LeaderboardCategory } from "$lib/server/services/leaderboards";

const VALID_CATEGORIES = new Set<LeaderboardCategory>([
    "collections",
    "creations",
    "battles",
    "battlers",
    "votes"
]);

export async function GET({ params, url }) {
    return handleApi(async () => {
        const category = params.category as LeaderboardCategory;
        if (!VALID_CATEGORIES.has(category)) {
            throw new ApiError(400, "invalid_category", "Invalid leaderboard category.");
        }

        const limitRaw = url.searchParams.get("limit");
        const limit = limitRaw ? Math.min(Math.max(Number(limitRaw) || 15, 1), 100) : 15;
        const selfId = parseOptionalSnowflake(url.searchParams.get("self_id"), "self_id");

        const result = await getLeaderboard(category, { limit, selfId });
        return jsonOk(result);
    });
}
