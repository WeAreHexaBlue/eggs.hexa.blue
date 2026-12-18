import { requireAuth, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseSnowflake } from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { serializeUser, toggleUserBan } from "$lib/server/services/users";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        if (actor.kind === "user" && !(await isGlobalMod(actor.discordUserId))) {
            throw new ApiError(403, "forbidden", "Global Egg Moderator permissions required.");
        }

        const targetId = parseSnowflake(event.params.id, "user_id");
        const updated = await toggleUserBan(targetId);

        if (!updated) {
            throw new ApiError(404, "not_found", "User not found.");
        }

        return jsonOk({ user: serializeUser(updated) });
    });
}
