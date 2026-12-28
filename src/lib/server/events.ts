import type { EventLocalizations } from "$lib/server/db/bot-schema";
import { normalizeTag } from "$lib/server/tags";

export type { EventLocalizations };
export type EventStatus = "upcoming" | "active" | "ended";

export interface SeasonalEventDefinition {
    id: string;
    key: string;
    name: string;
    emoji: string;
    accent_color: string;
    tag: string;
    description: string | null;
    localizations: EventLocalizations;
    starts_at: string;
    ends_at: string;
    status: EventStatus;
    created_at: string;
}

export interface EggEventBadge {
    id: string;
    name: string;
    emoji: string;
    accent_color: string;
    tag: string;
    localizations: EventLocalizations;
}

export function matchEggEvent(
    egg: { tags?: readonly string[] | null; created_at?: string | Date | null },
    events: readonly SeasonalEventDefinition[]
): EggEventBadge | null {
    if (!egg.tags?.length || !egg.created_at || events.length === 0) return null;
    const createdMs =
        egg.created_at instanceof Date ? egg.created_at.getTime() : Date.parse(egg.created_at);
    if (!Number.isFinite(createdMs)) return null;

    let fallbackMatch: SeasonalEventDefinition | null = null;
    for (const ev of events) {
        if (!egg.tags.includes(ev.tag)) continue;
        const startMs = Date.parse(ev.starts_at);
        const endMs = Date.parse(ev.ends_at);
        if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
        if (createdMs < startMs || createdMs > endMs) continue;
        if (ev.status === "active") {
            return {
                id: ev.id,
                name: ev.name,
                emoji: ev.emoji,
                accent_color: ev.accent_color,
                tag: ev.tag,
                localizations: ev.localizations ?? {}
            };
        }
        if (!fallbackMatch) {
            fallbackMatch = ev;
        }
    }

    if (!fallbackMatch) return null;
    return {
        id: fallbackMatch.id,
        name: fallbackMatch.name,
        emoji: fallbackMatch.emoji,
        accent_color: fallbackMatch.accent_color,
        tag: fallbackMatch.tag,
        localizations: fallbackMatch.localizations ?? {}
    };
}

export const DEFAULT_EVENT_COLOR = "#f59e0b";

const HEX_COLOR_RE = /^#?([0-9a-f]{6})$/i;
const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const WINDOW_SPLIT_RE = /\s+to\s+|\.\.|\s*,\s*/i;

export function normalizeHexColor(
    raw: string | null | undefined,
    fallback = DEFAULT_EVENT_COLOR
): string | null {
    const trimmed = raw?.trim() ?? "";
    if (!trimmed) return fallback;
    const match = HEX_COLOR_RE.exec(trimmed);
    if (!match) return null;
    return `#${match[1].toLowerCase()}`;
}

export function getEventStatus(
    startsAtIso: string,
    endsAtIso: string,
    nowMs = Date.now()
): EventStatus {
    const startMs = Date.parse(startsAtIso);
    const endMs = Date.parse(endsAtIso);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return "ended";
    if (nowMs < startMs) return "upcoming";
    if (nowMs <= endMs) return "active";
    return "ended";
}

export function parseEventDateBound(
    raw: string | null | undefined,
    bound: "start" | "end"
): string | null {
    const trimmed = raw?.trim() ?? "";
    if (!trimmed) return null;

    const dateMatch = DATE_ONLY_RE.exec(trimmed);
    if (dateMatch) {
        const year = Number(dateMatch[1]);
        const month = Number(dateMatch[2]);
        const day = Number(dateMatch[3]);
        if (month < 1 || month > 12 || day < 1 || day > 31) return null;

        const dt =
            bound === "start"
                ? new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0))
                : new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999));
        if (
            dt.getUTCFullYear() !== year ||
            dt.getUTCMonth() !== month - 1 ||
            dt.getUTCDate() !== day
        ) {
            return null;
        }
        return dt.toISOString();
    }

    const parsedMs = Date.parse(trimmed);
    if (!Number.isFinite(parsedMs)) return null;
    return new Date(parsedMs).toISOString();
}

export function parseEventWindow(
    raw: string | null | undefined
): { startsAt: string; endsAt: string } | null {
    const trimmed = raw?.trim() ?? "";
    if (!trimmed) return null;
    const parts = trimmed.split(WINDOW_SPLIT_RE).map((p) => p.trim());
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;

    const startsAt = parseEventDateBound(parts[0], "start");
    const endsAt = parseEventDateBound(parts[1], "end");
    if (!startsAt || !endsAt) return null;
    if (Date.parse(endsAt) <= Date.parse(startsAt)) return null;
    return { startsAt, endsAt };
}

export function slugifyEventKey(name: string, tag: string): string {
    const cleanTag = normalizeTag(tag)?.replace(/-/g, "_") ?? "";
    const cleanName = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
    const base = cleanName || cleanTag || "event";
    return base.slice(0, 64).replace(/_+$/g, "") || "event";
}
