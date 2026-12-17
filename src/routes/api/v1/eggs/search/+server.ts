import { resolveActor } from "$lib/server/api/auth";
import { handleApi, jsonOk, parseOptionalSnowflake } from "$lib/server/api/http";
import { searchEggs } from "$lib/server/services/eggs";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const viewerUserId = actor.kind === "user" ? actor.discordUserId : undefined;
        const { url } = event;
        const query = url.searchParams.get("q") ?? "";
        const guildId = parseOptionalSnowflake(url.searchParams.get("guild_id"), "guild_id");
        const isNsfw = url.searchParams.get("is_nsfw") === "true";
        const limitRaw = url.searchParams.get("limit");
        const limit = limitRaw ? Math.min(Math.max(Number(limitRaw) || 100, 1), 500) : 200;

        const eggs = await searchEggs({ query, guildId, isNsfw, limit, viewerUserId });
        return jsonOk({ eggs });
    });
}
