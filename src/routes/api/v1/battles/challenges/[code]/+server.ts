import { requireAuth, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk } from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import {
    cancelWebChallenge,
    getWebChallengeByCode,
    redactChallengeForWebViewer
} from "$lib/server/services/challenges";
import { EXPLICIT_COOKIE_NAME, isCrawlerUserAgent, resolveExplicitPreference } from "$lib/web-app";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        const isMod = actor.kind === "user" ? await isGlobalMod(actor.discordUserId) : false;
        const viewerUserId = actor.kind === "user" ? actor.discordUserId : undefined;
        const challenge = await getWebChallengeByCode(event.params.code, viewerUserId);
        if (!challenge) {
            throw new ApiError(404, "not_found", "Challenge invite not found.");
        }

        const redacted = await redactChallengeForWebViewer(challenge, {
            viewerUserId,
            isGlobalMod: isMod,
            showExplicit: !isCrawlerUserAgent(event.request.headers.get("user-agent"))
        });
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
        const [isMod, challenge] = await Promise.all([
            isGlobalMod(actor.discordUserId),
            cancelWebChallenge(event.params.code, actor.discordUserId)
        ]);
        const showExplicit = resolveExplicitPreference(
            event.cookies.get(EXPLICIT_COOKIE_NAME),
            event.request.headers.get("user-agent")
        );
        return jsonOk({
            challenge: await redactChallengeForWebViewer(challenge, {
                viewerUserId: actor.discordUserId,
                isGlobalMod: isMod,
                showExplicit
            })
        });
    });
}
