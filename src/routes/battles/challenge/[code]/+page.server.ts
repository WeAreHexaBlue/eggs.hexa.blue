import { error } from "@sveltejs/kit";

import { getWebChallengeByCode, listUserChallengePoolEggs } from "$lib/server/services/challenges";
import { type SerializedEgg } from "$lib/server/services/eggs";
import { resolveWebUserProfiles } from "$lib/server/web-profiles";
import { buildAllowedRatings } from "$lib/web-app";

export async function load({ params, parent }) {
    const { viewerDiscordId, showExplicit } = await parent();
    const viewerUserId = viewerDiscordId ? BigInt(viewerDiscordId) : null;

    const challenge = await getWebChallengeByCode(params.code, viewerUserId);
    if (!challenge) {
        error(404, "Challenge invite not found");
    }

    const isChallenger = viewerDiscordId === challenge.challenger_id;
    let poolEggs: SerializedEgg[] = [];
    if (viewerUserId && !isChallenger && challenge.status === "OPEN") {
        const rawPool = await listUserChallengePoolEggs(viewerUserId, {
            allowedRatings: buildAllowedRatings(showExplicit)
        });
        poolEggs = rawPool.filter((item) => item.id !== challenge.egg_a_id);
    }

    const profiles = await resolveWebUserProfiles(
        [challenge.challenger_id, challenge.opponent_id, challenge.egg_a?.creator_id ?? null],
        { viewerUserId }
    );

    return {
        challenge,
        profiles,
        poolEggs
    };
}
