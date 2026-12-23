import { error } from "@sveltejs/kit";

import {
    getWebChallengeByCode,
    listUserChallengePoolEggs,
    redactChallengeEggForViewer
} from "$lib/server/services/challenges";
import { redactEggForViewer, type SerializedEgg } from "$lib/server/services/eggs";
import { resolveWebUserProfiles, type WebUserProfile } from "$lib/server/web-profiles";
import { buildAllowedRatings } from "$lib/web-app";

export async function load({ params, parent }) {
    const { viewerDiscordId, viewerIsGlobalMod, showExplicit } = await parent();
    const viewerUserId = viewerDiscordId ? BigInt(viewerDiscordId) : null;

    const rawChallenge = await getWebChallengeByCode(params.code, viewerUserId);
    if (!rawChallenge) {
        error(404, "Challenge invite not found");
    }

    const isChallenger = viewerDiscordId === rawChallenge.challenger_id;
    const blockedByExplicit = !showExplicit && rawChallenge.egg_a?.rating === "EXPLICIT";

    let poolEggs: SerializedEgg[] = [];
    if (viewerUserId && !isChallenger && rawChallenge.status === "OPEN") {
        const rawPool = await listUserChallengePoolEggs(viewerUserId, {
            allowedRatings: buildAllowedRatings(showExplicit)
        });
        poolEggs = rawPool
            .filter((item) => item.id !== rawChallenge.egg_a_id)
            .map((item) =>
                redactEggForViewer(item, { viewerUserId, isGlobalMod: viewerIsGlobalMod })
            );
    }

    const resolvedProfiles = await resolveWebUserProfiles(
        [
            rawChallenge.challenger_id,
            rawChallenge.opponent_id,
            rawChallenge.egg_a?.creator_id ?? null
        ],
        { viewerUserId, isGlobalMod: viewerIsGlobalMod }
    );

    const challenge = redactChallengeEggForViewer(rawChallenge, {
        viewerUserId,
        isGlobalMod: viewerIsGlobalMod
    });
    if (blockedByExplicit) {
        challenge.egg_a = null;
    }

    const profiles: Record<string, WebUserProfile> = {};
    if (resolvedProfiles[rawChallenge.challenger_id]) {
        profiles["challenger"] = resolvedProfiles[rawChallenge.challenger_id];
    }
    if (
        challenge.egg_a &&
        rawChallenge.egg_a?.creator_id &&
        resolvedProfiles[rawChallenge.egg_a.creator_id]
    ) {
        profiles["creator_a"] = resolvedProfiles[rawChallenge.egg_a.creator_id];
    }
    if (!viewerIsGlobalMod) {
        if (!isChallenger && !resolvedProfiles[rawChallenge.challenger_id]?.isPublic) {
            challenge.challenger_id = "";
        }
        if (
            rawChallenge.opponent_id &&
            viewerDiscordId !== rawChallenge.opponent_id &&
            !resolvedProfiles[rawChallenge.opponent_id]?.isPublic
        ) {
            challenge.opponent_id = null;
        }
    }

    return {
        challenge,
        isChallenger,
        blockedByExplicit,
        profiles,
        poolEggs
    };
}
