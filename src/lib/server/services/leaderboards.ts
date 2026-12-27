import { and, eq, isNotNull, sql } from "drizzle-orm";

import { isValidDiscordInviteUrl } from "$lib/server/api/http";
import { computeBoostTier, type BoostTier } from "$lib/server/boosts";
import { db } from "$lib/server/db";
import { battle, duser, egg, userCollectedEggs } from "$lib/server/db/bot-schema";
import { getActiveBoostCountsByGuild } from "$lib/server/services/boosts";

export type LeaderboardCategory =
    | "collections"
    | "creations"
    | "battles"
    | "battlers"
    | "votes"
    | "server_creations"
    | "server_collections"
    | "servers";

export function isServerLeaderboardCategory(category: LeaderboardCategory): boolean {
    return (
        category === "servers" ||
        category === "server_creations" ||
        category === "server_collections"
    );
}

export interface LeaderboardEntry {
    id: string;
    count: number;
    rank: number;
    public?: boolean;
    creator_id?: string | null;
    creator_public?: boolean;
    egg_count?: number;
    collections_count?: number;
    invite?: string | null;
    boost_count?: number;
    boost_tier?: BoostTier;
}

function extractRows<T>(res: unknown): T[] {
    if (Array.isArray(res)) return res as T[];
    return ((res as { rows?: T[] }).rows ?? []) as T[];
}

export interface LeaderboardResult {
    category: LeaderboardCategory;
    entries: LeaderboardEntry[];
    self: LeaderboardEntry | null;
}

function assignCompetitionRanks(entries: LeaderboardEntry[]): LeaderboardEntry[] {
    let prevCount: number | null = null;
    let prevRank = 0;
    return entries.map((entry, idx) => {
        const rank = prevCount !== null && entry.count === prevCount ? prevRank : idx + 1;
        prevCount = entry.count;
        prevRank = rank;
        return { ...entry, rank };
    });
}

export async function getLeaderboard(
    category: LeaderboardCategory,
    opts: { limit?: number; selfId?: bigint | null } = {}
): Promise<LeaderboardResult> {
    const limit = Math.min(Math.max(opts.limit ?? 15, 1), 100);

    if (category === "collections") {
        const rows = await db
            .select({
                id: duser.id,
                public: duser.public,
                c: sql<number>`count(${egg.id})::int`
            })
            .from(duser)
            .leftJoin(userCollectedEggs, eq(userCollectedEggs.userId, duser.id))
            .leftJoin(egg, and(eq(egg.id, userCollectedEggs.eggId), eq(egg.pendingScan, false)))
            .groupBy(duser.id, duser.public)
            .orderBy(sql`count(${egg.id}) DESC`, duser.id)
            .limit(limit);

        const entries: LeaderboardEntry[] = assignCompetitionRanks(
            rows.map((row, idx) => ({
                id: row.id.toString(),
                count: Number(row.c),
                rank: idx + 1,
                public: row.public
            }))
        );

        let self: LeaderboardEntry | null = null;
        if (opts.selfId !== undefined && opts.selfId !== null) {
            const [selfRow] = await db
                .select({
                    id: duser.id,
                    public: duser.public,
                    c: sql<number>`count(${egg.id})::int`
                })
                .from(duser)
                .leftJoin(userCollectedEggs, eq(userCollectedEggs.userId, duser.id))
                .leftJoin(egg, and(eq(egg.id, userCollectedEggs.eggId), eq(egg.pendingScan, false)))
                .where(eq(duser.id, opts.selfId))
                .groupBy(duser.id, duser.public);

            const selfCount = Number(selfRow?.c ?? 0);
            const [higherRow] = await db
                .select({
                    higher: sql<number>`count(*)::int`
                })
                .from(
                    db
                        .select({
                            uid: duser.id,
                            c: sql<number>`count(${egg.id})::int`
                        })
                        .from(duser)
                        .leftJoin(userCollectedEggs, eq(userCollectedEggs.userId, duser.id))
                        .leftJoin(
                            egg,
                            and(eq(egg.id, userCollectedEggs.eggId), eq(egg.pendingScan, false))
                        )
                        .groupBy(duser.id)
                        .having(sql`count(${egg.id}) > ${selfCount}`)
                        .as("higher_users")
                );

            self = {
                id: opts.selfId.toString(),
                count: selfCount,
                rank: Number(higherRow?.higher ?? 0) + 1,
                public: selfRow?.public ?? true
            };
        }

        return { category, entries, self };
    }

    if (category === "creations") {
        const rows = await db
            .select({
                id: duser.id,
                public: duser.public,
                c: sql<number>`count(${egg.id})::int`
            })
            .from(duser)
            .leftJoin(egg, and(eq(egg.creatorId, duser.id), eq(egg.pendingScan, false)))
            .groupBy(duser.id, duser.public)
            .orderBy(sql`count(${egg.id}) DESC`, duser.id)
            .limit(limit);

        const entries: LeaderboardEntry[] = assignCompetitionRanks(
            rows.map((row, idx) => ({
                id: row.id.toString(),
                count: Number(row.c),
                rank: idx + 1,
                public: row.public
            }))
        );

        let self: LeaderboardEntry | null = null;
        if (opts.selfId !== undefined && opts.selfId !== null) {
            const [selfRow] = await db
                .select({
                    id: duser.id,
                    public: duser.public,
                    c: sql<number>`count(${egg.id})::int`
                })
                .from(duser)
                .leftJoin(egg, and(eq(egg.creatorId, duser.id), eq(egg.pendingScan, false)))
                .where(eq(duser.id, opts.selfId))
                .groupBy(duser.id, duser.public);

            const selfCount = Number(selfRow?.c ?? 0);
            const [higherRow] = await db.select({ higher: sql<number>`count(*)::int` }).from(
                db
                    .select({
                        uid: duser.id,
                        c: sql<number>`count(${egg.id})::int`
                    })
                    .from(duser)
                    .leftJoin(egg, and(eq(egg.creatorId, duser.id), eq(egg.pendingScan, false)))
                    .groupBy(duser.id)
                    .having(sql`count(${egg.id}) > ${selfCount}`)
                    .as("higher_creators")
            );

            self = {
                id: opts.selfId.toString(),
                count: selfCount,
                rank: Number(higherRow?.higher ?? 0) + 1,
                public: selfRow?.public ?? true
            };
        }

        return { category, entries, self };
    }

    if (category === "battles") {
        const rows = await db
            .select({
                id: egg.id,
                creatorId: egg.creatorId,
                creatorPublic: duser.public,
                c: sql<number>`count(${battle.id})::int`
            })
            .from(egg)
            .leftJoin(duser, eq(duser.id, egg.creatorId))
            .leftJoin(battle, eq(battle.winnerId, egg.id))
            .where(and(eq(egg.pendingScan, false), eq(egg.secret, false)))
            .groupBy(egg.id, egg.creatorId, duser.public)
            .orderBy(sql`count(${battle.id}) DESC`, egg.id)
            .limit(limit);

        const entries: LeaderboardEntry[] = assignCompetitionRanks(
            rows.map((row, idx) => ({
                id: row.id.toString(),
                count: Number(row.c),
                rank: idx + 1,
                creator_id: row.creatorId !== null ? row.creatorId.toString() : null,
                creator_public: row.creatorPublic ?? true
            }))
        );

        return { category, entries, self: null };
    }

    if (category === "votes") {
        const rows = await db
            .select({
                id: egg.id,
                creatorId: egg.creatorId,
                creatorPublic: duser.public,
                score: egg.voteScore
            })
            .from(egg)
            .leftJoin(duser, eq(duser.id, egg.creatorId))
            .where(and(eq(egg.pendingScan, false), eq(egg.secret, false)))
            .orderBy(sql`${egg.voteScore} DESC`, egg.id)
            .limit(limit);

        const entries: LeaderboardEntry[] = assignCompetitionRanks(
            rows.map((row, idx) => ({
                id: row.id.toString(),
                count: Number(row.score),
                rank: idx + 1,
                creator_id: row.creatorId !== null ? row.creatorId.toString() : null,
                creator_public: row.creatorPublic ?? true
            }))
        );

        return { category, entries, self: null };
    }

    if (category === "server_creations") {
        const res = await db.execute(sql`
            WITH egg_agg AS (
                SELECT origin_id AS guild_id, count(*)::int AS egg_count
                FROM egg
                WHERE pending_scan = false AND origin_id IS NOT NULL
                GROUP BY origin_id
            ),
            col_agg AS (
                SELECT e.origin_id AS guild_id, count(*)::int AS collections_count
                FROM user_collected_eggs uce
                INNER JOIN egg e ON e.id = uce.egg_id AND e.pending_scan = false
                WHERE e.origin_id IS NOT NULL
                GROUP BY e.origin_id
            )
            SELECT
                g.id::text AS id,
                g.invite AS invite,
                ea.egg_count::int AS egg_count,
                COALESCE(ca.collections_count, 0)::int AS collections_count
            FROM guild g
            INNER JOIN egg_agg ea ON ea.guild_id = g.id
            LEFT JOIN col_agg ca ON ca.guild_id = g.id
            WHERE g.invite IS NOT NULL AND g.invite ~ '^https://(discord\\.gg|discord\\.com/invite|discordapp\\.com/invite)/'
            ORDER BY ea.egg_count DESC, COALESCE(ca.collections_count, 0) DESC, g.id ASC
            LIMIT ${Math.min(limit + 20, 200)}
        `);

        const validRows = extractRows<{
            id: string;
            invite: string | null;
            egg_count: number | string;
            collections_count: number | string;
        }>(res)
            .filter((row) => Boolean(row.invite && isValidDiscordInviteUrl(row.invite)))
            .slice(0, limit);

        const boostCounts = await getActiveBoostCountsByGuild();
        const entries: LeaderboardEntry[] = assignCompetitionRanks(
            validRows.map((row, idx) => {
                const id = String(row.id);
                const boostCount = boostCounts.get(id) ?? 0;
                return {
                    id,
                    count: Number(row.egg_count),
                    rank: idx + 1,
                    egg_count: Number(row.egg_count),
                    collections_count: Number(row.collections_count),
                    invite: row.invite,
                    boost_count: boostCount,
                    boost_tier: computeBoostTier(boostCount)
                };
            })
        );

        let self: LeaderboardEntry | null = null;
        if (opts.selfId !== undefined && opts.selfId !== null) {
            const selfRes = await db.execute(sql`
                WITH egg_agg AS (
                    SELECT origin_id AS guild_id, count(*)::int AS egg_count
                    FROM egg
                    WHERE pending_scan = false AND origin_id IS NOT NULL
                    GROUP BY origin_id
                ),
                col_agg AS (
                    SELECT e.origin_id AS guild_id, count(*)::int AS collections_count
                    FROM user_collected_eggs uce
                    INNER JOIN egg e ON e.id = uce.egg_id AND e.pending_scan = false
                    WHERE e.origin_id IS NOT NULL
                    GROUP BY e.origin_id
                )
                SELECT
                    g.id::text AS id,
                    g.invite AS invite,
                    ea.egg_count::int AS egg_count,
                    COALESCE(ca.collections_count, 0)::int AS collections_count
                FROM guild g
                INNER JOIN egg_agg ea ON ea.guild_id = g.id
                LEFT JOIN col_agg ca ON ca.guild_id = g.id
                WHERE g.id = ${opts.selfId}
                    AND g.invite IS NOT NULL AND g.invite ~ '^https://(discord\\.gg|discord\\.com/invite|discordapp\\.com/invite)/'
            `);
            const selfRow = extractRows<{
                id: string;
                invite: string | null;
                egg_count: number | string;
                collections_count: number | string;
            }>(selfRes)[0];

            if (selfRow?.invite && isValidDiscordInviteUrl(selfRow.invite)) {
                const selfCount = Number(selfRow.egg_count);
                const rankRes = await db.execute(sql`
                    WITH egg_agg AS (
                        SELECT origin_id AS guild_id, count(*)::int AS egg_count
                        FROM egg
                        WHERE pending_scan = false AND origin_id IS NOT NULL
                        GROUP BY origin_id
                    )
                    SELECT (count(*) + 1)::int AS rank
                    FROM guild g
                    INNER JOIN egg_agg ea ON ea.guild_id = g.id
                    WHERE g.invite IS NOT NULL AND g.invite ~ '^https://(discord\\.gg|discord\\.com/invite|discordapp\\.com/invite)/'
                        AND ea.egg_count > ${selfCount}
                `);
                const rankRow = extractRows<{ rank: number | string }>(rankRes)[0];
                const id = String(selfRow.id);
                const boostCount = boostCounts.get(id) ?? 0;
                self = {
                    id,
                    count: selfCount,
                    rank: Number(rankRow?.rank ?? 1),
                    egg_count: Number(selfRow.egg_count),
                    collections_count: Number(selfRow.collections_count),
                    invite: selfRow.invite,
                    boost_count: boostCount,
                    boost_tier: computeBoostTier(boostCount)
                };
            }
        }

        return { category, entries, self };
    }

    if (category === "server_collections") {
        const res = await db.execute(sql`
            WITH col_in_agg AS (
                SELECT uce.guild_id AS guild_id, count(*)::int AS collected_count
                FROM user_collected_eggs uce
                INNER JOIN egg e ON e.id = uce.egg_id AND e.pending_scan = false
                WHERE uce.guild_id IS NOT NULL
                GROUP BY uce.guild_id
            )
            SELECT
                g.id::text AS id,
                g.invite AS invite,
                cia.collected_count::int AS collected_count
            FROM guild g
            INNER JOIN col_in_agg cia ON cia.guild_id = g.id
            WHERE g.invite IS NOT NULL AND g.invite ~ '^https://(discord\\.gg|discord\\.com/invite|discordapp\\.com/invite)/'
            ORDER BY cia.collected_count DESC, g.id ASC
            LIMIT ${Math.min(limit + 20, 200)}
        `);

        const validRows = extractRows<{
            id: string;
            invite: string | null;
            collected_count: number | string;
        }>(res)
            .filter((row) => Boolean(row.invite && isValidDiscordInviteUrl(row.invite)))
            .slice(0, limit);

        const boostCounts = await getActiveBoostCountsByGuild();
        const entries: LeaderboardEntry[] = assignCompetitionRanks(
            validRows.map((row, idx) => {
                const id = String(row.id);
                const boostCount = boostCounts.get(id) ?? 0;
                return {
                    id,
                    count: Number(row.collected_count),
                    rank: idx + 1,
                    invite: row.invite,
                    boost_count: boostCount,
                    boost_tier: computeBoostTier(boostCount)
                };
            })
        );

        let self: LeaderboardEntry | null = null;
        if (opts.selfId !== undefined && opts.selfId !== null) {
            const selfRes = await db.execute(sql`
                WITH col_in_agg AS (
                    SELECT uce.guild_id AS guild_id, count(*)::int AS collected_count
                    FROM user_collected_eggs uce
                    INNER JOIN egg e ON e.id = uce.egg_id AND e.pending_scan = false
                    WHERE uce.guild_id IS NOT NULL
                    GROUP BY uce.guild_id
                )
                SELECT
                    g.id::text AS id,
                    g.invite AS invite,
                    cia.collected_count::int AS collected_count
                FROM guild g
                INNER JOIN col_in_agg cia ON cia.guild_id = g.id
                WHERE g.id = ${opts.selfId}
                    AND g.invite IS NOT NULL AND g.invite ~ '^https://(discord\\.gg|discord\\.com/invite|discordapp\\.com/invite)/'
            `);
            const selfRow = extractRows<{
                id: string;
                invite: string | null;
                collected_count: number | string;
            }>(selfRes)[0];

            if (selfRow?.invite && isValidDiscordInviteUrl(selfRow.invite)) {
                const selfCount = Number(selfRow.collected_count);
                const rankRes = await db.execute(sql`
                    WITH col_in_agg AS (
                        SELECT uce.guild_id AS guild_id, count(*)::int AS collected_count
                        FROM user_collected_eggs uce
                        INNER JOIN egg e ON e.id = uce.egg_id AND e.pending_scan = false
                        WHERE uce.guild_id IS NOT NULL
                        GROUP BY uce.guild_id
                    )
                    SELECT (count(*) + 1)::int AS rank
                    FROM guild g
                    INNER JOIN col_in_agg cia ON cia.guild_id = g.id
                    WHERE g.invite IS NOT NULL AND g.invite ~ '^https://(discord\\.gg|discord\\.com/invite|discordapp\\.com/invite)/'
                        AND cia.collected_count > ${selfCount}
                `);
                const rankRow = extractRows<{ rank: number | string }>(rankRes)[0];
                const id = String(selfRow.id);
                const boostCount = boostCounts.get(id) ?? 0;
                self = {
                    id,
                    count: selfCount,
                    rank: Number(rankRow?.rank ?? 1),
                    invite: selfRow.invite,
                    boost_count: boostCount,
                    boost_tier: computeBoostTier(boostCount)
                };
            }
        }

        return { category, entries, self };
    }

    if (category === "servers") {
        const res = await db.execute(sql`
            WITH col_agg AS (
                SELECT e.origin_id AS guild_id, count(*)::int AS collections_count
                FROM user_collected_eggs uce
                INNER JOIN egg e ON e.id = uce.egg_id AND e.pending_scan = false
                WHERE e.origin_id IS NOT NULL
                GROUP BY e.origin_id
            ),
            egg_agg AS (
                SELECT origin_id AS guild_id, count(*)::int AS egg_count
                FROM egg
                WHERE pending_scan = false AND origin_id IS NOT NULL
                GROUP BY origin_id
            )
            SELECT
                g.id::text AS id,
                g.invite AS invite,
                ca.collections_count::int AS collections_count,
                COALESCE(ea.egg_count, 0)::int AS egg_count
            FROM guild g
            INNER JOIN col_agg ca ON ca.guild_id = g.id
            LEFT JOIN egg_agg ea ON ea.guild_id = g.id
            WHERE g.invite IS NOT NULL AND g.invite ~ '^https://(discord\\.gg|discord\\.com/invite|discordapp\\.com/invite)/'
            ORDER BY ca.collections_count DESC, COALESCE(ea.egg_count, 0) DESC, g.id ASC
            LIMIT ${Math.min(limit + 20, 200)}
        `);

        const validRows = extractRows<{
            id: string;
            invite: string | null;
            collections_count: number | string;
            egg_count: number | string;
        }>(res)
            .filter((row) => Boolean(row.invite && isValidDiscordInviteUrl(row.invite)))
            .slice(0, limit);

        const boostCounts = await getActiveBoostCountsByGuild();
        const entries: LeaderboardEntry[] = assignCompetitionRanks(
            validRows.map((row, idx) => {
                const id = String(row.id);
                const boostCount = boostCounts.get(id) ?? 0;
                return {
                    id,
                    count: Number(row.collections_count),
                    rank: idx + 1,
                    egg_count: Number(row.egg_count),
                    collections_count: Number(row.collections_count),
                    invite: row.invite,
                    boost_count: boostCount,
                    boost_tier: computeBoostTier(boostCount)
                };
            })
        );

        let self: LeaderboardEntry | null = null;
        if (opts.selfId !== undefined && opts.selfId !== null) {
            const selfRes = await db.execute(sql`
                WITH col_agg AS (
                    SELECT e.origin_id AS guild_id, count(*)::int AS collections_count
                    FROM user_collected_eggs uce
                    INNER JOIN egg e ON e.id = uce.egg_id AND e.pending_scan = false
                    WHERE e.origin_id IS NOT NULL
                    GROUP BY e.origin_id
                ),
                egg_agg AS (
                    SELECT origin_id AS guild_id, count(*)::int AS egg_count
                    FROM egg
                    WHERE pending_scan = false AND origin_id IS NOT NULL
                    GROUP BY origin_id
                )
                SELECT
                    g.id::text AS id,
                    g.invite AS invite,
                    ca.collections_count::int AS collections_count,
                    COALESCE(ea.egg_count, 0)::int AS egg_count
                FROM guild g
                INNER JOIN col_agg ca ON ca.guild_id = g.id
                LEFT JOIN egg_agg ea ON ea.guild_id = g.id
                WHERE g.id = ${opts.selfId}
                    AND g.invite IS NOT NULL AND g.invite ~ '^https://(discord\\.gg|discord\\.com/invite|discordapp\\.com/invite)/'
            `);
            const selfRow = extractRows<{
                id: string;
                invite: string | null;
                collections_count: number | string;
                egg_count: number | string;
            }>(selfRes)[0];

            if (selfRow?.invite && isValidDiscordInviteUrl(selfRow.invite)) {
                const selfCount = Number(selfRow.collections_count);
                const rankRes = await db.execute(sql`
                    WITH col_agg AS (
                        SELECT e.origin_id AS guild_id, count(*)::int AS collections_count
                        FROM user_collected_eggs uce
                        INNER JOIN egg e ON e.id = uce.egg_id AND e.pending_scan = false
                        WHERE e.origin_id IS NOT NULL
                        GROUP BY e.origin_id
                    )
                    SELECT (count(*) + 1)::int AS rank
                    FROM guild g
                    INNER JOIN col_agg ca ON ca.guild_id = g.id
                    WHERE g.invite IS NOT NULL AND g.invite ~ '^https://(discord\\.gg|discord\\.com/invite|discordapp\\.com/invite)/'
                        AND ca.collections_count > ${selfCount}
                `);
                const rankRow = extractRows<{ rank: number | string }>(rankRes)[0];
                const id = String(selfRow.id);
                const boostCount = boostCounts.get(id) ?? 0;
                self = {
                    id,
                    count: selfCount,
                    rank: Number(rankRow?.rank ?? 1),
                    egg_count: Number(selfRow.egg_count),
                    collections_count: Number(selfRow.collections_count),
                    invite: selfRow.invite,
                    boost_count: boostCount,
                    boost_tier: computeBoostTier(boostCount)
                };
            }
        }

        return { category, entries, self };
    }

    // battlers
    const rows = await db
        .select({
            id: duser.id,
            public: duser.public,
            c: sql<number>`count(${battle.id})::int`
        })
        .from(duser)
        .leftJoin(battle, and(eq(battle.winnerUserId, duser.id), isNotNull(battle.winnerUserId)))
        .groupBy(duser.id, duser.public)
        .orderBy(sql`count(${battle.id}) DESC`, duser.id)
        .limit(limit);

    const entries: LeaderboardEntry[] = assignCompetitionRanks(
        rows.map((row, idx) => ({
            id: row.id.toString(),
            count: Number(row.c),
            rank: idx + 1,
            public: row.public
        }))
    );

    let self: LeaderboardEntry | null = null;
    if (opts.selfId !== undefined && opts.selfId !== null) {
        const [selfRow] = await db
            .select({
                id: duser.id,
                public: duser.public,
                c: sql<number>`count(${battle.id})::int`
            })
            .from(duser)
            .leftJoin(
                battle,
                and(eq(battle.winnerUserId, duser.id), isNotNull(battle.winnerUserId))
            )
            .where(eq(duser.id, opts.selfId))
            .groupBy(duser.id, duser.public);

        const selfCount = Number(selfRow?.c ?? 0);
        const [higherRow] = await db.select({ higher: sql<number>`count(*)::int` }).from(
            db
                .select({
                    uid: duser.id,
                    c: sql<number>`count(${battle.id})::int`
                })
                .from(duser)
                .leftJoin(
                    battle,
                    and(eq(battle.winnerUserId, duser.id), isNotNull(battle.winnerUserId))
                )
                .groupBy(duser.id)
                .having(sql`count(${battle.id}) > ${selfCount}`)
                .as("higher_battlers")
        );

        self = {
            id: opts.selfId.toString(),
            count: selfCount,
            rank: Number(higherRow?.higher ?? 0) + 1,
            public: selfRow?.public ?? true
        };
    }

    return { category, entries, self };
}
