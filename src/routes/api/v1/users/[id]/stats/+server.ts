import { resolveActor } from "$lib/server/api/auth";
import {
    ApiError,
    handleApi,
    jsonOk,
    parseOptionalSnowflake,
    parseSnowflake
} from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { getUserStats } from "$lib/server/services/users";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const targetId = parseSnowflake(event.params.id, "user_id");
        const isBot = actor.kind === "bot";
        const viewerId = isBot
            ? parseOptionalSnowflake(event.url.searchParams.get("viewer_id"), "viewer_id")
            : actor.kind === "user"
              ? actor.discordUserId
              : null;
        const isMod = isBot
            ? event.url.searchParams.get("can_override_privacy") === "true"
            : actor.kind === "user"
              ? await isGlobalMod(actor.discordUserId)
              : false;
        const isSelf = viewerId !== null && viewerId === targetId;
        const canViewPrivate = isBot || isMod || isSelf;
        const includeSecretHighlights = isMod || isSelf || (isBot && viewerId === null);

        const result = await getUserStats(targetId, { includeSecretHighlights });
        if (!result.exists || !result.user || !result.stats) {
            return jsonOk({ exists: false, user: null, stats: null });
        }

        if (!result.user.public && !canViewPrivate) {
            throw new ApiError(403, "private_profile", "This user's profile is private.");
        }

        const userOut = canViewPrivate
            ? result.user
            : {
                  id: result.user.id,
                  public: result.user.public
              };

        return jsonOk({
            exists: true,
            user: userOut,
            stats: result.stats
        });
    });
}
