import { requireAuth, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseJsonBody, parseSnowflake } from "$lib/server/api/http";
import { findUser, getOrCreateUser, serializeUser, updateUser } from "$lib/server/services/users";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const targetId = parseSnowflake(event.params.id, "user_id");
        if (actor.kind === "user" && actor.discordUserId !== targetId) {
            throw new ApiError(403, "forbidden", "Cannot read private user settings.");
        }

        const ensure = event.url.searchParams.get("ensure") === "true";
        const row = ensure ? await getOrCreateUser(targetId) : await findUser(targetId);

        if (!row) {
            throw new ApiError(404, "not_found", "User not found.");
        }

        return jsonOk({ user: serializeUser(row) });
    });
}

export async function PATCH(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const targetId = parseSnowflake(event.params.id, "user_id");
        if (actor.kind === "user" && actor.discordUserId !== targetId) {
            throw new ApiError(403, "forbidden", "Cannot update another user.");
        }

        const body = await parseJsonBody<Record<string, unknown>>(event.request);
        const patch: Parameters<typeof updateUser>[1] = {};

        if (typeof body.lang === "string") patch.lang = body.lang;
        if (typeof body.public === "boolean") patch.public = body.public;
        if (typeof body.allow_explicit_dms === "boolean") {
            patch.allow_explicit_dms = body.allow_explicit_dms;
        }
        if (typeof body.notify_web === "boolean") patch.notify_web = body.notify_web;
        if (typeof body.notify_dm === "boolean") patch.notify_dm = body.notify_dm;
        if (typeof body.notify_collections === "boolean") {
            patch.notify_collections = body.notify_collections;
        }
        if (typeof body.notify_votes === "boolean") patch.notify_votes = body.notify_votes;
        if (typeof body.notify_eggboard_secret === "boolean") {
            patch.notify_eggboard_secret = body.notify_eggboard_secret;
        }
        if (typeof body.notify_battle_wins === "boolean") {
            patch.notify_battle_wins = body.notify_battle_wins;
        }

        if (actor.kind === "bot") {
            if (typeof body.banned === "boolean") patch.banned = body.banned;
            if (body.last_daily_at !== undefined) {
                patch.last_daily_at =
                    typeof body.last_daily_at === "string" ? body.last_daily_at : null;
            }
        }

        const updated = await updateUser(targetId, patch);
        return jsonOk({ user: serializeUser(updated) });
    });
}
