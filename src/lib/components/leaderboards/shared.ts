import { localizedHref } from "$lib/i18n";
import { m } from "$lib/paraglide/messages";
import type { LeaderboardCategory, LeaderboardEntry } from "$lib/server/services/leaderboards";
import type { WebUserProfile } from "$lib/server/web-profiles";
import type { LeaderboardEggPreview } from "../../../routes/leaderboards/+page.server";

export const LEADERBOARD_CATEGORIES: readonly LeaderboardCategory[] = [
    "collections",
    "creations",
    "votes",
    "battles",
    "battlers",
    "server_creations",
    "server_collections",
    "servers"
] as const;

export function categoryLabel(cat: LeaderboardCategory): string {
    if (cat === "creations") return m["leaderboards.categories.creations"]();
    if (cat === "votes") return m["leaderboards.categories.votes"]();
    if (cat === "battles") return m["leaderboards.categories.battles"]();
    if (cat === "battlers") return m["leaderboards.categories.battlers"]();
    if (cat === "server_creations") return m["leaderboards.categories.server_creations"]();
    if (cat === "server_collections") return m["leaderboards.categories.server_collections"]();
    if (cat === "servers") return m["leaderboards.categories.servers"]();
    return m["leaderboards.categories.collections"]();
}

export function catHref(cat: LeaderboardCategory): string {
    return localizedHref(cat === "collections" ? "/leaderboards" : `/leaderboards?category=${cat}`);
}

export function medal(rank: number): string {
    if (rank === 1) return "🥇";
    if (rank === 2) return "🥈";
    if (rank === 3) return "🥉";
    return `#${rank}`;
}

export function entryHref(
    entry: LeaderboardEntry,
    opts: {
        isServerCategory: boolean;
        isEggCategory: boolean;
        profile: WebUserProfile | null;
        preview: LeaderboardEggPreview | null;
    }
): string | null {
    if (opts.isServerCategory) return localizedHref(`/servers/${entry.id}`);
    if (opts.isEggCategory) {
        return opts.preview?.linkable ? localizedHref(`/eggs/${entry.id}`) : null;
    }
    return opts.profile?.linkable && entry.id ? localizedHref(`/users/${entry.id}`) : null;
}
