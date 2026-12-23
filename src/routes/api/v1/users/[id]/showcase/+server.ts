import { resolveActor } from "$lib/server/api/auth";
import {
    ApiError,
    handleApi,
    jsonOk,
    parseOptionalSnowflake,
    parseSnowflake
} from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { listUserShowcaseEggs } from "$lib/server/services/carton";
import { findUser } from "$lib/server/services/users";
import { isUserSupporter } from "$lib/server/supporter";
import { EXPLICIT_COOKIE_NAME, resolveExplicitPreference } from "$lib/web-app";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const ownerId = parseSnowflake(event.params.id, "user_id");
        const owner = await findUser(ownerId);
        if (!owner) {
            throw new ApiError(404, "not_found", "User not found.");
        }

        const isBot = actor.kind === "bot";
        const viewerUserId = isBot
            ? parseOptionalSnowflake(event.url.searchParams.get("viewer_id"), "viewer_id")
            : actor.kind === "user"
              ? actor.discordUserId
              : null;
        const viewerIsGlobalMod = isBot
            ? event.url.searchParams.get("can_override_privacy") === "true"
            : actor.kind === "user"
              ? await isGlobalMod(actor.discordUserId)
              : false;
        const isSelf = viewerUserId !== null && viewerUserId === ownerId;

        if (!owner.public && !isSelf && !viewerIsGlobalMod) {
            throw new ApiError(403, "forbidden", "This user's profile is private.");
        }

        const rawSupporter = event.url.searchParams.get("owner_is_supporter");
        const ownerIsSupporter =
            isBot && (rawSupporter === "true" || rawSupporter === "1")
                ? true
                : isBot && (rawSupporter === "false" || rawSupporter === "0")
                  ? false
                  : await isUserSupporter(ownerId);

        const showExplicit = isBot
            ? event.url.searchParams.get("is_nsfw") === "true"
            : resolveExplicitPreference(
                  event.cookies.get(EXPLICIT_COOKIE_NAME),
                  event.request.headers.get("user-agent")
              );

        const guildId = isBot
            ? parseOptionalSnowflake(event.url.searchParams.get("guild_id"), "guild_id")
            : null;

        return jsonOk(
            await listUserShowcaseEggs(ownerId, {
                ownerIsSupporter,
                viewerUserId,
                viewerIsGlobalMod,
                showExplicit,
                isBot,
                guildId
            })
        );
    });
}
