import { requireAuth, resolveActor } from "$lib/server/api/auth";
import {
    ApiError,
    handleApi,
    jsonOk,
    parseJsonBody,
    parseOptionalSnowflake,
    parsePositiveInt,
    parseSnowflake
} from "$lib/server/api/http";
import { fightPoolIds, pickUserFighterEgg } from "$lib/server/services/battles";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const targetId = parseSnowflake(event.params.id, "user_id");
        if (actor.kind === "user" && actor.discordUserId !== targetId) {
            throw new ApiError(403, "forbidden", "Cannot view another user's private fight pool.");
        }

        const egg_ids = await fightPoolIds(targetId);
        return jsonOk({ egg_ids });
    });
}

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const targetId = parseSnowflake(event.params.id, "user_id");
        if (actor.kind === "user" && actor.discordUserId !== targetId) {
            throw new ApiError(403, "forbidden", "Cannot pick a fighter Egg for another user.");
        }

        const body = await parseJsonBody<Record<string, unknown>>(event.request);
        const eggId =
            body.egg_id !== undefined && body.egg_id !== null
                ? parsePositiveInt(body.egg_id, "egg_id")
                : null;
        const guildId = parseOptionalSnowflake(body.guild_id, "guild_id");
        const isNsfw = Boolean(body.is_nsfw);
        const excludeIds = Array.isArray(body.exclude_ids)
            ? (actor.kind === "bot" ? body.exclude_ids : body.exclude_ids.slice(0, 50)).map(
                  (v, i) => parsePositiveInt(v, `exclude_ids[${i}]`)
              )
            : undefined;
        let targetVoteScore: number | null = null;
        if (body.target_vote_score !== undefined && body.target_vote_score !== null) {
            if (
                typeof body.target_vote_score !== "number" ||
                !Number.isInteger(body.target_vote_score)
            ) {
                throw new ApiError(
                    400,
                    "invalid_target_vote_score",
                    "target_vote_score must be an integer."
                );
            }
            targetVoteScore = body.target_vote_score;
        }

        const egg = await pickUserFighterEgg({
            userId: targetId,
            eggId,
            guildId,
            isNsfw,
            excludeIds,
            targetVoteScore
        });

        return jsonOk({ egg });
    });
}
