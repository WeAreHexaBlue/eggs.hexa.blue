import { and, eq, isNotNull, sql } from "drizzle-orm";

import { db } from "$lib/server/db";
import { battle, duser, egg, userCollectedEggs } from "$lib/server/db/bot-schema";

export type LeaderboardCategory = "collections" | "creations" | "battles" | "battlers" | "votes";

export interface LeaderboardEntry {
    id: string;
    count: number;
    rank: number;
    public?: boolean;
    creator_id?: string | null;
    creator_public?: boolean;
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
            .where(eq(egg.pendingScan, false))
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
