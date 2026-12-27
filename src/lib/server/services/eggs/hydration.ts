import { and, count, eq, inArray, or, sql } from "drizzle-orm";

import { db } from "$lib/server/db";
import {
    duser,
    egg,
    eggVote,
    guild,
    userCollectedEggs,
    type EggEmbedPreview,
    type Rating
} from "$lib/server/db/bot-schema";
import { escapeLikePattern } from "$lib/server/search";
import { matchEggEvent, type EggEventBadge } from "$lib/server/events";
import { getCachedEvents } from "$lib/server/services/event-cache";
import { fetchEggBattleStats } from "$lib/server/services/egg-battle-stats";
import { playableMediaFilename } from "$lib/server/media-files";
import type { EffectiveVote } from "$lib/server/egg-voting";

export type EggRow = typeof egg.$inferSelect;

export interface SerializedEgg {
    id: number;
    text: string | null;
    attach_path: string | null;
    media_filename: string | null;
    media_url: string | null;
    attach_hash: string | null;
    attach_link: string | null;
    media_credit: string | null;
    embed_preview: EggEmbedPreview | null;
    lang: string;
    rating: Rating;
    secret: boolean;
    eggboard: boolean;
    pending_scan: boolean;
    tags: string[];
    event: EggEventBadge | null;
    creator_id: string | null;
    creator_public: boolean;
    origin_id: string | null;
    origin_description: string | null;
    origin_invite: string | null;
    collections_count: number;
    vote_score: number;
    my_vote?: EffectiveVote;
    battle_wins_count: number;
    battle_losses_count: number;
    battle_ties_count: number;
    created_at: string;
    edited_at: string;
}

export async function hydrateEggs(
    rows: EggRow[],
    viewerUserId?: bigint | null
): Promise<SerializedEgg[]> {
    if (rows.length === 0) return [];

    const eggIds = rows.map((r) => r.id);
    const creatorIds = [
        ...new Set(rows.map((r) => r.creatorId).filter((id): id is bigint => id !== null))
    ];
    const originIds = [
        ...new Set(rows.map((r) => r.originId).filter((id): id is bigint => id !== null))
    ];

    const hasViewer = viewerUserId !== undefined && viewerUserId !== null;
    const [creatorRows, originRows, collCounts, battleStatsMap, voteRows, cachedEvents] =
        await Promise.all([
            creatorIds.length > 0
                ? db
                      .select({ id: duser.id, public: duser.public })
                      .from(duser)
                      .where(inArray(duser.id, creatorIds))
                : Promise.resolve([]),
            originIds.length > 0
                ? db
                      .select({
                          id: guild.id,
                          description: guild.description,
                          invite: guild.invite
                      })
                      .from(guild)
                      .where(inArray(guild.id, originIds))
                : Promise.resolve([]),
            db
                .select({ eggId: userCollectedEggs.eggId, c: count() })
                .from(userCollectedEggs)
                .where(inArray(userCollectedEggs.eggId, eggIds))
                .groupBy(userCollectedEggs.eggId),
            fetchEggBattleStats(eggIds),
            hasViewer
                ? db
                      .select({ eggId: eggVote.eggId, value: eggVote.value })
                      .from(eggVote)
                      .where(and(inArray(eggVote.eggId, eggIds), eq(eggVote.voterId, viewerUserId)))
                : Promise.resolve([]),
            getCachedEvents()
        ]);

    const creatorMap = new Map(creatorRows.map((c) => [c.id, c.public]));
    const originMap = new Map(originRows.map((o) => [o.id, o]));
    const collMap = new Map(collCounts.map((r) => [r.eggId, Number(r.c)]));
    const voteMap = new Map(
        voteRows.map((v) => [v.eggId, (v.value === 1 ? 1 : -1) as EffectiveVote])
    );

    return rows.map((row) => {
        const origin = row.originId !== null ? originMap.get(row.originId) : undefined;
        const filename = playableMediaFilename(row.attachPath, row.attachLink, row.id);
        const battleStats = battleStatsMap.get(row.id);

        const serialized: SerializedEgg = {
            id: row.id,
            text: row.text,
            attach_path: row.attachPath,
            media_filename: filename,
            media_url: filename ? `/api/v1/media/${encodeURIComponent(filename)}` : null,
            attach_hash: row.attachHash,
            attach_link: row.attachLink,
            media_credit: row.mediaCredit,
            embed_preview: row.embedPreview ?? null,
            lang: row.lang,
            rating: row.rating,
            secret: row.secret,
            eggboard: row.eggboard,
            pending_scan: row.pendingScan,
            tags: row.tags ?? [],
            event: matchEggEvent({ tags: row.tags, created_at: row.createdAt }, cachedEvents),
            creator_id: row.creatorId !== null ? row.creatorId.toString() : null,
            creator_public:
                row.creatorId !== null ? (creatorMap.get(row.creatorId) ?? true) : false,
            origin_id: row.originId !== null ? row.originId.toString() : null,
            origin_description: origin?.description ?? null,
            origin_invite: origin?.invite ?? null,
            collections_count: collMap.get(row.id) ?? 0,
            vote_score: row.voteScore,
            battle_wins_count: battleStats?.wins ?? 0,
            battle_losses_count: battleStats?.losses ?? 0,
            battle_ties_count: battleStats?.ties ?? 0,
            created_at: row.createdAt,
            edited_at: row.editedAt
        };

        if (hasViewer) {
            serialized.my_vote = voteMap.get(row.id) ?? 0;
        }

        return serialized;
    });
}

export async function getEggRowById(id: number): Promise<EggRow | null> {
    const [row] = await db.select().from(egg).where(eq(egg.id, id)).limit(1);
    return row ?? null;
}

export async function findEggByMediaFilename(filename: string): Promise<EggRow | null> {
    const clean = filename.trim();
    if (!clean || clean.includes("/") || clean.includes("\\") || clean.includes("..")) {
        return null;
    }

    const escaped = escapeLikePattern(clean);
    const [row] = await db
        .select()
        .from(egg)
        .where(
            or(eq(egg.attachPath, clean), sql`${egg.attachPath} LIKE ${`%/${escaped}`} ESCAPE '\\'`)
        )
        .limit(1);
    return row ?? null;
}

export async function hasUserCollectedEgg(userId: bigint, eggId: number): Promise<boolean> {
    const [row] = await db
        .select({ eggId: userCollectedEggs.eggId })
        .from(userCollectedEggs)
        .where(and(eq(userCollectedEggs.userId, userId), eq(userCollectedEggs.eggId, eggId)))
        .limit(1);
    return Boolean(row);
}

export async function countEggs(includePending = false): Promise<number> {
    const [row] = await db
        .select({ c: count() })
        .from(egg)
        .where(includePending ? undefined : eq(egg.pendingScan, false));
    return Number(row?.c ?? 0);
}

export function redactEggForViewer(
    item: SerializedEgg,
    opts: { isBot?: boolean; viewerUserId?: bigint | null; isGlobalMod?: boolean } = {}
): SerializedEgg {
    if (opts.isBot) return item;
    const viewerId =
        opts.viewerUserId !== undefined && opts.viewerUserId !== null
            ? opts.viewerUserId.toString()
            : null;
    const hideCreator =
        !opts.isGlobalMod &&
        !item.creator_public &&
        item.creator_id !== null &&
        item.creator_id !== viewerId;
    return {
        ...item,
        attach_path: null,
        ...(hideCreator ? { creator_id: null } : {})
    };
}
