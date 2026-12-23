import { and, count, eq, inArray, isNull, lte, notInArray, or, sql, type SQL } from "drizzle-orm";

import { db } from "$lib/server/db";
import {
    battle,
    battleVote,
    duser,
    egg,
    guild,
    guildFilteredEggs,
    userCollectedEggs,
    userFavoriteEggs,
    userShowcaseEggs,
    type BattleStatus
} from "$lib/server/db/bot-schema";
import { ApiError } from "$lib/server/api/http";
import {
    evaluateBattleStealEligibility,
    resolveBattleStealTarget,
    validateStealAttempt
} from "$lib/server/battle-steal";
import { pickMmrCandidateId } from "$lib/server/egg-voting";
import { langBase } from "$lib/server/languages";
import { normalizeTag } from "$lib/server/tags";
import { channelRatingsFor, findGuildRow } from "$lib/server/services/guilds";
import {
    ensureEggEmbedPreview,
    getEggRowById,
    hydrateEggs,
    pickRandomEgg,
    redactEggForViewer,
    type SerializedEgg
} from "$lib/server/services/eggs";
import { getOrCreateUser } from "$lib/server/services/users";
import {
    checkBattleWinMilestone,
    checkCollectionMilestone
} from "$lib/server/services/notifications";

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

export async function isEggInOpenBattle(eggId: number): Promise<boolean> {
    const [row] = await db
        .select({ id: battle.id })
        .from(battle)
        .where(
            and(eq(battle.status, "OPEN"), or(eq(battle.eggAId, eggId), eq(battle.eggBId, eggId)))
        )
        .limit(1);
    return Boolean(row);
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

        if (sideEgg.secret && b.status === "FINISHED" && !isMod && !isParticipant) {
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

    return {
        ...b,
        egg_a: a.egg,
        egg_b: bSide.egg,
        egg_a_redacted: a.reason,
        egg_b_redacted: bSide.reason,
        user_a_id: hideUserA ? null : b.user_a_id,
        user_b_id: hideUserB ? null : b.user_b_id,
        winner_user_id: hideWinner ? null : b.winner_user_id,
        loser_user_id: hideLoser ? null : b.loser_user_id
    };
}

export async function fightPoolIds(userId: bigint): Promise<number[]> {
    const [created, collected] = await Promise.all([
        db.select({ id: egg.id }).from(egg).where(eq(egg.creatorId, userId)),
        db
            .select({ id: userCollectedEggs.eggId })
            .from(userCollectedEggs)
            .where(eq(userCollectedEggs.userId, userId))
    ]);

    const seen = new Set<number>();
    for (const r of created) seen.add(r.id);
    for (const r of collected) seen.add(r.id);
    return [...seen];
}

export async function checkFighterEgg(opts: {
    eggId: number;
    guildId?: bigint | null;
    isNsfw?: boolean;
    allowSecret?: boolean;
}): Promise<SerializedEgg> {
    const row = await getEggRowById(opts.eggId);
    if (!row || row.pendingScan) {
        throw new ApiError(404, "not_found", `Egg #${opts.eggId} does not exist.`, {
            egg_id: opts.eggId
        });
    }

    if (!opts.allowSecret && row.secret) {
        throw new ApiError(403, "secret", `Egg #${opts.eggId} is secret.`, {
            egg_id: opts.eggId
        });
    }

    const guildRow = opts.guildId ? await findGuildRow(opts.guildId) : null;
    const allowed = channelRatingsFor(guildRow, Boolean(opts.isNsfw));
    if (!allowed.includes(row.rating)) {
        throw new ApiError(
            403,
            "rating_not_allowed",
            `Egg #${opts.eggId}'s rating is not allowed in this channel.`,
            { egg_id: opts.eggId }
        );
    }

    if (guildRow && opts.guildId) {
        const [filtered] = await db
            .select({ eggId: guildFilteredEggs.eggId })
            .from(guildFilteredEggs)
            .where(
                and(
                    eq(guildFilteredEggs.guildId, opts.guildId),
                    eq(guildFilteredEggs.eggId, opts.eggId)
                )
            )
            .limit(1);

        if (filtered) {
            throw new ApiError(403, "filtered", `Egg #${opts.eggId} is filtered in this server.`, {
                egg_id: opts.eggId
            });
        }

        if (!guildRow.allowExtLang && langBase(row.lang) !== langBase(guildRow.lang)) {
            throw new ApiError(
                403,
                "lang_not_allowed",
                `Egg #${opts.eggId}'s language is not allowed in this server.`,
                { egg_id: opts.eggId }
            );
        }
    }

    const enriched = await ensureEggEmbedPreview(row);
    const [hydrated] = await hydrateEggs([enriched]);
    return hydrated;
}

export async function pickUserFighterEgg(opts: {
    userId: bigint;
    eggId?: number | null;
    guildId?: bigint | null;
    isNsfw?: boolean;
    excludeIds?: number[];
    targetVoteScore?: number | null;
}): Promise<SerializedEgg> {
    const pool = await fightPoolIds(opts.userId);

    if (opts.eggId !== undefined && opts.eggId !== null) {
        if (opts.excludeIds?.includes(opts.eggId)) {
            throw new ApiError(400, "same_egg", "Both fighters can't be the same Egg.");
        }
        if (!pool.includes(opts.eggId)) {
            throw new ApiError(
                403,
                "not_your_egg",
                `Egg #${opts.eggId} was neither created nor collected by you.`,
                { egg_id: opts.eggId }
            );
        }

        return checkFighterEgg({
            eggId: opts.eggId,
            guildId: opts.guildId,
            isNsfw: opts.isNsfw,
            allowSecret: true
        });
    }

    const excluded = new Set(opts.excludeIds ?? []);
    const candidateIds = pool.filter((id) => !excluded.has(id));
    if (candidateIds.length === 0) {
        throw new ApiError(404, "empty_pool", "You don't have any Eggs that can fight.");
    }

    const guildRow = opts.guildId ? await findGuildRow(opts.guildId) : null;
    const allowed = channelRatingsFor(guildRow, Boolean(opts.isNsfw));
    if (allowed.length === 0) {
        throw new ApiError(404, "empty_pool", "You don't have any Eggs that can fight.");
    }

    const conditions: SQL[] = [
        inArray(egg.id, candidateIds),
        eq(egg.pendingScan, false),
        inArray(egg.rating, allowed)
    ];

    if (opts.guildId) {
        const filteredRows = await db
            .select({ eggId: guildFilteredEggs.eggId })
            .from(guildFilteredEggs)
            .where(eq(guildFilteredEggs.guildId, opts.guildId));
        const filteredIds = filteredRows.map((r) => r.eggId);
        if (filteredIds.length > 0) {
            conditions.push(notInArray(egg.id, filteredIds));
        }

        if (guildRow && !guildRow.allowExtLang) {
            conditions.push(eq(egg.lang, langBase(guildRow.lang)));
        }
    }

    const where = and(...conditions);
    let picked: typeof egg.$inferSelect | undefined;

    if (opts.targetVoteScore !== undefined && opts.targetVoteScore !== null) {
        const candidates = await db
            .select({ id: egg.id, voteScore: egg.voteScore })
            .from(egg)
            .where(where);
        const pickedId = pickMmrCandidateId(opts.targetVoteScore, candidates);
        if (pickedId === null) {
            throw new ApiError(404, "empty_pool", "You don't have any Eggs that can fight.");
        }
        picked = (await getEggRowById(pickedId)) ?? undefined;
    } else {
        const [countRow] = await db.select({ c: count() }).from(egg).where(where);
        const total = Number(countRow?.c ?? 0);
        if (total === 0) {
            throw new ApiError(404, "empty_pool", "You don't have any Eggs that can fight.");
        }

        const offset = Math.floor(Math.random() * total);
        [picked] = await db.select().from(egg).where(where).offset(offset).limit(1);
    }

    if (!picked) {
        throw new ApiError(404, "empty_pool", "You don't have any Eggs that can fight.");
    }

    const enriched = await ensureEggEmbedPreview(picked);
    const [hydrated] = await hydrateEggs([enriched]);
    return hydrated;
}

export async function countBattleVotes(
    battleId: bigint
): Promise<{ votes_a: number; votes_b: number }> {
    const rows = await db
        .select({ choice: battleVote.choice })
        .from(battleVote)
        .where(eq(battleVote.battleId, battleId));

    let votesA = 0;
    for (const r of rows) {
        if (r.choice === 0) votesA++;
    }
    return { votes_a: votesA, votes_b: rows.length - votesA };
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

    const [eggRows, voteRows, userPublicRows] = await Promise.all([
        eggIds.length > 0 ? db.select().from(egg).where(inArray(egg.id, eggIds)) : [],
        db
            .select({
                battleId: battleVote.battleId,
                choice: battleVote.choice,
                voterId: battleVote.voterId
            })
            .from(battleVote)
            .where(inArray(battleVote.battleId, battleIds)),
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

    const counts = new Map<bigint, { a: number; b: number; myVote: number | null }>();
    for (const v of voteRows) {
        let entry = counts.get(v.battleId);
        if (!entry) {
            entry = { a: 0, b: 0, myVote: null };
            counts.set(v.battleId, entry);
        }
        if (v.choice === 0) entry.a++;
        else entry.b++;
        if (viewerUserId && v.voterId === viewerUserId) {
            entry.myVote = v.choice;
        }
    }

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
        const voteStats = counts.get(row.id) ?? { a: 0, b: 0, myVote: null };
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
            serialized.my_vote = voteStats.myVote;
        }

        return serialized;
    });
}

export async function finalizeBattleRow(row: BattleRow): Promise<{
    finalized: boolean;
    battle: SerializedBattle;
}> {
    const txResult = await db.transaction(async (tx) => {
        const [locked] = await tx
            .select()
            .from(battle)
            .where(eq(battle.id, row.id))
            .for("update")
            .limit(1);

        if (!locked || locked.status !== "OPEN") {
            return { finalized: false, row: locked ?? row };
        }

        const voteRows = await tx
            .select({ choice: battleVote.choice })
            .from(battleVote)
            .where(eq(battleVote.battleId, locked.id));

        let votesA = 0;
        for (const r of voteRows) {
            if (r.choice === 0) votesA++;
        }
        const votesB = voteRows.length - votesA;

        let winnerId: number | null = null;
        let winnerUserId: bigint | null = null;

        if (votesA > votesB) {
            winnerId = locked.eggAId;
            winnerUserId = locked.userAId;
        } else if (votesB > votesA) {
            winnerId = locked.eggBId;
            winnerUserId = locked.userBId;
        }

        if (winnerId !== null) {
            const [winnerEgg] = await tx
                .select({ id: egg.id })
                .from(egg)
                .where(eq(egg.id, winnerId))
                .limit(1);
            if (!winnerEgg) {
                winnerId = null;
            }
        }

        const [updated] = await tx
            .update(battle)
            .set({
                winnerId,
                winnerUserId: winnerId !== null ? winnerUserId : null,
                status: "FINISHED"
            })
            .where(eq(battle.id, locked.id))
            .returning();

        return { finalized: true, row: updated };
    });

    const [serialized] = await serializeBattles([txResult.row]);
    if (txResult.finalized && txResult.row.winnerId !== null) {
        void checkBattleWinMilestone(txResult.row.winnerId);
    }
    return { finalized: txResult.finalized, battle: serialized };
}

export async function finalizeDueBattles(
    limit = 10,
    opts: { webOnly?: boolean } = {}
): Promise<{
    finalized: SerializedBattle[];
    overflow: boolean;
}> {
    const nowIso = new Date().toISOString();
    const conds: SQL[] = [eq(battle.status, "OPEN"), lte(battle.endsAt, nowIso)];
    if (opts.webOnly) {
        conds.push(isNull(battle.guildId), isNull(battle.messageId));
    }

    const due = await db
        .select()
        .from(battle)
        .where(and(...conds))
        .orderBy(battle.endsAt)
        .limit(limit + 1);

    const overflow = due.length > limit;
    const batch = overflow ? due.slice(0, limit) : due;

    const finalized: SerializedBattle[] = [];
    for (const row of batch) {
        const res = await finalizeBattleRow(row);
        if (res.finalized) {
            finalized.push(res.battle);
        }
    }

    const guildIds = [
        ...new Set(
            finalized
                .map((b) => (b.guild_id ? BigInt(b.guild_id) : null))
                .filter((id): id is bigint => id !== null)
        )
    ];

    const guildLangs =
        guildIds.length > 0
            ? new Map(
                  (
                      await db
                          .select({ id: guild.id, lang: guild.lang })
                          .from(guild)
                          .where(inArray(guild.id, guildIds))
                  ).map((g) => [g.id.toString(), g.lang])
              )
            : new Map<string, string>();

    for (const b of finalized) {
        b.guild_lang = b.guild_id ? (guildLangs.get(b.guild_id) ?? "en") : "en";
    }

    return { finalized, overflow };
}

export async function getBattleById(
    id: bigint,
    viewerUserId?: bigint | null
): Promise<SerializedBattle | null> {
    const [row] = await db.select().from(battle).where(eq(battle.id, id)).limit(1);
    if (!row) return null;

    const isWebBattle = row.guildId === null && row.messageId === null;
    if (isWebBattle && row.status === "OPEN" && new Date(row.endsAt).getTime() <= Date.now()) {
        await finalizeBattleRow(row);
        const [refreshed] = await db.select().from(battle).where(eq(battle.id, id)).limit(1);
        const [serialized] = await serializeBattles([refreshed ?? row], viewerUserId);
        return serialized;
    }

    const [serialized] = await serializeBattles([row], viewerUserId);
    return serialized;
}

export async function listBattles(opts: {
    status?: BattleStatus;
    guildId?: bigint | null;
    userId?: bigint | null;
    viewerUserId?: bigint | null;
    excludeExplicit?: boolean;
    limit?: number;
    offset?: number;
}): Promise<SerializedBattle[]> {
    // Only auto-finalize web battles; Discord-backed battles are finalized by the bot poller.
    await finalizeDueBattles(20, { webOnly: true });

    const conditions: SQL[] = [];
    if (opts.status) conditions.push(eq(battle.status, opts.status));
    if (opts.guildId !== undefined && opts.guildId !== null) {
        conditions.push(eq(battle.guildId, opts.guildId));
    }
    if (opts.userId) {
        conditions.push(or(eq(battle.userAId, opts.userId), eq(battle.userBId, opts.userId))!);
    }
    if (opts.excludeExplicit) {
        conditions.push(
            sql`NOT EXISTS (SELECT 1 FROM egg e WHERE (e.id = ${battle.eggAId} OR e.id = ${battle.eggBId}) AND e.rating = 'EXPLICIT')`
        );
    }

    const limit = Math.min(Math.max(opts.limit ?? 30, 1), 100);
    const offset = Math.max(opts.offset ?? 0, 0);

    const rows = await db
        .select()
        .from(battle)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(sql`${battle.id} DESC`)
        .limit(limit)
        .offset(offset);

    return serializeBattles(rows, opts.viewerUserId);
}

export async function createBattle(opts: {
    guildId?: bigint | null;
    isNsfw?: boolean;
    eggAId?: number | null;
    eggBId?: number | null;
    userAId?: bigint | null;
    userBId?: bigint | null;
    isChallenge?: boolean;
    allowSecret?: boolean;
    allowSecretA?: boolean;
    allowSecretB?: boolean;
    durationMinutes?: number;
    tag?: string | null;
}): Promise<SerializedBattle> {
    if (
        opts.eggAId !== undefined &&
        opts.eggAId !== null &&
        opts.eggBId !== undefined &&
        opts.eggBId !== null &&
        opts.eggAId === opts.eggBId
    ) {
        throw new ApiError(400, "same_egg", "Both fighters cannot be the same Egg.");
    }

    const rawTag = opts.tag?.trim() ?? "";
    const cleanTag = rawTag ? normalizeTag(rawTag) : null;
    if (rawTag && !cleanTag) {
        throw new ApiError(
            400,
            "invalid_tag",
            "Invalid tag. Use lowercase letters, numbers, and hyphens (max 24 chars)."
        );
    }

    const guildRow = opts.guildId ? await findGuildRow(opts.guildId) : null;

    let eggA: SerializedEgg | null = null;
    let eggB: SerializedEgg | null = null;

    if (opts.eggAId !== undefined && opts.eggAId !== null) {
        eggA = await checkFighterEgg({
            eggId: opts.eggAId,
            guildId: opts.guildId,
            isNsfw: opts.isNsfw,
            allowSecret: Boolean(opts.isChallenge || opts.allowSecretA || opts.allowSecret)
        });
    }
    if (opts.eggBId !== undefined && opts.eggBId !== null) {
        eggB = await checkFighterEgg({
            eggId: opts.eggBId,
            guildId: opts.guildId,
            isNsfw: opts.isNsfw,
            allowSecret: Boolean(opts.isChallenge || opts.allowSecretB || opts.allowSecret)
        });
    }

    if (!eggA) {
        const picked = await pickRandomEgg({
            guildId: opts.guildId,
            isNsfw: opts.isNsfw,
            tag: cleanTag,
            excludeIds: eggB ? [eggB.id] : undefined,
            targetVoteScore: eggB ? eggB.vote_score : null
        });
        eggA = picked.egg;
    }

    if (!eggB) {
        const excluded = eggA ? [eggA.id] : undefined;
        const picked = await pickRandomEgg({
            guildId: opts.guildId,
            isNsfw: opts.isNsfw,
            tag: cleanTag,
            excludeIds: excluded,
            targetVoteScore: eggA ? eggA.vote_score : null
        });
        eggB = picked.egg;
    }

    if (!eggA || !eggB) {
        throw new ApiError(
            404,
            "no_egg",
            cleanTag
                ? `There aren't enough #${cleanTag} Eggs to start a battle.`
                : "There aren't enough Eggs to start a battle."
        );
    }

    if (opts.userAId) await getOrCreateUser(opts.userAId);
    if (opts.userBId) await getOrCreateUser(opts.userBId);

    const durationMs = guildRow
        ? Math.max(60_000, Math.round(Number(guildRow.battleTime) / 1000))
        : Math.min(Math.max(opts.durationMinutes ?? 10, 1), 1440) * 60_000;

    const endsAtIso = new Date(Date.now() + durationMs).toISOString();

    const [created] = await db
        .insert(battle)
        .values({
            guildId: opts.guildId ?? null,
            eggAId: eggA.id,
            eggBId: eggB.id,
            userAId: opts.userAId ?? null,
            userBId: opts.userBId ?? null,
            endsAt: endsAtIso,
            status: "OPEN"
        })
        .returning();

    const [serialized] = await serializeBattles([created]);
    return serialized;
}

export async function updateBattleMessage(
    id: bigint,
    patch: { channel_id?: bigint | null; message_id?: bigint | null }
): Promise<SerializedBattle | null> {
    const [updated] = await db
        .update(battle)
        .set({
            channelId: patch.channel_id ?? null,
            messageId: patch.message_id ?? null
        })
        .where(eq(battle.id, id))
        .returning();

    if (!updated) return null;
    const [serialized] = await serializeBattles([updated]);
    return serialized;
}

export async function castBattleVote(
    battleId: bigint,
    voterId: bigint,
    choice: number
): Promise<SerializedBattle> {
    if (choice !== 0 && choice !== 1) {
        throw new ApiError(400, "invalid_choice", "Vote choice must be 0 or 1.");
    }

    const voter = await getOrCreateUser(voterId);
    if (voter.banned) {
        throw new ApiError(403, "banned", "You are banned from voting in battles.");
    }

    const outcome = await db.transaction(async (tx) => {
        const [row] = await tx
            .select()
            .from(battle)
            .where(eq(battle.id, battleId))
            .for("update")
            .limit(1);

        if (!row) {
            throw new ApiError(404, "not_found", "Battle does not exist.");
        }

        if (row.status !== "OPEN") {
            throw new ApiError(409, "ended", "This battle has already ended.");
        }

        if (new Date(row.endsAt).getTime() <= Date.now()) {
            return { expired: true, row };
        }

        await tx
            .insert(battleVote)
            .values({ battleId, voterId, choice })
            .onConflictDoUpdate({
                target: [battleVote.battleId, battleVote.voterId],
                set: { choice }
            });

        return { expired: false, row };
    });

    if (outcome.expired) {
        if (outcome.row.guildId === null && outcome.row.messageId === null) {
            await finalizeBattleRow(outcome.row);
        }
        throw new ApiError(409, "ended", "This battle has already ended.");
    }

    const [serialized] = await serializeBattles([outcome.row], voterId);
    if (outcome.row.guildId !== null) {
        const guildRow = await findGuildRow(outcome.row.guildId);
        serialized.guild_lang = guildRow?.lang ?? "en";
    } else {
        serialized.guild_lang = "en";
    }
    return serialized;
}

export async function stealBattleEgg(
    battleId: bigint,
    actorId: bigint
): Promise<{
    battle: SerializedBattle;
    stolen_egg_id: number;
    removed_from_loser: boolean;
}> {
    const actor = await getOrCreateUser(actorId);
    if (actor.banned) {
        throw new ApiError(403, "banned", "You are banned from stealing Eggs.");
    }

    const [initialRow] = await db.select().from(battle).where(eq(battle.id, battleId)).limit(1);
    if (
        initialRow &&
        initialRow.status === "OPEN" &&
        initialRow.guildId === null &&
        initialRow.messageId === null &&
        new Date(initialRow.endsAt).getTime() <= Date.now()
    ) {
        await finalizeBattleRow(initialRow);
    }

    const txResult = await db.transaction(async (tx) => {
        const [row] = await tx
            .select()
            .from(battle)
            .where(eq(battle.id, battleId))
            .for("update")
            .limit(1);

        if (!row) {
            throw new ApiError(404, "not_found", "Battle does not exist.");
        }

        const target = resolveBattleStealTarget(row);
        let targetEggExists = false;
        let winnerAlreadyCollected = false;

        if (
            target &&
            target.targetEggId !== null &&
            row.stolenAt === null &&
            row.winnerUserId === actorId
        ) {
            const [eggRow] = await tx
                .select({ id: egg.id, pendingScan: egg.pendingScan })
                .from(egg)
                .where(eq(egg.id, target.targetEggId))
                .limit(1);
            targetEggExists = Boolean(eggRow && !eggRow.pendingScan);

            if (targetEggExists) {
                const [ownedRow] = await tx
                    .select({ eggId: userCollectedEggs.eggId })
                    .from(userCollectedEggs)
                    .where(
                        and(
                            eq(userCollectedEggs.userId, actorId),
                            eq(userCollectedEggs.eggId, target.targetEggId)
                        )
                    )
                    .limit(1);
                winnerAlreadyCollected = Boolean(ownedRow);
            }
        }

        const check = validateStealAttempt({
            battle: row,
            actorId,
            targetEggExists,
            winnerAlreadyCollected
        });

        if (!check.ok) {
            throw new ApiError(
                check.status,
                check.code,
                check.message,
                check.eggId !== undefined ? { egg_id: check.eggId } : undefined
            );
        }

        const removed = await tx
            .delete(userCollectedEggs)
            .where(
                and(
                    eq(userCollectedEggs.userId, check.loserUserId),
                    eq(userCollectedEggs.eggId, check.targetEggId)
                )
            )
            .returning({ eggId: userCollectedEggs.eggId });

        if (removed.length > 0) {
            const [targetMeta] = await tx
                .select({ secret: egg.secret, creatorId: egg.creatorId })
                .from(egg)
                .where(eq(egg.id, check.targetEggId))
                .limit(1);
            if (targetMeta?.secret && targetMeta.creatorId !== check.loserUserId) {
                await tx
                    .delete(userFavoriteEggs)
                    .where(
                        and(
                            eq(userFavoriteEggs.userId, check.loserUserId),
                            eq(userFavoriteEggs.eggId, check.targetEggId)
                        )
                    );
                await tx
                    .delete(userShowcaseEggs)
                    .where(
                        and(
                            eq(userShowcaseEggs.userId, check.loserUserId),
                            eq(userShowcaseEggs.eggId, check.targetEggId)
                        )
                    );
            }
        }

        await tx
            .insert(userCollectedEggs)
            .values({ userId: actorId, eggId: check.targetEggId })
            .onConflictDoNothing();

        const [updated] = await tx
            .update(battle)
            .set({
                stolenEggId: check.targetEggId,
                stolenAt: new Date().toISOString()
            })
            .where(eq(battle.id, battleId))
            .returning();

        return {
            updated,
            stolenEggId: check.targetEggId,
            removedFromLoser: removed.length > 0
        };
    });

    await checkCollectionMilestone(txResult.stolenEggId);

    const [serialized] = await serializeBattles([txResult.updated], actorId);
    if (txResult.updated.guildId !== null) {
        const guildRow = await findGuildRow(txResult.updated.guildId);
        serialized.guild_lang = guildRow?.lang ?? "en";
    } else {
        serialized.guild_lang = "en";
    }

    return {
        battle: serialized,
        stolen_egg_id: txResult.stolenEggId,
        removed_from_loser: txResult.removedFromLoser
    };
}
