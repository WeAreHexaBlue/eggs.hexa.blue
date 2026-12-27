import { and, asc, count, desc, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";

import { ApiError, isValidDiscordInviteUrl } from "$lib/server/api/http";
import { mergeEntityLocalizations, type EntityLocalizationPatch } from "$lib/server/achievements";
import { computeBoostTier, type BoostTier } from "$lib/server/boosts";
import { db } from "$lib/server/db";
import { duser, egg, seasonalEvent, userCollectedEggs } from "$lib/server/db/bot-schema";
import {
    normalizeHexColor,
    parseEventDateBound,
    parseEventWindow,
    slugifyEventKey,
    type EventLocalizations,
    type SeasonalEventDefinition
} from "$lib/server/events";
import { getActiveBoostCountsByGuild } from "$lib/server/services/boosts";
import { hydrateEggs, type SerializedEgg } from "$lib/server/services/eggs";
import {
    getActiveEvents,
    getCachedEvents,
    getEventById,
    invalidateEventCache,
    serializeEvent
} from "$lib/server/services/event-cache";
import { normalizeTag } from "$lib/server/tags";

export { getActiveEvents, getCachedEvents, getEventById, invalidateEventCache };

function extractRows<T>(res: unknown): T[] {
    if (Array.isArray(res)) return res as T[];
    return ((res as { rows?: T[] }).rows ?? []) as T[];
}

function assignRanks<T>(
    items: T[],
    scoreOf: (item: T) => number | string
): Array<T & { rank: number }> {
    let prevScore: number | string | null = null;
    let prevRank = 0;
    return items.map((item, idx) => {
        const score = scoreOf(item);
        const rank = prevScore !== null && score === prevScore ? prevRank : idx + 1;
        prevScore = score;
        prevRank = rank;
        return { ...item, rank };
    });
}

export async function createEvent(input: {
    key?: string | null;
    name: string;
    emoji: string;
    tag: string;
    accent_color?: string | null;
    description?: string | null;
    localizations?: EntityLocalizationPatch;
    starts_at?: string | null;
    ends_at?: string | null;
    window?: string | null;
}): Promise<SeasonalEventDefinition> {
    const name = input.name.trim();
    if (!name || name.length > 100) {
        throw new ApiError(
            400,
            "invalid_event",
            "Event name must be between 1 and 100 characters."
        );
    }

    const emoji = input.emoji.trim();
    if (!emoji || emoji.length > 32) {
        throw new ApiError(
            400,
            "invalid_event",
            "Event emoji must be between 1 and 32 characters."
        );
    }

    const tag = normalizeTag(input.tag);
    if (!tag) {
        throw new ApiError(
            400,
            "invalid_tag",
            "Invalid event tag. Use lowercase letters, numbers, and hyphens (max 24 chars)."
        );
    }

    const accentColor = normalizeHexColor(input.accent_color);
    if (!accentColor) {
        throw new ApiError(
            400,
            "invalid_color",
            "Accent color must be a 6-digit hex color (e.g. #f59e0b)."
        );
    }

    const description = input.description?.trim() || null;
    if (description && description.length > 300) {
        throw new ApiError(
            400,
            "invalid_event",
            "Event description must be at most 300 characters."
        );
    }

    let startsAt: string | null;
    let endsAt: string | null;
    if (input.window?.trim()) {
        const parsed = parseEventWindow(input.window);
        if (!parsed) {
            throw new ApiError(
                400,
                "invalid_window",
                "Use a valid UTC window like '2026-12-20 to 2026-12-31' with end after start."
            );
        }
        startsAt = parsed.startsAt;
        endsAt = parsed.endsAt;
    } else {
        startsAt = parseEventDateBound(input.starts_at, "start");
        endsAt = parseEventDateBound(input.ends_at, "end");
        if (!startsAt || !endsAt || Date.parse(endsAt) <= Date.parse(startsAt)) {
            throw new ApiError(
                400,
                "invalid_window",
                "Event start and end must be valid UTC dates/timestamps with end after start."
            );
        }
    }

    let key: string;
    const rawKey = input.key?.trim().toLowerCase() ?? "";
    if (rawKey) {
        if (!/^[a-z0-9_]{1,64}$/.test(rawKey)) {
            throw new ApiError(
                400,
                "invalid_key",
                "Event key may only contain lowercase letters, numbers, and underscores (max 64)."
            );
        }
        const [existing] = await db
            .select({ id: seasonalEvent.id })
            .from(seasonalEvent)
            .where(eq(seasonalEvent.key, rawKey))
            .limit(1);
        if (existing) {
            throw new ApiError(409, "already_exists", `Event key "${rawKey}" already exists.`);
        }
        key = rawKey;
    } else {
        const base = slugifyEventKey(name, tag);
        const existingRows = await db.select({ key: seasonalEvent.key }).from(seasonalEvent);
        const taken = new Set(existingRows.map((r) => r.key));
        key = base;
        let suffix = 2;
        while (taken.has(key)) {
            const tail = `_${suffix}`;
            key = `${base.slice(0, 64 - tail.length)}${tail}`;
            suffix++;
        }
    }

    let localizations: EventLocalizations = {};
    if (input.localizations !== undefined) {
        try {
            localizations = mergeEntityLocalizations({}, input.localizations, {
                maxDescriptionLength: 300
            });
        } catch (err) {
            throw new ApiError(
                400,
                "invalid_localization",
                err instanceof Error ? err.message : "Invalid localizations."
            );
        }
    }

    let created: typeof seasonalEvent.$inferSelect;
    try {
        [created] = await db
            .insert(seasonalEvent)
            .values({
                key,
                name,
                emoji,
                accentColor,
                tag,
                description,
                localizations,
                startsAt,
                endsAt,
                createdAt: new Date().toISOString()
            })
            .returning();
    } catch (err) {
        const code =
            (err as { code?: unknown; cause?: { code?: unknown } })?.code ??
            (err as { cause?: { code?: unknown } })?.cause?.code;
        if (String(code) === "23505") {
            throw new ApiError(409, "already_exists", `Event key "${key}" already exists.`);
        }
        throw err;
    }

    invalidateEventCache();
    return serializeEvent(created);
}

export async function updateEvent(
    id: bigint,
    input: {
        name?: string;
        emoji?: string;
        tag?: string;
        accent_color?: string | null;
        description?: string | null;
        localizations?: EntityLocalizationPatch;
        starts_at?: string | null;
        ends_at?: string | null;
        window?: string | null;
    }
): Promise<SeasonalEventDefinition | null> {
    const [existing] = await db
        .select()
        .from(seasonalEvent)
        .where(eq(seasonalEvent.id, id))
        .limit(1);
    if (!existing) return null;

    const patch: Partial<typeof seasonalEvent.$inferInsert> = {};

    if (input.name !== undefined) {
        const name = input.name.trim();
        if (!name || name.length > 100) {
            throw new ApiError(
                400,
                "invalid_event",
                "Event name must be between 1 and 100 characters."
            );
        }
        patch.name = name;
    }

    if (input.emoji !== undefined) {
        const emoji = input.emoji.trim();
        if (!emoji || emoji.length > 32) {
            throw new ApiError(
                400,
                "invalid_event",
                "Event emoji must be between 1 and 32 characters."
            );
        }
        patch.emoji = emoji;
    }

    if (input.tag !== undefined) {
        const tag = normalizeTag(input.tag);
        if (!tag) {
            throw new ApiError(
                400,
                "invalid_tag",
                "Invalid event tag. Use lowercase letters, numbers, and hyphens (max 24 chars)."
            );
        }
        patch.tag = tag;
    }

    if (input.accent_color !== undefined) {
        const accentColor = normalizeHexColor(input.accent_color);
        if (!accentColor) {
            throw new ApiError(
                400,
                "invalid_color",
                "Accent color must be a 6-digit hex color (e.g. #f59e0b)."
            );
        }
        patch.accentColor = accentColor;
    }

    if (input.description !== undefined) {
        const description = input.description?.trim() || null;
        if (description && description.length > 300) {
            throw new ApiError(
                400,
                "invalid_event",
                "Event description must be at most 300 characters."
            );
        }
        patch.description = description;
    }

    if (input.window !== undefined && input.window?.trim()) {
        const parsed = parseEventWindow(input.window);
        if (!parsed) {
            throw new ApiError(
                400,
                "invalid_window",
                "Use a valid UTC window like '2026-12-20 to 2026-12-31' with end after start."
            );
        }
        patch.startsAt = parsed.startsAt;
        patch.endsAt = parsed.endsAt;
    } else if (input.starts_at !== undefined || input.ends_at !== undefined) {
        const nextStart =
            input.starts_at !== undefined
                ? parseEventDateBound(input.starts_at, "start")
                : existing.startsAt;
        const nextEnd =
            input.ends_at !== undefined
                ? parseEventDateBound(input.ends_at, "end")
                : existing.endsAt;
        if (!nextStart || !nextEnd || Date.parse(nextEnd) <= Date.parse(nextStart)) {
            throw new ApiError(
                400,
                "invalid_window",
                "Event start and end must be valid UTC dates/timestamps with end after start."
            );
        }
        if (input.starts_at !== undefined) patch.startsAt = nextStart;
        if (input.ends_at !== undefined) patch.endsAt = nextEnd;
    }

    if (input.localizations !== undefined) {
        try {
            patch.localizations = mergeEntityLocalizations(
                existing.localizations,
                input.localizations,
                { maxDescriptionLength: 300 }
            );
        } catch (err) {
            throw new ApiError(
                400,
                "invalid_localization",
                err instanceof Error ? err.message : "Invalid localizations."
            );
        }
    }

    if (Object.keys(patch).length === 0) {
        return serializeEvent(existing);
    }

    const [updated] = await db
        .update(seasonalEvent)
        .set(patch)
        .where(eq(seasonalEvent.id, id))
        .returning();

    invalidateEventCache();
    return serializeEvent(updated);
}

export async function deleteEvent(id: bigint): Promise<boolean> {
    const deleted = await db
        .delete(seasonalEvent)
        .where(eq(seasonalEvent.id, id))
        .returning({ id: seasonalEvent.id });
    if (deleted.length === 0) return false;
    invalidateEventCache();
    return true;
}

export interface EventLeaderboardCreator {
    rank: number;
    user_id: string | null;
    public: boolean;
    egg_count: number;
    total_votes: number;
}

export interface EventLeaderboardCollector {
    rank: number;
    user_id: string | null;
    public: boolean;
    collected_count: number;
}

export interface EventLeaderboardServer {
    rank: number;
    guild_id: string;
    collections_count: number;
    egg_count?: number;
    boost_count: number;
    boost_tier: BoostTier;
}

export interface EventLeaderboard {
    event: SeasonalEventDefinition;
    total_eggs: number;
    participant_count: number;
    top_creators: EventLeaderboardCreator[];
    top_collectors: EventLeaderboardCollector[];
    top_servers_collected_in: EventLeaderboardServer[];
    top_servers_origin_collected: EventLeaderboardServer[];
    top_eggs: SerializedEgg[];
}

export async function getEventLeaderboard(
    eventId: bigint,
    opts: { limit?: number; includeExplicit?: boolean; viewerUserId?: bigint | null } = {}
): Promise<EventLeaderboard | null> {
    const ev = await getEventById(eventId);
    if (!ev) return null;

    const creatorLimit = Math.min(Math.max(opts.limit ?? 10, 1), 25);
    const serverFetchLimit = Math.min(creatorLimit + 20, 100);
    const eggLimit = Math.min(Math.max(opts.limit ?? 12, 1), 24);

    const baseCond = and(
        eq(egg.pendingScan, false),
        sql`${egg.tags} @> ARRAY[${ev.tag}]::text[]`,
        gte(egg.createdAt, ev.starts_at),
        lte(egg.createdAt, ev.ends_at)
    );

    const topEggsCond = opts.includeExplicit
        ? and(baseCond, eq(egg.secret, false))
        : and(baseCond, eq(egg.secret, false), inArray(egg.rating, ["SAFE", "QUESTIONABLE"]));

    const [
        [summary],
        creatorRows,
        collectorRows,
        serverCollectedInRes,
        serverOriginRes,
        boostCounts,
        topEggRows
    ] = await Promise.all([
        db
            .select({
                totalEggs: count(),
                participants: sql<number>`count(distinct ${egg.creatorId})::int`
            })
            .from(egg)
            .where(baseCond),
        db
            .select({
                creatorId: egg.creatorId,
                isPublic: duser.public,
                eggCount: count(),
                totalVotes: sql<number>`coalesce(sum(${egg.voteScore}), 0)::int`
            })
            .from(egg)
            .innerJoin(duser, eq(duser.id, egg.creatorId))
            .where(and(baseCond, isNotNull(egg.creatorId)))
            .groupBy(egg.creatorId, duser.public)
            .orderBy(
                desc(count()),
                desc(sql`coalesce(sum(${egg.voteScore}), 0)`),
                asc(egg.creatorId)
            )
            .limit(creatorLimit),
        db
            .select({
                userId: userCollectedEggs.userId,
                isPublic: duser.public,
                collectedCount: count()
            })
            .from(userCollectedEggs)
            .innerJoin(egg, eq(egg.id, userCollectedEggs.eggId))
            .innerJoin(duser, eq(duser.id, userCollectedEggs.userId))
            .where(baseCond)
            .groupBy(userCollectedEggs.userId, duser.public)
            .orderBy(desc(count()), asc(userCollectedEggs.userId))
            .limit(creatorLimit),
        db.execute(sql`
            WITH hunt_col_in AS (
                SELECT uce.guild_id AS guild_id, count(*)::int AS collections_count
                FROM user_collected_eggs uce
                INNER JOIN egg e ON e.id = uce.egg_id
                WHERE uce.guild_id IS NOT NULL
                    AND e.pending_scan = false
                    AND e.tags @> ARRAY[${ev.tag}]::text[]
                    AND e.created_at >= ${ev.starts_at}::timestamptz
                    AND e.created_at <= ${ev.ends_at}::timestamptz
                GROUP BY uce.guild_id
            )
            SELECT
                g.id::text AS guild_id,
                g.invite AS invite,
                hc.collections_count::int AS collections_count
            FROM guild g
            INNER JOIN hunt_col_in hc ON hc.guild_id = g.id
            WHERE g.invite IS NOT NULL AND g.invite ~ '^https://(discord\\.gg|discord\\.com/invite|discordapp\\.com/invite)/'
            ORDER BY hc.collections_count DESC, g.id ASC
            LIMIT ${serverFetchLimit}
        `),
        db.execute(sql`
            WITH hunt_eggs AS (
                SELECT origin_id AS guild_id, count(*)::int AS egg_count
                FROM egg
                WHERE pending_scan = false
                    AND origin_id IS NOT NULL
                    AND tags @> ARRAY[${ev.tag}]::text[]
                    AND created_at >= ${ev.starts_at}::timestamptz
                    AND created_at <= ${ev.ends_at}::timestamptz
                GROUP BY origin_id
            ),
            hunt_origin_col AS (
                SELECT e.origin_id AS guild_id, count(*)::int AS collections_count
                FROM user_collected_eggs uce
                INNER JOIN egg e ON e.id = uce.egg_id
                WHERE e.pending_scan = false
                    AND e.origin_id IS NOT NULL
                    AND e.tags @> ARRAY[${ev.tag}]::text[]
                    AND e.created_at >= ${ev.starts_at}::timestamptz
                    AND e.created_at <= ${ev.ends_at}::timestamptz
                GROUP BY e.origin_id
            )
            SELECT
                g.id::text AS guild_id,
                g.invite AS invite,
                hoc.collections_count::int AS collections_count,
                COALESCE(he.egg_count, 0)::int AS egg_count
            FROM guild g
            INNER JOIN hunt_origin_col hoc ON hoc.guild_id = g.id
            LEFT JOIN hunt_eggs he ON he.guild_id = g.id
            WHERE g.invite IS NOT NULL AND g.invite ~ '^https://(discord\\.gg|discord\\.com/invite|discordapp\\.com/invite)/'
            ORDER BY hoc.collections_count DESC, COALESCE(he.egg_count, 0) DESC, g.id ASC
            LIMIT ${serverFetchLimit}
        `),
        getActiveBoostCountsByGuild(),
        db
            .select()
            .from(egg)
            .where(topEggsCond)
            .orderBy(desc(egg.voteScore), desc(egg.id))
            .limit(eggLimit)
    ]);

    const topEggs = await hydrateEggs(topEggRows, opts.viewerUserId);

    const topCollectors = assignRanks(
        collectorRows.map((row) => ({
            user_id: row.userId.toString(),
            public: Boolean(row.isPublic),
            collected_count: Number(row.collectedCount)
        })),
        (item) => item.collected_count
    );

    const collectedInRows = extractRows<{
        guild_id: string;
        invite: string | null;
        collections_count: number | string;
    }>(serverCollectedInRes)
        .filter((row) => Boolean(row.invite && isValidDiscordInviteUrl(row.invite)))
        .slice(0, creatorLimit);

    const topServersCollectedIn: EventLeaderboardServer[] = assignRanks(
        collectedInRows.map((row) => {
            const guildId = String(row.guild_id);
            const boostCount = boostCounts.get(guildId) ?? 0;
            return {
                guild_id: guildId,
                collections_count: Number(row.collections_count),
                boost_count: boostCount,
                boost_tier: computeBoostTier(boostCount)
            };
        }),
        (item) => item.collections_count
    );

    const originRows = extractRows<{
        guild_id: string;
        invite: string | null;
        collections_count: number | string;
        egg_count: number | string;
    }>(serverOriginRes)
        .filter((row) => Boolean(row.invite && isValidDiscordInviteUrl(row.invite)))
        .slice(0, creatorLimit);

    const topServersOriginCollected: EventLeaderboardServer[] = assignRanks(
        originRows.map((row) => {
            const guildId = String(row.guild_id);
            const boostCount = boostCounts.get(guildId) ?? 0;
            return {
                guild_id: guildId,
                collections_count: Number(row.collections_count),
                egg_count: Number(row.egg_count),
                boost_count: boostCount,
                boost_tier: computeBoostTier(boostCount)
            };
        }),
        (item) => item.collections_count
    );

    return {
        event: ev,
        total_eggs: Number(summary?.totalEggs ?? 0),
        participant_count: Number(summary?.participants ?? 0),
        top_creators: assignRanks(
            creatorRows.map((row) => ({
                user_id: row.creatorId !== null ? row.creatorId.toString() : null,
                public: Boolean(row.isPublic),
                egg_count: Number(row.eggCount),
                total_votes: Number(row.totalVotes)
            })),
            (item) => `${item.egg_count}:${item.total_votes}`
        ),
        top_collectors: topCollectors,
        top_servers_collected_in: topServersCollectedIn,
        top_servers_origin_collected: topServersOriginCollected,
        top_eggs: topEggs
    };
}
