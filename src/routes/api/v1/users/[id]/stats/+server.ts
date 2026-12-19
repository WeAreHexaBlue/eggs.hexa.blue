import { resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseSnowflake } from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { getUserStats } from "$lib/server/services/users";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const targetId = parseSnowflake(event.params.id, "user_id");
        const isBot = actor.kind === "bot";
        const isMod = actor.kind === "user" ? await isGlobalMod(actor.discordUserId) : false;
        const isSelf = actor.kind === "user" && actor.discordUserId === targetId;
        const canViewPrivate = isBot || isMod || isSelf;

        const result = await getUserStats(targetId);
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
