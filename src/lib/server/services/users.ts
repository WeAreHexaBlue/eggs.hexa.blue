import { and, count, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";

import { db } from "$lib/server/db";
import {
    battle,
    battleVote,
    duser,
    egg,
    eggVote,
    guild,
    userCollectedEggs,
    type Rating
} from "$lib/server/db/bot-schema";
import { ApiError } from "$lib/server/api/http";
import { evaluateAchievements } from "$lib/server/achievements";
import { computeDailyStatus, utcDateKey } from "$lib/server/daily";
import { getBotLanguages } from "$lib/server/languages";
import { getCachedAchievements } from "$lib/server/services/dev";
import { isUserSupporter } from "$lib/server/supporter";

export type UserRow = typeof duser.$inferSelect;

export interface SerializedUser {
    id: string;
    lang: string;
    banned: boolean;
    public: boolean;
    allow_explicit_dms: boolean;
    last_daily_at: string | null;
    daily_last_claim_date: string | null;
    daily_streak: number;
    daily_best_streak: number;
    daily_egg_id: number | null;
    daily_egg_was_new: boolean;
    daily_reroll_date: string | null;
    daily_freeze_week: string | null;
    daily_freezes_used: number;
    daily_last_dm_date: string | null;
    notify_web: boolean;
    notify_dm: boolean;
    notify_collections: boolean;
    notify_votes: boolean;
    notify_eggboard_secret: boolean;
    notify_battle_wins: boolean;
}

export function serializeUser(row: UserRow): SerializedUser {
    return {
        id: row.id.toString(),
        lang: row.lang,
        banned: row.banned,
        public: row.public,
        allow_explicit_dms: row.allowExplicitDms,
        last_daily_at: row.lastDailyAt,
        daily_last_claim_date: row.dailyLastClaimDate,
        daily_streak: row.dailyStreak,
        daily_best_streak: row.dailyBestStreak,
        daily_egg_id: row.dailyEggId,
        daily_egg_was_new: row.dailyEggWasNew,
        daily_reroll_date: row.dailyRerollDate,
        daily_freeze_week: row.dailyFreezeWeek,
        daily_freezes_used: row.dailyFreezesUsed,
        daily_last_dm_date: row.dailyLastDmDate,
        notify_web: row.notifyWeb,
        notify_dm: row.notifyDm,
        notify_collections: row.notifyCollections,
        notify_votes: row.notifyVotes,
        notify_eggboard_secret: row.notifyEggboardSecret,
        notify_battle_wins: row.notifyBattleWins
    };
}

export async function findUser(id: bigint): Promise<UserRow | null> {
    const [row] = await db.select().from(duser).where(eq(duser.id, id)).limit(1);
    return row ?? null;
}

export async function getOrCreateUser(id: bigint): Promise<UserRow> {
    const existing = await findUser(id);
    if (existing) return existing;

    await db
        .insert(duser)
        .values({
            id,
            lang: "",
            banned: false,
            public: true,
            allowExplicitDms: false,
            lastDailyAt: null
        })
        .onConflictDoNothing();

    const created = await findUser(id);
    if (!created) throw new Error("Could not create user row.");
    return created;
}

export interface UserPatchInput {
    lang?: string;
    banned?: boolean;
    public?: boolean;
    allow_explicit_dms?: boolean;
    last_daily_at?: string | null;
    notify_web?: boolean;
    notify_dm?: boolean;
    notify_collections?: boolean;
    notify_votes?: boolean;
    notify_eggboard_secret?: boolean;
    notify_battle_wins?: boolean;
}

export async function updateUser(id: bigint, patch: UserPatchInput): Promise<UserRow> {
    if (patch.lang !== undefined && patch.lang !== "") {
        try {
            const languages = await getBotLanguages();
            if (!languages.some((language) => language.code === patch.lang)) {
                throw new ApiError(400, "invalid_lang", "Unknown language.");
            }
        } catch (err) {
            if (err instanceof ApiError) throw err;
            if (!/^[a-z]{2,3}(-[A-Za-z0-9]{2,4})?$/.test(patch.lang)) {
                throw new ApiError(400, "invalid_lang", "Unknown language.");
            }
        }
    }

    await getOrCreateUser(id);

    return db.transaction(async (tx) => {
        const [current] = await tx
            .select()
            .from(duser)
            .where(eq(duser.id, id))
            .for("update")
            .limit(1);
        if (!current) throw new Error("User row disappeared before update.");

        const [updated] = await tx
            .update(duser)
            .set({
                lang: patch.lang ?? current.lang,
                banned: patch.banned ?? current.banned,
                public: patch.public ?? current.public,
                allowExplicitDms: patch.allow_explicit_dms ?? current.allowExplicitDms,
                lastDailyAt:
                    patch.last_daily_at !== undefined ? patch.last_daily_at : current.lastDailyAt,
                notifyWeb: patch.notify_web ?? current.notifyWeb,
                notifyDm: patch.notify_dm ?? current.notifyDm,
                notifyCollections: patch.notify_collections ?? current.notifyCollections,
                notifyVotes: patch.notify_votes ?? current.notifyVotes,
                notifyEggboardSecret: patch.notify_eggboard_secret ?? current.notifyEggboardSecret,
                notifyBattleWins: patch.notify_battle_wins ?? current.notifyBattleWins
            })
            .where(eq(duser.id, id))
            .returning();

        if (!updated) throw new Error("User row disappeared after update.");
        return updated;
    });
}

export async function toggleUserBan(id: bigint): Promise<UserRow | null> {
    const [updated] = await db
        .update(duser)
        .set({ banned: sql`NOT ${duser.banned}` })
        .where(eq(duser.id, id))
        .returning();

    return updated ?? null;
}

export async function getAllUserIds(): Promise<string[]> {
    const rows = await db.select({ id: duser.id }).from(duser);
    return rows.map((r) => r.id.toString());
}

export async function getUserStats(
    userId: bigint,
    opts: { includeSecretHighlights?: boolean } = {}
) {
    const userRow = await findUser(userId);
    if (!userRow) {
        return { exists: false, user: null, stats: null, secretHighlightIds: [] as number[] };
    }
    const includeSecretHighlights = Boolean(opts.includeSecretHighlights);

    const [[totalEggsRow], [collectedRow], [collectedSecretRow]] = await Promise.all([
        db.select({ c: count() }).from(egg).where(eq(egg.pendingScan, false)),
        db
            .select({ c: count() })
            .from(userCollectedEggs)
            .innerJoin(egg, eq(userCollectedEggs.eggId, egg.id))
            .where(and(eq(userCollectedEggs.userId, userId), eq(egg.pendingScan, false))),
        db
            .select({ c: count() })
            .from(userCollectedEggs)
            .innerJoin(egg, eq(userCollectedEggs.eggId, egg.id))
            .where(
                and(
                    eq(userCollectedEggs.userId, userId),
                    eq(egg.pendingScan, false),
                    eq(egg.secret, true)
                )
            )
    ]);

    const createdRows = await db
        .select({
            id: egg.id,
            secret: egg.secret,
            voteScore: egg.voteScore,
            c: sql<number>`count(${userCollectedEggs.userId})::int`
        })
        .from(egg)
        .leftJoin(userCollectedEggs, eq(userCollectedEggs.eggId, egg.id))
        .where(and(eq(egg.creatorId, userId), eq(egg.pendingScan, false)))
        .groupBy(egg.id, egg.secret, egg.voteScore)
        .orderBy(sql`count(${userCollectedEggs.userId}) DESC`, egg.id);

    const created = createdRows.length;
    const createdSecret = createdRows.filter((row) => row.secret).length;
    const timesCollected = createdRows.reduce((sum, row) => sum + Number(row.c), 0);
    const totalVoteScore = createdRows.reduce((sum, row) => sum + Number(row.voteScore), 0);
    const highlightPool = includeSecretHighlights
        ? createdRows
        : createdRows.filter((row) => !row.secret);
    const topCollected =
        highlightPool.length > 0 && Number(highlightPool[0].c) > 0
            ? { id: highlightPool[0].id, count: Number(highlightPool[0].c) }
            : null;

    let bestVoted: { id: number; score: number } | null = null;
    for (const row of highlightPool) {
        const score = Number(row.voteScore);
        if (
            !bestVoted ||
            score > bestVoted.score ||
            (score === bestVoted.score && row.id < bestVoted.id)
        ) {
            bestVoted = { id: row.id, score };
        }
    }
    const topVoted = bestVoted && bestVoted.score > 0 ? bestVoted : null;

    const winRows = await db
        .select({
            id: egg.id,
            secret: egg.secret,
            w: sql<number>`count(${battle.id})::int`
        })
        .from(egg)
        .leftJoin(battle, eq(battle.winnerId, egg.id))
        .where(and(eq(egg.creatorId, userId), eq(egg.pendingScan, false)))
        .groupBy(egg.id, egg.secret)
        .orderBy(sql`count(${battle.id}) DESC`, egg.id);

    const eggWins = winRows.reduce((sum, row) => sum + Number(row.w), 0);
    const winHighlightPool = includeSecretHighlights ? winRows : winRows.filter((r) => !r.secret);
    const topWinner =
        winHighlightPool.length > 0 && Number(winHighlightPool[0].w) > 0
            ? { id: winHighlightPool[0].id, count: Number(winHighlightPool[0].w) }
            : null;

    const secretHighlightIds: number[] = [];
    if (includeSecretHighlights) {
        const secretCreatedIds = new Set(createdRows.filter((r) => r.secret).map((r) => r.id));
        for (const id of [topCollected?.id, topVoted?.id, topWinner?.id]) {
            if (id !== undefined && secretCreatedIds.has(id) && !secretHighlightIds.includes(id)) {
                secretHighlightIds.push(id);
            }
        }
    }

    const finishedBattles = await db
        .select({ winnerUserId: battle.winnerUserId })
        .from(battle)
        .where(
            and(
                eq(battle.status, "FINISHED"),
                or(eq(battle.userAId, userId), eq(battle.userBId, userId))
            )
        );

    let wins = 0;
    let ties = 0;
    for (const row of finishedBattles) {
        if (row.winnerUserId === userId) wins++;
        else if (row.winnerUserId === null) ties++;
    }
    const losses = finishedBattles.length - wins - ties;

    const [[votesRow], [eggVotesRow], [stealsRow], [eggboardSecretRow], [langsRow]] =
        await Promise.all([
            db.select({ c: count() }).from(battleVote).where(eq(battleVote.voterId, userId)),
            db.select({ c: count() }).from(eggVote).where(eq(eggVote.voterId, userId)),
            db
                .select({ c: count() })
                .from(battle)
                .where(and(eq(battle.winnerUserId, userId), isNotNull(battle.stolenEggId))),
            db
                .select({ c: count() })
                .from(egg)
                .where(
                    and(
                        eq(egg.creatorId, userId),
                        eq(egg.eggboard, true),
                        eq(egg.secret, true),
                        eq(egg.pendingScan, false)
                    )
                ),
            db
                .select({ c: sql<number>`count(distinct ${egg.lang})::int` })
                .from(userCollectedEggs)
                .innerJoin(egg, eq(userCollectedEggs.eggId, egg.id))
                .where(and(eq(userCollectedEggs.userId, userId), eq(egg.pendingScan, false)))
        ]);

    const collectedCount = Number(collectedRow?.c ?? 0);
    const [colRankRow, creRankRow, batRankRow] = await Promise.all([
        collectedCount > 0
            ? db.execute(sql`
                SELECT (count(*) + 1)::int AS rank
                FROM (
                    SELECT uce.user_id
                    FROM user_collected_eggs uce
                    INNER JOIN egg e ON e.id = uce.egg_id AND e.pending_scan = false
                    GROUP BY uce.user_id
                    HAVING count(*) > ${collectedCount}
                ) h
            `)
            : Promise.resolve(null),
        created > 0
            ? db.execute(sql`
                SELECT (count(*) + 1)::int AS rank
                FROM (
                    SELECT e.creator_id
                    FROM egg e
                    WHERE e.pending_scan = false AND e.creator_id IS NOT NULL
                    GROUP BY e.creator_id
                    HAVING count(*) > ${created}
                ) h
            `)
            : Promise.resolve(null),
        wins > 0
            ? db.execute(sql`
                SELECT (count(*) + 1)::int AS rank
                FROM (
                    SELECT b.winner_user_id
                    FROM battle b
                    WHERE b.winner_user_id IS NOT NULL
                    GROUP BY b.winner_user_id
                    HAVING count(*) > ${wins}
                ) h
            `)
            : Promise.resolve(null)
    ]);

    const extractRank = (res: unknown): number | null => {
        if (!res) return null;
        const rows = Array.isArray(res) ? res : ((res as { rows?: unknown[] }).rows ?? []);
        const first = rows[0] as { rank?: number | string } | undefined;
        return first?.rank !== undefined ? Number(first.rank) : null;
    };

    const [isSupporter, achievementDefs] = await Promise.all([
        isUserSupporter(userId),
        getCachedAchievements()
    ]);
    const dailyStatus = computeDailyStatus(userRow, isSupporter);
    const totalEggs = Number(totalEggsRow?.c ?? 0);
    const collectedSecret = Number(collectedSecretRow?.c ?? 0);
    const stealsCount = Number(stealsRow?.c ?? 0);
    const eggboardSecretCreated = Number(eggboardSecretRow?.c ?? 0);
    const collectedLangs = Number(langsRow?.c ?? 0);
    const votesCast = Number(votesRow?.c ?? 0);
    const eggVotesCast = Number(eggVotesRow?.c ?? 0);
    const achievements = evaluateAchievements(achievementDefs, {
        total_eggs: totalEggs,
        collected: collectedCount,
        collected_secret: collectedSecret,
        collected_langs: collectedLangs,
        created,
        created_secret: createdSecret,
        times_collected: timesCollected,
        total_vote_score: totalVoteScore,
        egg_wins: eggWins,
        eggboard_secret_created: eggboardSecretCreated,
        wins,
        steals_count: stealsCount,
        votes_cast: votesCast,
        egg_votes_cast: eggVotesCast,
        daily_streak: dailyStatus.streak,
        daily_best_streak: dailyStatus.best_streak
    });

    return {
        exists: true,
        user: serializeUser(userRow),
        secretHighlightIds,
        stats: {
            total_eggs: totalEggs,
            collected: collectedCount,
            collected_secret: collectedSecret,
            collected_rank: extractRank(colRankRow),
            daily_streak: dailyStatus.streak,
            daily_best_streak: dailyStatus.best_streak,
            steals_count: stealsCount,
            eggboard_secret_created: eggboardSecretCreated,
            collected_langs: collectedLangs,
            achievements,
            created,
            created_secret: createdSecret,
            times_collected: timesCollected,
            total_vote_score: totalVoteScore,
            egg_wins: eggWins,
            created_rank: extractRank(creRankRow),
            top_collected: topCollected,
            top_winner: topWinner,
            top_voted: topVoted,
            wins,
            losses,
            ties,
            votes_cast: Number(votesRow?.c ?? 0),
            egg_votes_cast: Number(eggVotesRow?.c ?? 0),
            battler_rank: extractRank(batRankRow)
        }
    };
}

export async function getDueDailyUsers(supporterIds: bigint[], limit = 20): Promise<UserRow[]> {
    if (supporterIds.length === 0) return [];

    // Ensure every entitled supporter has a User row so first-time subscribers still receive Daily Eggs.
    await db
        .insert(duser)
        .values(
            supporterIds.map((id) => ({
                id,
                lang: "",
                banned: false,
                public: true,
                allowExplicitDms: false,
                lastDailyAt: null
            }))
        )
        .onConflictDoNothing();

    const todayUtc = utcDateKey(new Date());

    return db
        .select()
        .from(duser)
        .where(
            and(
                inArray(duser.id, supporterIds),
                eq(duser.banned, false),
                or(isNull(duser.dailyLastClaimDate), ne(duser.dailyLastClaimDate, todayUtc)),
                or(isNull(duser.dailyLastDmDate), ne(duser.dailyLastDmDate, todayUtc)),
                sql`(${duser.lastDailyAt} IS NULL OR to_char(${duser.lastDailyAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD') != ${todayUtc})`
            )
        )
        .orderBy(sql`${duser.lastDailyAt} ASC NULLS FIRST`, duser.id)
        .limit(limit);
}

export async function getUserCollectedIds(userId: bigint): Promise<number[]> {
    const rows = await db
        .select({ eggId: userCollectedEggs.eggId })
        .from(userCollectedEggs)
        .where(eq(userCollectedEggs.userId, userId));

    return rows.map((r) => r.eggId);
}

export async function ensureGuildForUserCheck(guildId: bigint | null): Promise<string | null> {
    if (!guildId) return null;
    const [row] = await db
        .select({ lang: guild.lang })
        .from(guild)
        .where(eq(guild.id, guildId))
        .limit(1);
    return row?.lang ?? null;
}

export function allowedDailyRatings(user: UserRow): Rating[] {
    return user.allowExplicitDms ? ["SAFE", "QUESTIONABLE", "EXPLICIT"] : ["SAFE", "QUESTIONABLE"];
}
