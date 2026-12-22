import { isValidDiscordInviteUrl } from "$lib/server/api/http";

export const SERVER_DIRECTORY_SORTS = ["eggs", "collections", "votes", "newest"] as const;
export type ServerDirectorySort = (typeof SERVER_DIRECTORY_SORTS)[number];

const SERVER_SORT_SET = new Set<string>(SERVER_DIRECTORY_SORTS);

export function normalizeServerSort(raw?: string | null): ServerDirectorySort {
    const clean = (raw ?? "").trim().toLowerCase();
    return SERVER_SORT_SET.has(clean) ? (clean as ServerDirectorySort) : "eggs";
}

export function isPublicDiscoverableGuild(
    invite: string | null | undefined,
    eggCount: number
): boolean {
    return Boolean(invite && isValidDiscordInviteUrl(invite) && eggCount >= 1);
}

export const JOIN_CLICK_DEDUPE_MS = 60_000;

export function createJoinClickDeduper(ttlMs = JOIN_CLICK_DEDUPE_MS, maxEntries = 10_000) {
    const seen = new Map<string, number>();

    return {
        shouldCount(ip: string, guildId: string, nowMs = Date.now()): boolean {
            const key = `${ip.trim() || "anon"}:${guildId}`;
            const prev = seen.get(key);
            if (prev !== undefined && nowMs - prev < ttlMs) {
                return false;
            }
            if (seen.has(key)) {
                seen.delete(key);
            } else if (seen.size >= maxEntries) {
                const oldestKey = seen.keys().next().value;
                if (oldestKey !== undefined) {
                    seen.delete(oldestKey);
                }
            }
            seen.set(key, nowMs);
            return true;
        }
    };
}

export function matchesServerQuery(
    query: string,
    item: { id: string; name: string; description: string | null }
): boolean {
    const needle = query.trim().toLowerCase();
    if (!needle) return true;
    return (
        item.name.toLowerCase().includes(needle) ||
        (item.description?.toLowerCase().includes(needle) ?? false) ||
        item.id.includes(needle)
    );
}
