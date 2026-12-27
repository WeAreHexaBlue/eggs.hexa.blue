import { inArray } from "drizzle-orm";

import { truncateDiscordMarkdown } from "$lib/page-head";
import { db } from "$lib/server/db";
import { egg, type Rating } from "$lib/server/db/bot-schema";
import {
    getLeaderboard,
    isServerLeaderboardCategory,
    type LeaderboardCategory
} from "$lib/server/services/leaderboards";
import {
    resolveWebGuildSummaries,
    resolveWebUserProfiles,
    type WebGuildSummary,
    type WebUserProfile
} from "$lib/server/web-profiles";

const CATEGORIES: LeaderboardCategory[] = [
    "collections",
    "creations",
    "votes",
    "battles",
    "battlers",
    "server_creations",
    "server_collections",
    "servers"
];

export interface LeaderboardEggPreview {
    id: number;
    secret: boolean;
    rating: Rating;
    eggboard: boolean;
    snippet: string | null;
    linkable: boolean;
}

export async function load({ url, parent }) {
    const { viewerDiscordId, viewerIsGlobalMod, showExplicit } = await parent();
    const viewerUserId = viewerDiscordId ? BigInt(viewerDiscordId) : null;

    const rawCat = url.searchParams.get("category") ?? "collections";
    const category: LeaderboardCategory = (CATEGORIES as string[]).includes(rawCat)
        ? (rawCat as LeaderboardCategory)
        : "collections";

    const isServerCategory = isServerLeaderboardCategory(category);
    const leaderboard = await getLeaderboard(category, {
        limit: 25,
        selfId: isServerCategory ? null : viewerUserId
    });

    const isEggCategory = category === "votes" || category === "battles";
    const publicMap = new Map<string, boolean>();
    const userIds: Array<string | null> = [];
    const eggIds: number[] = [];
    const guildIds: string[] = [];

    for (const entry of leaderboard.entries) {
        if (isServerCategory) {
            guildIds.push(entry.id);
        } else if (isEggCategory) {
            eggIds.push(Number(entry.id));
            if (entry.creator_id) {
                userIds.push(entry.creator_id);
                if (typeof entry.creator_public === "boolean") {
                    publicMap.set(entry.creator_id, entry.creator_public);
                }
            }
        } else {
            userIds.push(entry.id);
            if (typeof entry.public === "boolean") {
                publicMap.set(entry.id, entry.public);
            }
        }
    }

    if (leaderboard.self && !isServerCategory) {
        userIds.push(leaderboard.self.id);
    }

    const [resolvedProfiles, eggRows, guildSummaries] = await Promise.all([
        !isServerCategory && userIds.length > 0
            ? resolveWebUserProfiles(userIds, {
                  viewerUserId,
                  isGlobalMod: viewerIsGlobalMod,
                  publicMap
              })
            : Promise.resolve<Record<string, WebUserProfile>>({}),
        isEggCategory && eggIds.length > 0
            ? db
                  .select({
                      id: egg.id,
                      secret: egg.secret,
                      rating: egg.rating,
                      eggboard: egg.eggboard,
                      text: egg.text
                  })
                  .from(egg)
                  .where(inArray(egg.id, eggIds))
            : Promise.resolve([]),
        isServerCategory && guildIds.length > 0
            ? resolveWebGuildSummaries(guildIds)
            : Promise.resolve<Record<string, WebGuildSummary>>({})
    ]);

    const profiles: Record<string, WebUserProfile> = {};
    const entries = leaderboard.entries.map((entry, idx) => {
        if (isServerCategory) {
            return entry;
        }
        if (isEggCategory) {
            if (entry.creator_id && resolvedProfiles[entry.creator_id]) {
                profiles[`row:${idx}`] = resolvedProfiles[entry.creator_id];
            }
            const hideCreator =
                !viewerIsGlobalMod &&
                entry.creator_public === false &&
                entry.creator_id !== null &&
                entry.creator_id !== viewerDiscordId;
            return hideCreator ? { ...entry, creator_id: null } : entry;
        }
        if (resolvedProfiles[entry.id]) {
            profiles[`row:${idx}`] = resolvedProfiles[entry.id];
        }
        const hideUser =
            !viewerIsGlobalMod && entry.public === false && entry.id !== viewerDiscordId;
        return hideUser ? { ...entry, id: "" } : entry;
    });

    const eggPreviews: Record<string, LeaderboardEggPreview> = {};
    for (const row of eggRows) {
        const hiddenByExplicit = row.rating === "EXPLICIT" && !showExplicit;
        const hiddenText = row.secret || hiddenByExplicit;
        eggPreviews[String(row.id)] = {
            id: row.id,
            secret: row.secret,
            rating: row.rating,
            eggboard: row.eggboard,
            snippet: hiddenText
                ? null
                : row.text
                  ? truncateDiscordMarkdown(row.text, 240)
                  : null,
            linkable: !row.secret && !hiddenByExplicit
        };
    }

    return {
        category,
        leaderboard: { ...leaderboard, entries },
        isEggCategory,
        isServerCategory,
        profiles,
        guildSummaries,
        eggPreviews
    };
}
