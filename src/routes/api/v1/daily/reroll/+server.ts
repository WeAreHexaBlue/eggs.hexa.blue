import { resolveActor } from "$lib/server/api/auth";
import {
    ApiError,
    handleApi,
    jsonOk,
    parseJsonBody,
    parseOptionalSnowflake,
    parseSnowflake
} from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { rerollDailyEgg } from "$lib/server/services/daily";
import { isUserSupporter } from "$lib/server/supporter";
import { isCrawlerUserAgent } from "$lib/web-app";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const body = await parseJsonBody<{
            user_id?: unknown;
            is_supporter?: unknown;
            expected_date?: unknown;
            guild_id?: unknown;
            is_nsfw?: unknown;
            source?: unknown;
        }>(event.request).catch(() => ({
            user_id: undefined,
            is_supporter: undefined,
            expected_date: undefined,
            guild_id: undefined,
            is_nsfw: undefined,
            source: undefined
        }));

        const expectedDate =
            typeof body.expected_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.expected_date)
                ? body.expected_date
                : null;

        if (actor.kind === "bot") {
            const userId = parseSnowflake(body.user_id, "user_id");
            const guildId = parseOptionalSnowflake(body.guild_id, "guild_id");
            const source = body.source === "dm" ? "dm" : "command";
            const isSupporter =
                typeof body.is_supporter === "boolean"
                    ? body.is_supporter
                    : await isUserSupporter(userId);
            return jsonOk(
                await rerollDailyEgg(userId, {
                    isSupporter,
                    isBot: true,
                    expectedDate,
                    guildId,
                    isNsfw: Boolean(body.is_nsfw),
                    source,
                    viewerIsGlobalMod: true
                })
            );
        }

        if (actor.kind !== "user") {
            throw new ApiError(401, "unauthorized", "Authentication required.");
        }

        const [isSupporter, viewerIsGlobalMod] = await Promise.all([
            isUserSupporter(actor.discordUserId, { allowSingleFallback: true }),
            isGlobalMod(actor.discordUserId)
        ]);
        const isNsfw =
            Boolean(body.is_nsfw) && !isCrawlerUserAgent(event.request.headers.get("user-agent"));

        return jsonOk(
            await rerollDailyEgg(actor.discordUserId, {
                isSupporter,
                isBot: false,
                expectedDate,
                guildId: null,
                isNsfw,
                source: "web",
                viewerIsGlobalMod
            })
        );
    });
}
