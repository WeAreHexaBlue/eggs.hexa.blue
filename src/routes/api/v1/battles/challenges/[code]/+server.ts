import { requireAuth, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk } from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import {
    cancelWebChallenge,
    getWebChallengeByCode,
    redactChallengeEggForViewer
} from "$lib/server/services/challenges";
import { findUser } from "$lib/server/services/users";
import { isCrawlerUserAgent } from "$lib/web-app";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const isMod = actor.kind === "user" ? await isGlobalMod(actor.discordUserId) : false;
        const viewerUserId = actor.kind === "user" ? actor.discordUserId : undefined;
        const viewerStr = viewerUserId?.toString() ?? null;
        const challenge = await getWebChallengeByCode(event.params.code, viewerUserId);
        if (!challenge) {
            throw new ApiError(404, "not_found", "Challenge invite not found.");
        }

        const redacted = redactChallengeEggForViewer(challenge, {
            viewerUserId,
            isGlobalMod: isMod
        });
        if (
            redacted.egg_a?.rating === "EXPLICIT" &&
            isCrawlerUserAgent(event.request.headers.get("user-agent"))
        ) {
            redacted.egg_a = null;
        }
        if (!isMod) {
            const [chUser, oppUser] = await Promise.all([
                redacted.challenger_id !== viewerStr
                    ? findUser(BigInt(redacted.challenger_id))
                    : null,
                redacted.opponent_id && redacted.opponent_id !== viewerStr
                    ? findUser(BigInt(redacted.opponent_id))
                    : null
            ]);
            if (chUser && !chUser.public) redacted.challenger_id = "";
            if (oppUser && !oppUser.public) redacted.opponent_id = null;
        }
        return jsonOk({ challenge: redacted });
    });
}

export async function DELETE(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);
        if (actor.kind !== "user") {
            throw new ApiError(403, "forbidden", "Web user session required for challenges.");
        }
        const challenge = await cancelWebChallenge(event.params.code, actor.discordUserId);
        return jsonOk({ challenge });
    });
}
