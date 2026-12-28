import { error } from "@sveltejs/kit";

import { MAX_PG_BIGINT } from "$lib/server/api/http";
import { getBattleById, redactBattleForViewer } from "$lib/server/services/battles";
import { listUserChallengePoolEggs } from "$lib/server/services/challenges";
import { redactEggForViewer, type SerializedEgg } from "$lib/server/services/eggs";
import { getUserCollectedIds } from "$lib/server/services/users";
import {
    resolveWebGuildSummaries,
    resolveWebUserProfiles,
    type WebGuildSummary,
    type WebUserProfile
} from "$lib/server/web-profiles";
import { buildAllowedRatings } from "$lib/web-app";

export async function load({ params, parent }) {
    if (!/^\d{1,19}$/.test(params.id)) {
        error(404, "Battle not found");
    }

    const battleId = BigInt(params.id);
    if (battleId <= 0n || battleId > MAX_PG_BIGINT) {
        error(404, "Battle not found");
    }

    const { viewerDiscordId, viewerIsGlobalMod, showExplicit } = await parent();
    const viewerUserId = viewerDiscordId ? BigInt(viewerDiscordId) : null;

    const rawBattle = await getBattleById(battleId, viewerUserId);
    if (!rawBattle) {
        error(404, "Battle not found");
    }

    const blockedByExplicit =
        !showExplicit &&
        (rawBattle.egg_a?.rating === "EXPLICIT" || rawBattle.egg_b?.rating === "EXPLICIT");

    if (blockedByExplicit) {
        const redactedBattle = redactBattleForViewer(rawBattle, {
            viewerUserId,
            isGlobalMod: viewerIsGlobalMod,
            showExplicit: false
        });
        return {
            battle: {
                ...redactedBattle,
                user_a_id: null,
                user_b_id: null,
                winner_user_id: null,
                egg_a: null,
                egg_b: null
            },
            blockedByExplicit: true,
            isWinner: false,
            isChallenge: Boolean(rawBattle.user_a_id && rawBattle.user_b_id),
            isParticipant: false,
            rematchPoolEggs: [] as SerializedEgg[],
            profiles: {} as Record<string, WebUserProfile>,
            originGuild: null
        };
    }

    const [resolvedProfiles, guilds, collectedEggIds] = await Promise.all([
        resolveWebUserProfiles(
            [
                rawBattle.user_a_id,
                rawBattle.user_b_id,
                rawBattle.winner_user_id,
                rawBattle.egg_a?.creator_id ?? null,
                rawBattle.egg_b?.creator_id ?? null
            ],
            { viewerUserId, isGlobalMod: viewerIsGlobalMod }
        ),
        rawBattle.guild_id
            ? resolveWebGuildSummaries([rawBattle.guild_id])
            : Promise.resolve<Record<string, WebGuildSummary>>({}),
        viewerUserId && !viewerIsGlobalMod
            ? getUserCollectedIds(viewerUserId).then((ids) => new Set(ids))
            : Promise.resolve(undefined)
    ]);

    const battle = redactBattleForViewer(rawBattle, {
        viewerUserId,
        isGlobalMod: viewerIsGlobalMod,
        collectedEggIds,
        showExplicit
    });

    const isWinner =
        Boolean(viewerDiscordId) &&
        rawBattle.winner_user_id !== null &&
        viewerDiscordId === rawBattle.winner_user_id;
    const isChallenge = Boolean(rawBattle.user_a_id && rawBattle.user_b_id);
    const isParticipant = Boolean(
        viewerDiscordId &&
        (viewerDiscordId === rawBattle.user_a_id || viewerDiscordId === rawBattle.user_b_id)
    );
    const rematchPoolEggs: SerializedEgg[] =
        battle.status === "FINISHED" && isChallenge && isParticipant && viewerUserId
            ? (
                  await listUserChallengePoolEggs(viewerUserId, {
                      allowedRatings: buildAllowedRatings(showExplicit)
                  })
              ).map((item) =>
                  redactEggForViewer(item, { viewerUserId, isGlobalMod: viewerIsGlobalMod })
              )
            : [];

    // Key profiles synthetically so private Discord user IDs are never exposed.
    const profiles: Record<string, WebUserProfile> = {};
    if (rawBattle.user_a_id && resolvedProfiles[rawBattle.user_a_id]) {
        profiles["user_a"] = resolvedProfiles[rawBattle.user_a_id];
    }
    if (rawBattle.user_b_id && resolvedProfiles[rawBattle.user_b_id]) {
        profiles["user_b"] = resolvedProfiles[rawBattle.user_b_id];
    }
    if (rawBattle.winner_user_id && resolvedProfiles[rawBattle.winner_user_id]) {
        profiles["winner"] = resolvedProfiles[rawBattle.winner_user_id];
    }
    if (
        battle.egg_a &&
        rawBattle.egg_a?.creator_id &&
        resolvedProfiles[rawBattle.egg_a.creator_id]
    ) {
        profiles["creator_a"] = resolvedProfiles[rawBattle.egg_a.creator_id];
    }
    if (
        battle.egg_b &&
        rawBattle.egg_b?.creator_id &&
        resolvedProfiles[rawBattle.egg_b.creator_id]
    ) {
        profiles["creator_b"] = resolvedProfiles[rawBattle.egg_b.creator_id];
    }

    return {
        battle,
        blockedByExplicit,
        isWinner,
        isChallenge,
        isParticipant,
        rematchPoolEggs,
        profiles,
        originGuild: rawBattle.guild_id ? (guilds[rawBattle.guild_id] ?? null) : null
    };
}
