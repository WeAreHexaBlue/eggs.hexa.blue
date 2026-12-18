import type { BattleStatus } from "$lib/server/db/bot-schema";
import { listBattles } from "$lib/server/services/battles";
import {
    listUserChallengePoolEggs,
    listUserWebChallenges,
    type SerializedChallenge
} from "$lib/server/services/challenges";
import { type SerializedEgg } from "$lib/server/services/eggs";
import { resolveWebGuildSummaries, resolveWebUserProfiles } from "$lib/server/web-profiles";
import { buildAllowedRatings } from "$lib/web-app";

export async function load({ url, parent }) {
    const { viewerDiscordId, showExplicit } = await parent();
    const viewerUserId = viewerDiscordId ? BigInt(viewerDiscordId) : null;

    const tabParam = url.searchParams.get("tab") ?? "open";
    const tab: "open" | "finished" | "all" | "challenges" =
        tabParam === "finished" || tabParam === "all" || tabParam === "challenges"
            ? tabParam
            : "open";

    const prefillEggA = url.searchParams.get("egg_a")?.trim() ?? "";

    let battles = [] as Awaited<ReturnType<typeof listBattles>>;
    let challenges: { outgoing: SerializedChallenge[]; incoming: SerializedChallenge[] } = {
        outgoing: [],
        incoming: []
    };
    let poolEggs: SerializedEgg[] = [];

    if (tab !== "challenges") {
        const status: BattleStatus | undefined =
            tab === "open" ? "OPEN" : tab === "finished" ? "FINISHED" : undefined;
        const raw = await listBattles({ status, viewerUserId, limit: 40 });
        battles = showExplicit
            ? raw
            : raw.filter((b) => b.egg_a?.rating !== "EXPLICIT" && b.egg_b?.rating !== "EXPLICIT");
    } else if (viewerUserId) {
        challenges = await listUserWebChallenges(viewerUserId);
    }

    if (viewerUserId) {
        poolEggs = await listUserChallengePoolEggs(viewerUserId, {
            allowedRatings: buildAllowedRatings(showExplicit)
        });
    }

    const userIds: Array<string | null> = [];
    const guildIds: Array<string | null> = [];
    for (const b of battles) {
        userIds.push(b.user_a_id, b.user_b_id, b.winner_user_id);
        guildIds.push(b.guild_id);
    }
    for (const c of [...challenges.outgoing, ...challenges.incoming]) {
        userIds.push(c.challenger_id, c.opponent_id);
    }

    const [profiles, guilds] = await Promise.all([
        resolveWebUserProfiles(userIds, { viewerUserId }),
        resolveWebGuildSummaries(guildIds)
    ]);

    return {
        tab,
        prefillEggA: /^\d+$/.test(prefillEggA) ? prefillEggA : "",
        battles,
        challenges,
        poolEggs,
        profiles,
        guilds
    };
}
