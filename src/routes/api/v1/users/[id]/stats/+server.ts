import { resolveActor } from "$lib/server/api/auth";
import { handleApi, jsonOk, parseSnowflake } from "$lib/server/api/http";
import { getUserStats } from "$lib/server/services/users";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const targetId = parseSnowflake(event.params.id, "user_id");

        const result = await getUserStats(targetId);
        if (!result.exists || !result.user || !result.stats) {
            return jsonOk({ exists: false, user: null, stats: null });
        }

        const includePrivate =
            actor.kind === "bot" || (actor.kind === "user" && actor.discordUserId === targetId);

        const userOut = includePrivate
            ? result.user
            : {
                  id: result.user.id,
                  public: result.user.public,
                  banned: result.user.banned
              };

        return jsonOk({
            exists: true,
            user: userOut,
            stats: result.stats
        });
    });
}
