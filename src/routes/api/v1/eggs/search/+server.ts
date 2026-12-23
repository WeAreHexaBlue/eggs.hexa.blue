import { resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseOptionalSnowflake } from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { redactEggForViewer, searchEggs } from "$lib/server/services/eggs";
import { createCooldownTracker } from "$lib/server/web-ratelimit";
import { isCrawlerUserAgent } from "$lib/web-app";

const searchLimiter = createCooldownTracker(1_000);

function safeClientIp(event: { getClientAddress: () => string }): string {
    try {
        return event.getClientAddress() || "unknown";
    } catch {
        return "unknown";
    }
}

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const isBot = actor.kind === "bot";
        const isMod = actor.kind === "user" ? await isGlobalMod(actor.discordUserId) : false;
        const viewerUserId = actor.kind === "user" ? actor.discordUserId : undefined;
        const { url } = event;
        if (!isBot) {
            const rlKey =
                actor.kind === "user" ? actor.discordUserId.toString() : safeClientIp(event);
            const rl = searchLimiter.checkAndConsume(rlKey);
            if (!rl.allowed) {
                throw new ApiError(429, "cooldown", "Please wait before searching again.", {
                    retry_after_ms: rl.retryAfterMs
                });
            }
        }
        const query = url.searchParams.get("q") ?? "";
        const tag = url.searchParams.get("tag")?.trim() || null;
        const rawGuildId = url.searchParams.get("guild_id");
        if (rawGuildId && !isBot) {
            throw new ApiError(
                403,
                "forbidden",
                "guild_id is restricted to internal bot requests."
            );
        }
        const guildId = isBot ? parseOptionalSnowflake(rawGuildId, "guild_id") : null;
        const isNsfw =
            url.searchParams.get("is_nsfw") === "true" &&
            !(!isBot && isCrawlerUserAgent(event.request.headers.get("user-agent")));
        const limitRaw = url.searchParams.get("limit");
        const parsedLimit = limitRaw !== null ? Number(limitRaw) : NaN;
        const limit = Number.isFinite(parsedLimit)
            ? Math.min(Math.max(Math.trunc(parsedLimit), 1), 500)
            : 200;

        const eggs = await searchEggs({ query, tag, guildId, isNsfw, limit, viewerUserId });
        return jsonOk({
            eggs: eggs.map((item) =>
                redactEggForViewer(item, { isBot, viewerUserId, isGlobalMod: isMod })
            )
        });
    });
}
