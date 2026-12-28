import { asc, desc, eq } from "drizzle-orm";

import { db } from "$lib/server/db";
import { seasonalEvent } from "$lib/server/db/bot-schema";
import { getEventStatus, type SeasonalEventDefinition } from "$lib/server/events";

const EVENT_CACHE_TTL = 30_000;

let eventCache: { rows: (typeof seasonalEvent.$inferSelect)[]; at: number } | null = null;

export function invalidateEventCache(): void {
    eventCache = null;
}

export function serializeEvent(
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
        localizations: row.localizations ?? {},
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
