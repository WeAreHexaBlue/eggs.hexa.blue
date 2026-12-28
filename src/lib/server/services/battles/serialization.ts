import { and, eq, inArray, sql } from "drizzle-orm";

import { db } from "$lib/server/db";
import {
    battle,
    battleVote,
    duser,
    egg,
    userCollectedEggs,
    type BattleStatus
} from "$lib/server/db/bot-schema";
import { evaluateBattleStealEligibility, resolveBattleStealTarget } from "$lib/server/battle-steal";
import { hydrateEggs, redactEggForViewer, type SerializedEgg } from "$lib/server/services/eggs";

export type BattleRow = typeof battle.$inferSelect;

export interface SerializedBattle {
    id: string;
    guild_id: string | null;
    channel_id: string | null;
    message_id: string | null;
    egg_a_id: number | null;
    egg_b_id: number | null;
    user_a_id: string | null;
    user_b_id: string | null;
    user_a_public?: boolean;
    user_b_public?: boolean;
    ends_at: string;
    status: BattleStatus;
    winner_id: number | null;
    winner_user_id: string | null;
    loser_user_id: string | null;
    stolen_egg_id: number | null;
    stolen_at: string | null;
    stealable_egg_id: number | null;
    winner_already_collected: boolean;
    votes_a: number;
    votes_b: number;
    egg_a: SerializedEgg | null;
    egg_b: SerializedEgg | null;
    egg_a_redacted?: "secret" | "pending_scan" | "explicit" | null;
    egg_b_redacted?: "secret" | "pending_scan" | "explicit" | null;
    showdown_date?: string | null;
    guild_lang?: string;
    my_vote?: number | null;
}

export function isBattleStillOpen(
    status: BattleStatus,
    endsAt: string,
    nowMs = Date.now()
): boolean {
    return status === "OPEN" && new Date(endsAt).getTime() > nowMs;
}

export function redactBattleForViewer(
    b: SerializedBattle,
    opts: {
        isBot?: boolean;
        viewerUserId?: bigint | null;
        isGlobalMod?: boolean;
        collectedEggIds?: Set<number>;
        showExplicit?: boolean;
    } = {}
): SerializedBattle {
    if (opts.isBot) return b;

    const viewerId =
        opts.viewerUserId !== undefined && opts.viewerUserId !== null
            ? opts.viewerUserId.toString()
            : null;
    const isMod = Boolean(opts.isGlobalMod);
    const isParticipant =
        viewerId !== null && (viewerId === b.user_a_id || viewerId === b.user_b_id);
    const battleOpen = isBattleStillOpen(b.status, b.ends_at);

    const redactSide = (
        sideEgg: SerializedEgg | null
    ): { egg: SerializedEgg | null; reason: "secret" | "pending_scan" | "explicit" | null } => {
        if (!sideEgg) return { egg: null, reason: null };

        if (sideEgg.pending_scan && !isMod) {
            return { egg: null, reason: "pending_scan" };
        }

        if (opts.showExplicit === false && sideEgg.rating === "EXPLICIT") {
            return { egg: null, reason: "explicit" };
        }

        // Stop exposing secret eggs once ends_at passes, even if Discord finalization hasn't run yet.
        if (sideEgg.secret && !battleOpen && !isMod && !isParticipant) {
            const isCreator = viewerId !== null && sideEgg.creator_id === viewerId;
            const isCollector = opts.collectedEggIds?.has(sideEgg.id) ?? false;
            if (!isCreator && !isCollector) {
                return { egg: null, reason: "secret" };
            }
        }

        return {
            egg: redactEggForViewer(sideEgg, {
                isBot: false,
                viewerUserId: opts.viewerUserId,
                isGlobalMod: isMod
            }),
            reason: null
        };
    };

    const a = redactSide(b.egg_a);
    const bSide = redactSide(b.egg_b);

    const hideUserA =
        !isMod && b.user_a_public === false && b.user_a_id !== null && b.user_a_id !== viewerId;
    const hideUserB =
        !isMod && b.user_b_public === false && b.user_b_id !== null && b.user_b_id !== viewerId;
    const hideWinner =
        b.winner_user_id !== null &&
        ((b.winner_user_id === b.user_a_id && hideUserA) ||
            (b.winner_user_id === b.user_b_id && hideUserB));
    const hideLoser =
        b.loser_user_id !== null &&
        ((b.loser_user_id === b.user_a_id && hideUserA) ||
            (b.loser_user_id === b.user_b_id && hideUserB));

    const hiddenIds = new Set<number>();
    if (a.reason === "secret" || a.reason === "pending_scan") {
        if (b.egg_a_id !== null) hiddenIds.add(b.egg_a_id);
    }
    if (bSide.reason === "secret" || bSide.reason === "pending_scan") {
        if (b.egg_b_id !== null) hiddenIds.add(b.egg_b_id);
    }

    return {
        ...b,
        egg_a: a.egg,
        egg_b: bSide.egg,
        egg_a_id: a.reason === "secret" || a.reason === "pending_scan" ? null : b.egg_a_id,
        egg_b_id: bSide.reason === "secret" || bSide.reason === "pending_scan" ? null : b.egg_b_id,
        winner_id: b.winner_id !== null && hiddenIds.has(b.winner_id) ? null : b.winner_id,
        stolen_egg_id:
            b.stolen_egg_id !== null && hiddenIds.has(b.stolen_egg_id) ? null : b.stolen_egg_id,
        stealable_egg_id:
            b.stealable_egg_id !== null && hiddenIds.has(b.stealable_egg_id)
                ? null
                : b.stealable_egg_id,
        egg_a_redacted: a.reason,
        egg_b_redacted: bSide.reason,
        user_a_id: hideUserA ? null : b.user_a_id,
        user_b_id: hideUserB ? null : b.user_b_id,
        winner_user_id: hideWinner ? null : b.winner_user_id,
        loser_user_id: hideLoser ? null : b.loser_user_id
    };
}

export async function serializeBattles(
    rows: BattleRow[],
    viewerUserId?: bigint | null
): Promise<SerializedBattle[]> {
    if (rows.length === 0) return [];

    const battleIds = rows.map((r) => r.id);
    const eggIds = [
        ...new Set(
            rows.flatMap((r) => [r.eggAId, r.eggBId]).filter((id): id is number => id !== null)
        )
    ];

    const fighterUserIds = [
        ...new Set(
            rows.flatMap((r) => [r.userAId, r.userBId]).filter((id): id is bigint => id !== null)
        )
    ];

    const [eggRows, voteCounts, myVotes, userPublicRows] = await Promise.all([
        eggIds.length > 0 ? db.select().from(egg).where(inArray(egg.id, eggIds)) : [],
        db
            .select({
                battleId: battleVote.battleId,
                votesA: sql<number>`count(*) filter (where ${battleVote.choice} = 0)::int`,
                votesB: sql<number>`count(*) filter (where ${battleVote.choice} = 1)::int`
            })
            .from(battleVote)
            .where(inArray(battleVote.battleId, battleIds))
            .groupBy(battleVote.battleId),
        viewerUserId
            ? db
                  .select({ battleId: battleVote.battleId, choice: battleVote.choice })
                  .from(battleVote)
                  .where(
                      and(
                          inArray(battleVote.battleId, battleIds),
                          eq(battleVote.voterId, viewerUserId)
                      )
                  )
            : Promise.resolve([]),
        fighterUserIds.length > 0
            ? db
                  .select({ id: duser.id, public: duser.public })
                  .from(duser)
                  .where(inArray(duser.id, fighterUserIds))
            : []
    ]);

    const userPublicMap = new Map(userPublicRows.map((u) => [u.id, u.public]));
    const hydratedEggs = await hydrateEggs(eggRows, viewerUserId);
    const eggMap = new Map(hydratedEggs.map((e) => [e.id, e]));

    const counts = new Map(
        voteCounts.map((v) => [v.battleId, { a: Number(v.votesA ?? 0), b: Number(v.votesB ?? 0) }])
    );
    const myVoteMap = new Map(myVotes.map((v) => [v.battleId, v.choice]));

    const candidateWinnerIds = new Set<bigint>();
    const candidateTargetEggIds = new Set<number>();
    for (const row of rows) {
        if (row.stolenAt !== null) continue;
        const target = resolveBattleStealTarget(row);
        if (!target || target.targetEggId === null) continue;
        const targetEgg = eggMap.get(target.targetEggId);
        if (!targetEgg || targetEgg.pending_scan) continue;
        candidateWinnerIds.add(target.winnerUserId);
        candidateTargetEggIds.add(target.targetEggId);
    }

    const ownedPairs = new Set<string>();
    if (candidateWinnerIds.size > 0 && candidateTargetEggIds.size > 0) {
        const ownedRows = await db
            .select({
                userId: userCollectedEggs.userId,
                eggId: userCollectedEggs.eggId
            })
            .from(userCollectedEggs)
            .where(
                and(
                    inArray(userCollectedEggs.userId, [...candidateWinnerIds]),
                    inArray(userCollectedEggs.eggId, [...candidateTargetEggIds])
                )
            );
        for (const owned of ownedRows) {
            ownedPairs.add(`${owned.userId.toString()}:${owned.eggId}`);
        }
    }

    return rows.map((row) => {
        const voteStats = counts.get(row.id) ?? { a: 0, b: 0 };
        const stealTarget = resolveBattleStealTarget(row);
        const targetEgg =
            stealTarget?.targetEggId !== undefined && stealTarget?.targetEggId !== null
                ? eggMap.get(stealTarget.targetEggId)
                : undefined;
        const targetEggExists = Boolean(targetEgg && !targetEgg.pending_scan);
        const winnerAlreadyCollected =
            stealTarget && stealTarget.targetEggId !== null && targetEggExists
                ? ownedPairs.has(
                      `${stealTarget.winnerUserId.toString()}:${stealTarget.targetEggId}`
                  )
                : false;
        const eligibility = evaluateBattleStealEligibility({
            battle: row,
            targetEggExists,
            winnerAlreadyCollected
        });

        const serialized: SerializedBattle = {
            id: row.id.toString(),
            guild_id: row.guildId !== null ? row.guildId.toString() : null,
            channel_id: row.channelId !== null ? row.channelId.toString() : null,
            message_id: row.messageId !== null ? row.messageId.toString() : null,
            egg_a_id: row.eggAId,
            egg_b_id: row.eggBId,
            user_a_id: row.userAId !== null ? row.userAId.toString() : null,
            user_b_id: row.userBId !== null ? row.userBId.toString() : null,
            user_a_public: row.userAId !== null ? (userPublicMap.get(row.userAId) ?? true) : true,
            user_b_public: row.userBId !== null ? (userPublicMap.get(row.userBId) ?? true) : true,
            ends_at: row.endsAt,
            status: row.status,
            winner_id: row.winnerId,
            winner_user_id: row.winnerUserId !== null ? row.winnerUserId.toString() : null,
            loser_user_id:
                eligibility.loserUserId !== null ? eligibility.loserUserId.toString() : null,
            stolen_egg_id: row.stolenEggId ?? null,
            stolen_at: row.stolenAt ?? null,
            stealable_egg_id: eligibility.stealableEggId,
            winner_already_collected: eligibility.winnerAlreadyCollected,
            votes_a: voteStats.a,
            votes_b: voteStats.b,
            egg_a: row.eggAId !== null ? (eggMap.get(row.eggAId) ?? null) : null,
            egg_b: row.eggBId !== null ? (eggMap.get(row.eggBId) ?? null) : null,
            showdown_date: row.showdownDate ?? null
        };

        if (viewerUserId !== undefined) {
            serialized.my_vote = myVoteMap.get(row.id) ?? null;
        }

        return serialized;
    });
}
