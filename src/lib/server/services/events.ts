import { and, asc, count, desc, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";

import { ApiError } from "$lib/server/api/http";
import { db } from "$lib/server/db";
import { duser, egg, seasonalEvent } from "$lib/server/db/bot-schema";
import {
    getEventStatus,
    normalizeHexColor,
    parseEventDateBound,
    parseEventWindow,
    slugifyEventKey,
    type SeasonalEventDefinition
} from "$lib/server/events";
import { hydrateEggs, type SerializedEgg } from "$lib/server/services/eggs";
import { normalizeTag } from "$lib/server/tags";

const EVENT_CACHE_TTL = 30_000;

let eventCache: { rows: (typeof seasonalEvent.$inferSelect)[]; at: number } | null = null;

export function invalidateEventCache(): void {
    eventCache = null;
}

function serializeEvent(
    row: typeof seasonalEvent.$inferSelect,
    nowMs = Date.now()
): SeasonalEventDefinition {
    return {
        id: row.id.toString(),
        key: row.key,
        name: row.name,
        emoji: row.emoji,
        accent_color: row.accentColor,
        tag: row.tag,
        description: row.description,
        starts_at: row.startsAt,
        ends_at: row.endsAt,
        status: getEventStatus(row.startsAt, row.endsAt, nowMs),
        created_at: row.createdAt
    };
}

async function fetchEventRows(): Promise<(typeof seasonalEvent.$inferSelect)[]> {
    const rows = await db
        .select()
        .from(seasonalEvent)
        .orderBy(desc(seasonalEvent.startsAt), asc(seasonalEvent.id));
    eventCache = { rows, at: Date.now() };
    return rows;
}

export async function listEvents(nowMs = Date.now()): Promise<SeasonalEventDefinition[]> {
    const rows = await fetchEventRows();
    return rows.map((row) => serializeEvent(row, nowMs));
}

export async function getCachedEvents(nowMs = Date.now()): Promise<SeasonalEventDefinition[]> {
    if (eventCache && Date.now() - eventCache.at < EVENT_CACHE_TTL) {
        return eventCache.rows.map((row) => serializeEvent(row, nowMs));
    }
    const rows = await fetchEventRows();
    return rows.map((row) => serializeEvent(row, nowMs));
}

export async function getActiveEvents(nowMs = Date.now()): Promise<SeasonalEventDefinition[]> {
    const events = await getCachedEvents(nowMs);
    return events.filter((ev) => ev.status === "active");
}

export async function getEventById(
    id: bigint,
    nowMs = Date.now()
): Promise<SeasonalEventDefinition | null> {
    const [row] = await db.select().from(seasonalEvent).where(eq(seasonalEvent.id, id)).limit(1);
    return row ? serializeEvent(row, nowMs) : null;
}

export async function createEvent(input: {
    key?: string | null;
    name: string;
    emoji: string;
    tag: string;
    accent_color?: string | null;
    description?: string | null;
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

export interface EventLeaderboard {
    event: SeasonalEventDefinition;
    total_eggs: number;
    participant_count: number;
    top_creators: EventLeaderboardCreator[];
    top_eggs: SerializedEgg[];
}

export async function getEventLeaderboard(
    eventId: bigint,
    opts: { limit?: number; includeExplicit?: boolean; viewerUserId?: bigint | null } = {}
): Promise<EventLeaderboard | null> {
    const ev = await getEventById(eventId);
    if (!ev) return null;

    const creatorLimit = Math.min(Math.max(opts.limit ?? 10, 1), 25);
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

    const [[summary], creatorRows, topEggRows] = await Promise.all([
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
            .select()
            .from(egg)
            .where(topEggsCond)
            .orderBy(desc(egg.voteScore), desc(egg.id))
            .limit(eggLimit)
    ]);

    const topEggs = await hydrateEggs(topEggRows, opts.viewerUserId);

    return {
        event: ev,
        total_eggs: Number(summary?.totalEggs ?? 0),
        participant_count: Number(summary?.participants ?? 0),
        top_creators: creatorRows.map((row, idx) => ({
            rank: idx + 1,
            user_id: row.creatorId !== null ? row.creatorId.toString() : null,
            public: Boolean(row.isPublic),
            egg_count: Number(row.eggCount),
            total_votes: Number(row.totalVotes)
        })),
        top_eggs: topEggs
    };
}
