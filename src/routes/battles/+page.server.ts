import type { BattleStatus } from "$lib/server/db/bot-schema";
import { listBattles, redactBattleForViewer } from "$lib/server/services/battles";
import {
    listUserChallengePoolEggs,
    listUserWebChallenges,
    redactChallengeEggForViewer,
    type SerializedChallenge
} from "$lib/server/services/challenges";
import { redactEggForViewer, type SerializedEgg } from "$lib/server/services/eggs";
import { getOrCreateDailyShowdown } from "$lib/server/services/showdown";
import { getUserCollectedIds } from "$lib/server/services/users";
import { normalizeTag } from "$lib/server/tags";
import {
    resolveWebGuildSummaries,
    resolveWebUserProfiles,
    type WebUserProfile
} from "$lib/server/web-profiles";
import { buildAllowedRatings } from "$lib/web-app";

export async function load({ url, parent, depends }) {
    depends("app:battles");
    const { viewerDiscordId, viewerIsGlobalMod, showExplicit } = await parent();
    const viewerUserId = viewerDiscordId ? BigInt(viewerDiscordId) : null;

    const tabParam = url.searchParams.get("tab") ?? "open";
    const tab: "open" | "finished" | "all" | "challenges" =
        tabParam === "finished" || tabParam === "all" || tabParam === "challenges"
            ? tabParam
            : "open";

    const prefillEggA = url.searchParams.get("egg_a")?.trim() ?? "";
    const prefillTag = normalizeTag(url.searchParams.get("tag")) ?? "";

    let rawBattles = [] as Awaited<ReturnType<typeof listBattles>>;
    let challenges: { outgoing: SerializedChallenge[]; incoming: SerializedChallenge[] } = {
        outgoing: [],
        incoming: []
    };
    let poolEggs: SerializedEgg[] = [];

    const showdownPromise = getOrCreateDailyShowdown({ viewerUserId }).catch(() => null);

    if (tab !== "challenges") {
        const status: BattleStatus | undefined =
            tab === "open" ? "OPEN" : tab === "finished" ? "FINISHED" : undefined;
        rawBattles = await listBattles({
            status,
            viewerUserId,
            excludeExplicit: !showExplicit,
            limit: 40
        });
    } else if (viewerUserId) {
        const rawChallenges = await listUserWebChallenges(viewerUserId);
        const maskChallenge = (c: SerializedChallenge): SerializedChallenge => {
            const redacted = redactChallengeEggForViewer(c, {
                viewerUserId,
                isGlobalMod: viewerIsGlobalMod
            });
            if (!showExplicit && redacted.egg_a?.rating === "EXPLICIT") {
                return { ...redacted, egg_a: null, egg_a_redacted: "explicit" };
            }
            return redacted;
        };
        challenges = {
            outgoing: rawChallenges.outgoing.map(maskChallenge),
            incoming: rawChallenges.incoming.map(maskChallenge)
        };
    }

    if (viewerUserId) {
        const rawPool = await listUserChallengePoolEggs(viewerUserId, {
            allowedRatings: buildAllowedRatings(showExplicit)
        });
        poolEggs = rawPool.map((item) =>
            redactEggForViewer(item, { viewerUserId, isGlobalMod: viewerIsGlobalMod })
        );
    }

    const userIds: Array<string | null> = [];
    const guildIds: Array<string | null> = [];
    for (const b of rawBattles) {
        userIds.push(b.user_a_id, b.user_b_id, b.winner_user_id);
        guildIds.push(b.guild_id);
    }
    for (const c of [...challenges.outgoing, ...challenges.incoming]) {
        userIds.push(c.challenger_id, c.opponent_id);
    }

    const [resolvedProfiles, guilds, collectedEggIds, rawShowdown] = await Promise.all([
        resolveWebUserProfiles(userIds, { viewerUserId, isGlobalMod: viewerIsGlobalMod }),
        resolveWebGuildSummaries(guildIds),
        viewerUserId && !viewerIsGlobalMod
            ? getUserCollectedIds(viewerUserId).then((ids) => new Set(ids))
            : Promise.resolve(undefined),
        showdownPromise
    ]);

    const showdown = rawShowdown
        ? redactBattleForViewer(rawShowdown, {
              viewerUserId,
              isGlobalMod: viewerIsGlobalMod,
              collectedEggIds,
              showExplicit
          })
        : null;

    // Store battle/challenge display profiles under synthetic keys so private user IDs never leak.
    const profiles: Record<string, WebUserProfile> = {};
    const battles = rawBattles
        .filter((b) => !(tab === "open" && showdown && b.id === showdown.id))
        .map((b) => {
            if (b.user_a_id && resolvedProfiles[b.user_a_id]) {
                profiles[`battle:${b.id}:a`] = resolvedProfiles[b.user_a_id];
            }
            if (b.user_b_id && resolvedProfiles[b.user_b_id]) {
                profiles[`battle:${b.id}:b`] = resolvedProfiles[b.user_b_id];
            }
            return redactBattleForViewer(b, {
                viewerUserId,
                isGlobalMod: viewerIsGlobalMod,
                collectedEggIds,
                showExplicit
            });
        });

    for (const c of [...challenges.outgoing, ...challenges.incoming]) {
        if (resolvedProfiles[c.challenger_id]) {
            profiles[`challenge:${c.code}`] = resolvedProfiles[c.challenger_id];
        }
    }

    if (!viewerIsGlobalMod && tab === "challenges") {
        const maskUsers = (c: SerializedChallenge): SerializedChallenge => ({
            ...c,
            challenger_id:
                c.challenger_id !== viewerDiscordId && !resolvedProfiles[c.challenger_id]?.isPublic
                    ? ""
                    : c.challenger_id,
            opponent_id:
                c.opponent_id &&
                c.opponent_id !== viewerDiscordId &&
                !resolvedProfiles[c.opponent_id]?.isPublic
                    ? null
                    : c.opponent_id
        });
        challenges = {
            outgoing: challenges.outgoing.map(maskUsers),
            incoming: challenges.incoming.map(maskUsers)
        };
    }

    return {
        tab,
        prefillEggA: /^\d+$/.test(prefillEggA) ? prefillEggA : "",
        prefillTag,
        showdown,
        battles,
        challenges,
        poolEggs,
        profiles,
        guilds
    };
}
