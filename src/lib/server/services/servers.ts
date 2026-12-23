import { eq, sql } from "drizzle-orm";

import { isValidDiscordInviteUrl } from "$lib/server/api/http";
import { computeBoostTier, type BoostTier } from "$lib/server/boosts";
import { db } from "$lib/server/db";
import { guild } from "$lib/server/db/bot-schema";
import { langBase } from "$lib/server/languages";
import {
    createJoinClickDeduper,
    isPublicDiscoverableGuild,
    type ServerDirectorySort
} from "$lib/server/servers";
import { getActiveBoostCountsByGuild } from "$lib/server/services/boosts";
import { isCrawlerUserAgent } from "$lib/web-app";

export interface PublicServerEntry {
    id: string;
    lang: string;
    description: string | null;
    invite: string;
    egg_count: number;
    eggboard_count: number;
    collections_count: number;
    total_vote_score: number;
    battle_wins_count: number;
    join_clicks: number;
    latest_egg_at: string | null;
    boost_count?: number;
    boost_tier?: BoostTier;
}

export interface GuildReachStats {
    guild_id: string;
    is_public: boolean;
    egg_count: number;
    secret_egg_count: number;
    eggboard_count: number;
    collections_count: number;
    unique_collectors: number;
    total_vote_score: number;
    battle_wins_count: number;
    join_clicks: number;
    public_rank: number | null;
}

function extractRows<T>(res: unknown): T[] {
    if (Array.isArray(res)) return res as T[];
    return ((res as { rows?: T[] }).rows ?? []) as T[];
}

interface RawServerRow {
    id: string;
    lang: string;
    description: string | null;
    invite: string;
    join_clicks: number | string;
    egg_count: number | string;
    eggboard_count: number | string;
    collections_count: number | string;
    total_vote_score: number | string;
    battle_wins_count: number | string;
    latest_egg_at: string | Date | null;
}

function serializeServerRow(row: RawServerRow): PublicServerEntry {
    return {
        id: String(row.id),
        lang: row.lang || "en",
        description: row.description ?? null,
        invite: row.invite,
        egg_count: Number(row.egg_count ?? 0),
        eggboard_count: Number(row.eggboard_count ?? 0),
        collections_count: Number(row.collections_count ?? 0),
        total_vote_score: Number(row.total_vote_score ?? 0),
        battle_wins_count: Number(row.battle_wins_count ?? 0),
        join_clicks: Number(row.join_clicks ?? 0),
        latest_egg_at:
            row.latest_egg_at instanceof Date
                ? row.latest_egg_at.toISOString()
                : (row.latest_egg_at ?? null)
    };
}

function sortSql(sort: ServerDirectorySort) {
    switch (sort) {
        case "collections":
            return sql`COALESCE(ca.collections_count, 0) DESC, ea.egg_count DESC, g.id ASC`;
        case "votes":
            return sql`COALESCE(ea.total_vote_score, 0) DESC, ea.egg_count DESC, g.id ASC`;
        case "newest":
            return sql`ea.latest_egg_at DESC NULLS LAST, ea.egg_count DESC, g.id ASC`;
        case "eggs":
        default:
            return sql`ea.egg_count DESC, COALESCE(ca.collections_count, 0) DESC, g.id ASC`;
    }
}

export async function listPublicServers(opts: {
    lang?: string | null;
    sort?: ServerDirectorySort;
    limit?: number;
    offset?: number;
}): Promise<{ servers: PublicServerEntry[]; total: number }> {
    const limit = Math.min(Math.max(opts.limit ?? 18, 1), 500);
    const offset = Math.max(opts.offset ?? 0, 0);
    const langFilter = opts.lang?.trim() ? langBase(opts.lang.trim()) : null;
    const orderClause = sortSql(opts.sort ?? "eggs");
    const langCondition = langFilter
        ? sql`AND lower(split_part(g.lang, '-', 1)) = ${langFilter}`
        : sql``;

    const [countRes, rowsRes] = await Promise.all([
        db.execute(sql`
            WITH egg_agg AS (
                SELECT origin_id AS guild_id, count(*)::int AS egg_count
                FROM egg
                WHERE pending_scan = false AND origin_id IS NOT NULL
                GROUP BY origin_id
            )
            SELECT count(*)::int AS total
            FROM guild g
            INNER JOIN egg_agg ea ON ea.guild_id = g.id
            WHERE g.invite IS NOT NULL AND g.invite ~ '^https://(discord\\.gg|discord\\.com/invite|discordapp\\.com/invite)/'
            ${langCondition}
        `),
        db.execute(sql`
            WITH egg_agg AS (
                SELECT
                    origin_id AS guild_id,
                    count(*)::int AS egg_count,
                    count(*) FILTER (WHERE eggboard = true)::int AS eggboard_count,
                    COALESCE(sum(vote_score), 0)::int AS total_vote_score,
                    max(created_at) AS latest_egg_at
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
            ),
            win_agg AS (
                SELECT e.origin_id AS guild_id, count(*)::int AS battle_wins_count
                FROM battle b
                INNER JOIN egg e ON e.id = b.winner_id AND e.pending_scan = false
                WHERE e.origin_id IS NOT NULL
                GROUP BY e.origin_id
            )
            SELECT
                g.id::text AS id,
                g.lang AS lang,
                g.description AS description,
                g.invite AS invite,
                g.join_clicks::int AS join_clicks,
                ea.egg_count::int AS egg_count,
                ea.eggboard_count::int AS eggboard_count,
                COALESCE(ca.collections_count, 0)::int AS collections_count,
                ea.total_vote_score::int AS total_vote_score,
                COALESCE(wa.battle_wins_count, 0)::int AS battle_wins_count,
                ea.latest_egg_at AS latest_egg_at
            FROM guild g
            INNER JOIN egg_agg ea ON ea.guild_id = g.id
            LEFT JOIN col_agg ca ON ca.guild_id = g.id
            LEFT JOIN win_agg wa ON wa.guild_id = g.id
            WHERE g.invite IS NOT NULL AND g.invite ~ '^https://(discord\\.gg|discord\\.com/invite|discordapp\\.com/invite)/'
            ${langCondition}
            ORDER BY ${orderClause}
            LIMIT ${limit}
            OFFSET ${offset}
        `)
    ]);

    const totalRow = extractRows<{ total: number | string }>(countRes)[0];
    const boostCounts = await getActiveBoostCountsByGuild();
    const servers = extractRows<RawServerRow>(rowsRes)
        .filter((row) => isValidDiscordInviteUrl(row.invite))
        .map((row) => {
            const base = serializeServerRow(row);
            const boostCount = boostCounts.get(base.id) ?? 0;
            return {
                ...base,
                boost_count: boostCount,
                boost_tier: computeBoostTier(boostCount)
            };
        });

    return {
        servers,
        total: Number(totalRow?.total ?? 0)
    };
}

async function computePublicGuildRank(eggCount: number): Promise<number> {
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
            AND ea.egg_count > ${eggCount}
    `);
    const row = extractRows<{ rank: number | string }>(rankRes)[0];
    return Number(row?.rank ?? 1);
}

export async function getPublicServerShowcase(
    guildId: bigint
): Promise<(PublicServerEntry & { public_rank: number | null }) | null> {
    const res = await db.execute(sql`
        WITH egg_agg AS (
            SELECT
                origin_id AS guild_id,
                count(*)::int AS egg_count,
                count(*) FILTER (WHERE eggboard = true)::int AS eggboard_count,
                COALESCE(sum(vote_score), 0)::int AS total_vote_score,
                max(created_at) AS latest_egg_at
            FROM egg
            WHERE pending_scan = false AND origin_id = ${guildId}
            GROUP BY origin_id
        ),
        col_agg AS (
            SELECT e.origin_id AS guild_id, count(*)::int AS collections_count
            FROM user_collected_eggs uce
            INNER JOIN egg e ON e.id = uce.egg_id AND e.pending_scan = false
            WHERE e.origin_id = ${guildId}
            GROUP BY e.origin_id
        ),
        win_agg AS (
            SELECT e.origin_id AS guild_id, count(*)::int AS battle_wins_count
            FROM battle b
            INNER JOIN egg e ON e.id = b.winner_id AND e.pending_scan = false
            WHERE e.origin_id = ${guildId}
            GROUP BY e.origin_id
        )
        SELECT
            g.id::text AS id,
            g.lang AS lang,
            g.description AS description,
            g.invite AS invite,
            g.join_clicks::int AS join_clicks,
            COALESCE(ea.egg_count, 0)::int AS egg_count,
            COALESCE(ea.eggboard_count, 0)::int AS eggboard_count,
            COALESCE(ca.collections_count, 0)::int AS collections_count,
            COALESCE(ea.total_vote_score, 0)::int AS total_vote_score,
            COALESCE(wa.battle_wins_count, 0)::int AS battle_wins_count,
            ea.latest_egg_at AS latest_egg_at
        FROM guild g
        LEFT JOIN egg_agg ea ON ea.guild_id = g.id
        LEFT JOIN col_agg ca ON ca.guild_id = g.id
        LEFT JOIN win_agg wa ON wa.guild_id = g.id
        WHERE g.id = ${guildId}
        LIMIT 1
    `);

    const row = extractRows<RawServerRow>(res)[0];
    if (!row) return null;

    const eggCount = Number(row.egg_count ?? 0);
    if (!isPublicDiscoverableGuild(row.invite, eggCount)) {
        return null;
    }

    const [publicRank, boostCounts] = await Promise.all([
        computePublicGuildRank(eggCount),
        getActiveBoostCountsByGuild()
    ]);
    const base = serializeServerRow(row);
    const boostCount = boostCounts.get(base.id) ?? 0;
    return {
        ...base,
        boost_count: boostCount,
        boost_tier: computeBoostTier(boostCount),
        public_rank: publicRank
    };
}

export async function getGuildReachStats(guildId: bigint): Promise<GuildReachStats> {
    const [[guildRow], eggRes, colRes, winRes] = await Promise.all([
        db
            .select({ invite: guild.invite, joinClicks: guild.joinClicks })
            .from(guild)
            .where(eq(guild.id, guildId))
            .limit(1),
        db.execute(sql`
            SELECT
                count(*)::int AS egg_count,
                count(*) FILTER (WHERE secret = true)::int AS secret_egg_count,
                count(*) FILTER (WHERE eggboard = true)::int AS eggboard_count,
                COALESCE(sum(vote_score), 0)::int AS total_vote_score
            FROM egg
            WHERE pending_scan = false AND origin_id = ${guildId}
        `),
        db.execute(sql`
            SELECT
                count(*)::int AS collections_count,
                count(DISTINCT uce.user_id)::int AS unique_collectors
            FROM user_collected_eggs uce
            INNER JOIN egg e ON e.id = uce.egg_id AND e.pending_scan = false
            WHERE e.origin_id = ${guildId}
        `),
        db.execute(sql`
            SELECT count(*)::int AS battle_wins_count
            FROM battle b
            INNER JOIN egg e ON e.id = b.winner_id AND e.pending_scan = false
            WHERE e.origin_id = ${guildId}
        `)
    ]);

    const eggRow = extractRows<{
        egg_count: number | string;
        secret_egg_count: number | string;
        eggboard_count: number | string;
        total_vote_score: number | string;
    }>(eggRes)[0];
    const colRow = extractRows<{
        collections_count: number | string;
        unique_collectors: number | string;
    }>(colRes)[0];
    const winRow = extractRows<{ battle_wins_count: number | string }>(winRes)[0];

    const eggCount = Number(eggRow?.egg_count ?? 0);
    const isPublic = isPublicDiscoverableGuild(guildRow?.invite, eggCount);
    const publicRank = isPublic ? await computePublicGuildRank(eggCount) : null;

    return {
        guild_id: guildId.toString(),
        is_public: isPublic,
        egg_count: eggCount,
        secret_egg_count: Number(eggRow?.secret_egg_count ?? 0),
        eggboard_count: Number(eggRow?.eggboard_count ?? 0),
        collections_count: Number(colRow?.collections_count ?? 0),
        unique_collectors: Number(colRow?.unique_collectors ?? 0),
        total_vote_score: Number(eggRow?.total_vote_score ?? 0),
        battle_wins_count: Number(winRow?.battle_wins_count ?? 0),
        join_clicks: Number(guildRow?.joinClicks ?? 0),
        public_rank: publicRank
    };
}

const joinClickDeduper = createJoinClickDeduper();

export async function resolveAndCountGuildJoin(
    guildId: bigint,
    opts: { ip?: string | null; userAgent?: string | null }
): Promise<string | null> {
    const res = await db.execute(sql`
        SELECT g.invite AS invite, count(e.id)::int AS egg_count
        FROM guild g
        LEFT JOIN egg e ON e.origin_id = g.id AND e.pending_scan = false
        WHERE g.id = ${guildId}
        GROUP BY g.id, g.invite
        LIMIT 1
    `);
    const row = extractRows<{ invite: string | null; egg_count: number | string }>(res)[0];

    if (
        !row?.invite ||
        !isValidDiscordInviteUrl(row.invite) ||
        !isPublicDiscoverableGuild(row.invite, Number(row.egg_count ?? 0))
    ) {
        return null;
    }

    if (
        !isCrawlerUserAgent(opts.userAgent) &&
        joinClickDeduper.shouldCount(opts.ip || "anon", guildId.toString())
    ) {
        await db
            .update(guild)
            .set({ joinClicks: sql`${guild.joinClicks} + 1` })
            .where(eq(guild.id, guildId));
    }

    return row.invite;
}
