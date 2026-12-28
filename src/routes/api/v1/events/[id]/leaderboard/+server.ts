import { resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseSnowflake } from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { redactEggForViewer } from "$lib/server/services/eggs";
import { getEventLeaderboard } from "$lib/server/services/events";
import { isCrawlerUserAgent } from "$lib/web-app";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const isBot = actor.kind === "bot";
        const isMod = actor.kind === "user" ? await isGlobalMod(actor.discordUserId) : false;
        const viewerUserId = actor.kind === "user" ? actor.discordUserId : undefined;
        const viewerIdStr = viewerUserId ? viewerUserId.toString() : null;

        const id = parseSnowflake(event.params.id, "event_id");
        const params = event.url.searchParams;
        const limitRaw = params.get("limit");
        const parsedLimit = limitRaw !== null ? Number(limitRaw) : NaN;
        const limit = Number.isFinite(parsedLimit)
            ? Math.min(Math.max(Math.trunc(parsedLimit), 1), 25)
            : 10;
        const includeExplicit =
            isBot ||
            (params.get("is_nsfw") === "true" &&
                !isCrawlerUserAgent(event.request.headers.get("user-agent")));
        const includeEggs = params.get("include_eggs") === "false" ? false : !isBot;

        const lb = await getEventLeaderboard(id, {
            limit,
            includeExplicit,
            includeEggs,
            viewerUserId
        });
        if (!lb) {
            throw new ApiError(404, "not_found", `Event ${id.toString()} does not exist.`);
        }

        if (isBot) {
            return jsonOk(lb);
        }

        return jsonOk({
            ...lb,
            top_creators: lb.top_creators.map((entry) => {
                const reveal =
                    entry.public || isMod || (viewerIdStr && entry.user_id === viewerIdStr);
                return reveal ? entry : { ...entry, user_id: null };
            }),
            top_collectors: lb.top_collectors.map((entry) => {
                const reveal =
                    entry.public || isMod || (viewerIdStr && entry.user_id === viewerIdStr);
                return reveal ? entry : { ...entry, user_id: null };
            }),
            top_eggs: lb.top_eggs.map((item) =>
                redactEggForViewer(item, { isBot: false, viewerUserId, isGlobalMod: isMod })
            )
        });
    });
}
