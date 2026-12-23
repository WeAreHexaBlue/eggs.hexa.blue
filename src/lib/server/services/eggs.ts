import {
    and,
    asc,
    count,
    desc,
    eq,
    gte,
    inArray,
    isNull,
    lte,
    notInArray,
    or,
    sql,
    type SQL
} from "drizzle-orm";
import type { EggSortOption } from "$lib/web-app";

import { db } from "$lib/server/db";
import {
    autoDropClaim,
    duser,
    egg,
    eggVote,
    guild,
    guildFilteredEggs,
    userCollectedEggs,
    userFavoriteEggs,
    type EggEmbedPreview,
    type Rating
} from "$lib/server/db/bot-schema";
import { ApiError } from "$lib/server/api/http";
import { postGuildModLog } from "$lib/server/discord";
import {
    normalizeMediaCredit,
    resolveEditedAttachmentClear,
    truncateEggText
} from "$lib/server/egg-fields";
import {
    buildMmrBandBounds,
    resolveVoteTransition,
    type EffectiveVote,
    type VoteAction,
    type VoteValue
} from "$lib/server/egg-voting";
import { fetchEmbedPreview, isEmbedPreviewFresh } from "$lib/server/embed-preview";
import { fetchEggBattleStats } from "$lib/server/services/egg-battle-stats";
import { checkCollectionMilestone, checkVoteMilestone } from "$lib/server/services/notifications";
import { getBotLanguages, langBase } from "$lib/server/languages";
import {
    detectMediaFormat,
    downloadUrlToBuffer,
    getContentType,
    MediaTooBigError,
    processAttachment,
    removeCachedEggAudioLink,
    resolveMediaUrl,
    safeRemoveMedia,
    UnsupportedMediaError,
    UPLOAD_LIMIT,
    type MediaContentType
} from "$lib/server/media";
import { playableMediaFilename } from "$lib/server/media-files";
import { csamScanNeeded, scheduleCsamScan } from "$lib/server/scan";
import {
    accentRegexPattern,
    escapeLikePattern,
    expandSearchTerms,
    FUZZY_CUTOFF,
    FUZZY_LIMIT,
    FUZZY_THRESHOLD,
    fuzzyWordScore,
    MAX_SEARCH_QUERY_LEN,
    normalizeSearchText
} from "$lib/server/search";
import {
    buildTagQuerySql,
    hasTagQueryTerms,
    matchesTagQuery,
    normalizeTag,
    parseTagQuery,
    validateTagsStrict
} from "$lib/server/tags";
import {
    channelRatingsFor,
    defaultChannelRatingFor,
    findGuildRow,
    getOrCreateGuildRow
} from "$lib/server/services/guilds";
import {
    allowedDailyRatings,
    getOrCreateUser,
    getUserCollectedIds
} from "$lib/server/services/users";
import { parseChannelRatingsJson } from "$lib/server/guild-settings";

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
    const [creatorRows, originRows, collCounts, battleStatsMap, voteRows] = await Promise.all([
        creatorIds.length > 0
            ? db
                  .select({ id: duser.id, public: duser.public })
                  .from(duser)
                  .where(inArray(duser.id, creatorIds))
            : Promise.resolve([]),
        originIds.length > 0
            ? db
                  .select({ id: guild.id, description: guild.description, invite: guild.invite })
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
            : Promise.resolve([])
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

const inFlightEmbedPreviews = new Map<number, Promise<EggEmbedPreview | null>>();

export async function ensureEggEmbedPreview(
    row: EggRow,
    opts: { force?: boolean } = {}
): Promise<EggRow> {
    if (row.attachPath || !row.attachLink || getContentType(row.attachLink) !== null) {
        return row;
    }

    if (!opts.force && isEmbedPreviewFresh(row.embedPreview, row.attachLink)) {
        return row;
    }

    let task = inFlightEmbedPreviews.get(row.id);
    if (!task) {
        const targetUrl = row.attachLink;
        task = (async () => {
            try {
                const preview = await fetchEmbedPreview(targetUrl);
                await db.update(egg).set({ embedPreview: preview }).where(eq(egg.id, row.id));
                return preview;
            } catch {
                return null;
            } finally {
                inFlightEmbedPreviews.delete(row.id);
            }
        })();
        inFlightEmbedPreviews.set(row.id, task);
    }

    const preview = await task;
    return preview ? { ...row, embedPreview: preview } : row;
}

export async function refreshEggEmbedPreviewById(id: number): Promise<SerializedEgg | null> {
    const row = await getEggRowById(id);
    if (!row) return null;
    const enriched = await ensureEggEmbedPreview(row, {
        force: Boolean(!row.embedPreview || row.embedPreview.failed)
    });
    const [hydrated] = await hydrateEggs([enriched]);
    return hydrated ?? null;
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

export async function getHydratedEggById(
    id: number,
    opts: { skipPreview?: boolean; viewerUserId?: bigint | null } = {}
): Promise<SerializedEgg | null> {
    const row = await getEggRowById(id);
    if (!row) return null;
    const enriched = opts.skipPreview ? row : await ensureEggEmbedPreview(row);
    const [hydrated] = await hydrateEggs([enriched], opts.viewerUserId);
    return hydrated ?? null;
}

export async function countEggs(includePending = false): Promise<number> {
    const [row] = await db
        .select({ c: count() })
        .from(egg)
        .where(includePending ? undefined : eq(egg.pendingScan, false));
    return Number(row?.c ?? 0);
}

export async function getEggForSend(
    id: number,
    opts: { guildId?: bigint | null; isNsfw?: boolean; viewerUserId?: bigint | null } = {}
): Promise<SerializedEgg> {
    const row = await getEggRowById(id);
    if (!row) {
        throw new ApiError(404, "not_found", `Egg #${id} does not exist.`, { egg_id: id });
    }
    if (row.pendingScan) {
        throw new ApiError(403, "pending_scan", `Egg #${id} is still pending scan.`, {
            egg_id: id
        });
    }

    if (row.secret) {
        throw new ApiError(403, "secret", `Egg #${id} is secret.`, { egg_id: id });
    }

    const guildRow = opts.guildId ? await findGuildRow(opts.guildId) : null;
    const allowed = channelRatingsFor(guildRow, Boolean(opts.isNsfw));
    if (!allowed.includes(row.rating)) {
        throw new ApiError(
            403,
            "id_rating_not_allowed",
            `Egg #${id}'s rating is not allowed in this channel.`,
            { egg_id: id }
        );
    }

    if (guildRow && opts.guildId) {
        const [filtered] = await db
            .select({ eggId: guildFilteredEggs.eggId })
            .from(guildFilteredEggs)
            .where(
                and(eq(guildFilteredEggs.guildId, opts.guildId), eq(guildFilteredEggs.eggId, id))
            )
            .limit(1);

        if (filtered) {
            throw new ApiError(403, "filtered", `Egg #${id} is filtered in this server.`, {
                egg_id: id
            });
        }

        if (!guildRow.allowExtLang && langBase(row.lang) !== langBase(guildRow.lang)) {
            throw new ApiError(
                403,
                "lang_not_allowed",
                `Egg #${id}'s language is not allowed in this server.`,
                { egg_id: id }
            );
        }
    }

    const enriched = await ensureEggEmbedPreview(row);
    const [hydrated] = await hydrateEggs([enriched], opts.viewerUserId);
    return hydrated;
}

export interface RandomEggOptions {
    guildId?: bigint | null;
    isNsfw?: boolean;
    rating?: Rating | null;
    tag?: string | null;
    excludeIds?: number[];
    secretChance?: number;
    allowedRatings?: Rating[];
    collectForUserId?: bigint | null;
    targetVoteScore?: number | null;
    viewerUserId?: bigint | null;
}

export async function pickRandomEgg(
    opts: RandomEggOptions
): Promise<{ egg: SerializedEgg | null; collected: boolean }> {
    if (opts.collectForUserId) {
        const userRow = await getOrCreateUser(opts.collectForUserId);
        if (userRow.banned) {
            throw new ApiError(403, "banned", "You are banned from collecting Eggs.");
        }
    }

    const guildRow = opts.guildId ? await findGuildRow(opts.guildId) : null;
    const allowed = opts.allowedRatings ?? channelRatingsFor(guildRow, Boolean(opts.isNsfw));

    if (opts.rating && !allowed.includes(opts.rating)) {
        throw new ApiError(
            403,
            "rating_not_allowed",
            "Selected rating is not allowed in this channel."
        );
    }

    const conditions: SQL[] = [eq(egg.pendingScan, false)];

    if (opts.guildId) {
        const filteredRows = await db
            .select({ eggId: guildFilteredEggs.eggId })
            .from(guildFilteredEggs)
            .where(eq(guildFilteredEggs.guildId, opts.guildId));
        const filteredIds = filteredRows.map((r) => r.eggId);
        if (filteredIds.length > 0) {
            conditions.push(notInArray(egg.id, filteredIds));
        }

        if (guildRow && !guildRow.allowExtLang) {
            conditions.push(eq(egg.lang, langBase(guildRow.lang)));
        }
    }

    if (opts.rating) {
        conditions.push(eq(egg.rating, opts.rating));
    } else if (allowed.length > 0) {
        conditions.push(inArray(egg.rating, allowed));
    } else {
        return { egg: null, collected: false };
    }

    if (opts.tag?.trim()) {
        const cleanTag = normalizeTag(opts.tag);
        if (!cleanTag) return { egg: null, collected: false };
        conditions.push(sql`${egg.tags} @> ARRAY[${cleanTag}]::text[]`);
    }

    if (opts.excludeIds && opts.excludeIds.length > 0) {
        conditions.push(notInArray(egg.id, opts.excludeIds));
    }

    async function pick(secret: boolean, extra?: SQL): Promise<EggRow | null> {
        const allConds = extra
            ? [...conditions, eq(egg.secret, secret), extra]
            : [...conditions, eq(egg.secret, secret)];
        const where = and(...allConds);
        const [countRow] = await db.select({ c: count() }).from(egg).where(where);
        const total = Number(countRow?.c ?? 0);
        if (total === 0) return null;

        const offset = Math.floor(Math.random() * total);
        const [picked] = await db.select().from(egg).where(where).offset(offset).limit(1);
        return picked ?? null;
    }

    const secretChance = opts.secretChance ?? 0;

    async function pickWithSecretChance(extra?: SQL): Promise<EggRow | null> {
        if (secretChance > 0 && Math.random() < secretChance) {
            const secretPick = await pick(true, extra);
            if (secretPick) return secretPick;
        }
        return pick(false, extra);
    }

    let picked: EggRow | null = null;
    if (opts.targetVoteScore !== undefined && opts.targetVoteScore !== null) {
        for (const bound of buildMmrBandBounds(opts.targetVoteScore)) {
            const bandCond = bound
                ? and(gte(egg.voteScore, bound.min), lte(egg.voteScore, bound.max))
                : undefined;
            picked = await pickWithSecretChance(bandCond);
            if (picked) break;
        }
    } else {
        picked = await pickWithSecretChance();
    }

    if (!picked) {
        return { egg: null, collected: false };
    }

    let collected = false;
    if (opts.collectForUserId) {
        await getOrCreateUser(opts.collectForUserId);
        const inserted = await db
            .insert(userCollectedEggs)
            .values({ userId: opts.collectForUserId, eggId: picked.id })
            .onConflictDoNothing()
            .returning({ eggId: userCollectedEggs.eggId });
        collected = inserted.length > 0;
        if (collected) {
            void checkCollectionMilestone(picked.id);
        }
    }

    const enriched = await ensureEggEmbedPreview(picked);
    const [hydrated] = await hydrateEggs([enriched], opts.viewerUserId ?? opts.collectForUserId);
    return { egg: hydrated, collected };
}

export async function getLatestEgg(opts: {
    guildId?: bigint | null;
    isNsfw?: boolean;
    viewerUserId?: bigint | null;
}): Promise<SerializedEgg | null> {
    const guildRow = opts.guildId ? await findGuildRow(opts.guildId) : null;
    const allowed = channelRatingsFor(guildRow, Boolean(opts.isNsfw));
    if (allowed.length === 0) return null;

    const conditions: SQL[] = [
        eq(egg.secret, false),
        eq(egg.pendingScan, false),
        inArray(egg.rating, allowed)
    ];

    if (opts.guildId) {
        const filteredRows = await db
            .select({ eggId: guildFilteredEggs.eggId })
            .from(guildFilteredEggs)
            .where(eq(guildFilteredEggs.guildId, opts.guildId));
        const filteredIds = filteredRows.map((r) => r.eggId);
        if (filteredIds.length > 0) {
            conditions.push(notInArray(egg.id, filteredIds));
        }
        if (guildRow && !guildRow.allowExtLang) {
            conditions.push(eq(egg.lang, langBase(guildRow.lang)));
        }
    }

    const [latest] = await db
        .select()
        .from(egg)
        .where(and(...conditions))
        .orderBy(sql`${egg.createdAt} DESC`)
        .limit(1);

    if (!latest) return null;
    const enriched = await ensureEggEmbedPreview(latest);
    const [hydrated] = await hydrateEggs([enriched], opts.viewerUserId);
    return hydrated;
}

export async function hasUserCollectedEgg(userId: bigint, eggId: number): Promise<boolean> {
    const [row] = await db
        .select({ eggId: userCollectedEggs.eggId })
        .from(userCollectedEggs)
        .where(and(eq(userCollectedEggs.userId, userId), eq(userCollectedEggs.eggId, eggId)))
        .limit(1);
    return Boolean(row);
}

export interface ListEggsOptions {
    mode: "all" | "collected" | "created" | "favorites";
    userId?: bigint | null;
    guildId?: bigint | null;
    originId?: bigint | null;
    isNsfw?: boolean;
    checkId?: number | null;
    query?: string | null;
    rating?: Rating | null;
    secretOnly?: boolean;
    includeSecret?: boolean;
    lang?: string | null;
    tag?: string | null;
    eggboardOnly?: boolean;
    sort?: EggSortOption;
    limit?: number;
    offset?: number;
    viewerUserId?: bigint | null;
    isBot?: boolean;
    isGlobalMod?: boolean;
}

function eggSortOrderClauses(sort: EggSortOption = "newest"): SQL[] {
    switch (sort) {
        case "oldest":
            return [asc(egg.id)];
        case "top_voted":
            return [desc(egg.voteScore), desc(egg.id)];
        case "most_collected":
            return [
                sql`(SELECT count(*) FROM user_collected_eggs uce WHERE uce.egg_id = ${egg.id}) DESC`,
                desc(egg.id)
            ];
        case "newest":
        default:
            return [desc(egg.id)];
    }
}

export async function listEggs(opts: ListEggsOptions): Promise<{
    eggs: SerializedEgg[];
    total: number;
}> {
    const guildRow = opts.guildId ? await findGuildRow(opts.guildId) : null;
    const allowed = channelRatingsFor(guildRow, Boolean(opts.isNsfw));

    if (opts.checkId !== undefined && opts.checkId !== null) {
        if (
            (opts.mode === "collected" || opts.mode === "created" || opts.mode === "favorites") &&
            !opts.userId
        ) {
            throw new ApiError(400, "invalid_id", "user_id is required.");
        }

        let found: EggRow | undefined;
        if (opts.mode === "collected" && opts.userId) {
            const [row] = await db
                .select({ egg })
                .from(egg)
                .innerJoin(userCollectedEggs, eq(userCollectedEggs.eggId, egg.id))
                .where(and(eq(userCollectedEggs.userId, opts.userId), eq(egg.id, opts.checkId)))
                .limit(1);
            found = row?.egg;
        } else if (opts.mode === "favorites" && opts.userId) {
            const [row] = await db
                .select({ egg })
                .from(egg)
                .innerJoin(userFavoriteEggs, eq(userFavoriteEggs.eggId, egg.id))
                .where(and(eq(userFavoriteEggs.userId, opts.userId), eq(egg.id, opts.checkId)))
                .limit(1);
            found = row?.egg;
        } else if (opts.mode === "created" && opts.userId) {
            const [row] = await db
                .select()
                .from(egg)
                .where(and(eq(egg.creatorId, opts.userId), eq(egg.id, opts.checkId)))
                .limit(1);
            found = row;
        } else {
            const [row] = await db.select().from(egg).where(eq(egg.id, opts.checkId)).limit(1);
            found = row;
        }

        if (!found || found.pendingScan) {
            const code =
                opts.mode === "collected"
                    ? "not_collected"
                    : opts.mode === "favorites"
                      ? "not_favorited"
                      : opts.mode === "created"
                        ? "not_created"
                        : "not_found";
            throw new ApiError(404, code, `Egg #${opts.checkId} not found.`, {
                egg_id: opts.checkId
            });
        }

        if (opts.mode === "all" && opts.guildId) {
            const [filtered] = await db
                .select({ eggId: guildFilteredEggs.eggId })
                .from(guildFilteredEggs)
                .where(
                    and(
                        eq(guildFilteredEggs.guildId, opts.guildId),
                        eq(guildFilteredEggs.eggId, found.id)
                    )
                )
                .limit(1);
            if (filtered) {
                throw new ApiError(
                    403,
                    "filtered",
                    `Egg #${found.id} is filtered in this server.`,
                    {
                        egg_id: found.id
                    }
                );
            }
        }

        if (found.secret && opts.includeSecret === false) {
            const code =
                opts.mode === "collected"
                    ? "not_collected"
                    : opts.mode === "favorites"
                      ? "not_favorited"
                      : opts.mode === "created"
                        ? "not_created"
                        : "not_found";
            throw new ApiError(404, code, `Egg #${opts.checkId} not found.`, {
                egg_id: opts.checkId
            });
        }

        if (!allowed.includes(found.rating)) {
            throw new ApiError(
                403,
                "rating_not_allowed",
                `Egg #${opts.checkId}'s rating is not allowed in this channel.`,
                { egg_id: opts.checkId }
            );
        }

        if (
            guildRow &&
            !guildRow.allowExtLang &&
            langBase(found.lang) !== langBase(guildRow.lang)
        ) {
            throw new ApiError(
                403,
                "lang_not_allowed",
                `Egg #${opts.checkId}'s language is not allowed in this server.`,
                { egg_id: opts.checkId }
            );
        }

        return { eggs: await hydrateEggs([found], opts.viewerUserId), total: 1 };
    }

    if (opts.rating && !allowed.includes(opts.rating)) {
        throw new ApiError(
            403,
            "rating_not_allowed_filter",
            "You cannot filter by this rating in this channel."
        );
    }

    if (allowed.length === 0) {
        return { eggs: [], total: 0 };
    }

    const conditions: SQL[] = [eq(egg.pendingScan, false), inArray(egg.rating, allowed)];

    if (opts.rating) {
        conditions.push(eq(egg.rating, opts.rating));
    }

    if (opts.lang) {
        conditions.push(eq(egg.lang, langBase(opts.lang)));
    }

    if (opts.eggboardOnly) {
        conditions.push(eq(egg.eggboard, true));
    }

    if (opts.tag?.trim()) {
        const tagQuery = parseTagQuery(opts.tag);
        if (!hasTagQueryTerms(tagQuery)) return { eggs: [], total: 0 };
        conditions.push(...buildTagQuerySql(egg.tags, tagQuery));
    }

    if (opts.originId !== undefined && opts.originId !== null) {
        conditions.push(eq(egg.originId, opts.originId));
    }

    const textQuery = (opts.query?.trim() ?? "").slice(0, MAX_SEARCH_QUERY_LEN);
    if (textQuery) {
        const pattern = accentRegexPattern(textQuery);
        const terms = Array.from(expandSearchTerms(textQuery)).filter((t) => t !== textQuery);
        const pred: SQL[] = [sql`${egg.text} ~* ${pattern}`];
        for (const alt of terms) {
            pred.push(sql`${egg.text} ILIKE ${`%${escapeLikePattern(alt)}%`} ESCAPE '\\'`);
        }
        const idMatch = /^#?(\d+)$/.exec(textQuery);
        if (idMatch) {
            const parsedId = Number(idMatch[1]);
            if (Number.isSafeInteger(parsedId) && parsedId > 0) {
                pred.push(eq(egg.id, parsedId));
            }
        }
        conditions.push(pred.length === 1 ? pred[0] : or(...pred)!);
    }

    if (opts.mode === "all") {
        conditions.push(eq(egg.secret, false));
        if (opts.guildId) {
            const filteredRows = await db
                .select({ eggId: guildFilteredEggs.eggId })
                .from(guildFilteredEggs)
                .where(eq(guildFilteredEggs.guildId, opts.guildId));
            const filteredIds = filteredRows.map((r) => r.eggId);
            if (filteredIds.length > 0) {
                conditions.push(notInArray(egg.id, filteredIds));
            }
        }
    } else if (opts.secretOnly) {
        if (opts.includeSecret === false) {
            return { eggs: [], total: 0 };
        }
        conditions.push(eq(egg.secret, true));
    } else if (opts.includeSecret === false) {
        conditions.push(eq(egg.secret, false));
    }

    if (guildRow && !guildRow.allowExtLang) {
        conditions.push(eq(egg.lang, langBase(guildRow.lang)));
    }

    if (opts.mode === "created") {
        if (!opts.userId) throw new ApiError(400, "invalid_id", "user_id is required.");
        conditions.push(eq(egg.creatorId, opts.userId));
    }

    const limit = Math.min(Math.max(opts.limit ?? 500, 1), 1000);
    const offset = Math.max(opts.offset ?? 0, 0);
    const orderByClauses = eggSortOrderClauses(opts.sort);

    if (opts.mode === "collected") {
        if (!opts.userId) throw new ApiError(400, "invalid_id", "user_id is required.");
        const where = and(eq(userCollectedEggs.userId, opts.userId), ...conditions);

        const [[countRow], rows] = await Promise.all([
            db
                .select({ c: count() })
                .from(egg)
                .innerJoin(userCollectedEggs, eq(userCollectedEggs.eggId, egg.id))
                .where(where),
            db
                .select({ egg })
                .from(egg)
                .innerJoin(userCollectedEggs, eq(userCollectedEggs.eggId, egg.id))
                .where(where)
                .orderBy(...orderByClauses)
                .limit(limit)
                .offset(offset)
        ]);

        return {
            eggs: await hydrateEggs(
                rows.map((r) => r.egg),
                opts.viewerUserId
            ),
            total: Number(countRow?.c ?? 0)
        };
    }

    if (opts.mode === "favorites") {
        if (!opts.userId) throw new ApiError(400, "invalid_id", "user_id is required.");
        const favConditions = [...conditions];
        if (opts.includeSecret !== false && !opts.isBot && !opts.isGlobalMod) {
            favConditions.push(
                or(
                    eq(egg.secret, false),
                    eq(egg.creatorId, opts.userId),
                    sql`EXISTS (SELECT 1 FROM user_collected_eggs uce WHERE uce.user_id = ${opts.userId} AND uce.egg_id = ${egg.id})`
                )!
            );
        }
        const where = and(eq(userFavoriteEggs.userId, opts.userId), ...favConditions);
        const favOrder =
            opts.sort && opts.sort !== "newest"
                ? orderByClauses
                : [desc(userFavoriteEggs.createdAt), desc(egg.id)];

        const [[countRow], rows] = await Promise.all([
            db
                .select({ c: count() })
                .from(egg)
                .innerJoin(userFavoriteEggs, eq(userFavoriteEggs.eggId, egg.id))
                .where(where),
            db
                .select({ egg })
                .from(egg)
                .innerJoin(userFavoriteEggs, eq(userFavoriteEggs.eggId, egg.id))
                .where(where)
                .orderBy(...favOrder)
                .limit(limit)
                .offset(offset)
        ]);

        return {
            eggs: await hydrateEggs(
                rows.map((r) => r.egg),
                opts.viewerUserId
            ),
            total: Number(countRow?.c ?? 0)
        };
    }

    const where = and(...conditions);
    const [[countRow], rows] = await Promise.all([
        db.select({ c: count() }).from(egg).where(where),
        db
            .select()
            .from(egg)
            .where(where)
            .orderBy(...orderByClauses)
            .limit(limit)
            .offset(offset)
    ]);

    return { eggs: await hydrateEggs(rows, opts.viewerUserId), total: Number(countRow?.c ?? 0) };
}

export async function browseEggs(opts: {
    query?: string | null;
    guildId?: bigint | null;
    isNsfw?: boolean;
    rating?: Rating | null;
    lang?: string | null;
    tag?: string | null;
    eggboardOnly?: boolean;
    sort?: EggSortOption;
    limit?: number;
    offset?: number;
    viewerUserId?: bigint | null;
    isBot?: boolean;
    isGlobalMod?: boolean;
}): Promise<{ eggs: SerializedEgg[]; total: number; jumpEggId: number | null }> {
    const query = (opts.query ?? "").trim().slice(0, MAX_SEARCH_QUERY_LEN);
    const limit = Math.min(Math.max(opts.limit ?? 24, 1), 100);
    const offset = Math.max(opts.offset ?? 0, 0);

    if (!query) {
        const res = await listEggs({
            mode: "all",
            guildId: opts.guildId ?? null,
            isNsfw: Boolean(opts.isNsfw),
            rating: opts.rating ?? null,
            lang: opts.lang ?? null,
            tag: opts.tag ?? null,
            eggboardOnly: Boolean(opts.eggboardOnly),
            sort: opts.sort ?? "newest",
            limit,
            offset,
            viewerUserId: opts.viewerUserId,
            includeSecret: false
        });
        return { ...res, jumpEggId: null };
    }

    const rawTag = opts.tag?.trim() ?? "";
    const tagQuery = rawTag ? parseTagQuery(rawTag) : null;
    if (tagQuery && !hasTagQueryTerms(tagQuery)) {
        return { eggs: [], total: 0, jumpEggId: null };
    }

    const guildRow = opts.guildId ? await findGuildRow(opts.guildId) : null;
    const filteredIds = opts.guildId
        ? new Set(
              (
                  await db
                      .select({ eggId: guildFilteredEggs.eggId })
                      .from(guildFilteredEggs)
                      .where(eq(guildFilteredEggs.guildId, opts.guildId))
              ).map((r) => r.eggId)
          )
        : null;

    const idMatch = /^#?(\d+)$/.exec(query);
    let exactIdEgg: SerializedEgg | null = null;
    let jumpEggId: number | null = null;
    if (idMatch) {
        const parsedId = Number(idMatch[1]);
        if (Number.isSafeInteger(parsedId) && parsedId > 0) {
            const candidate = await getHydratedEggById(parsedId, {
                skipPreview: true,
                viewerUserId: opts.viewerUserId
            });
            const allowedRatings = channelRatingsFor(guildRow, Boolean(opts.isNsfw));
            if (
                candidate &&
                !candidate.pending_scan &&
                !candidate.secret &&
                allowedRatings.includes(candidate.rating) &&
                (!filteredIds || !filteredIds.has(candidate.id)) &&
                (!guildRow ||
                    guildRow.allowExtLang ||
                    langBase(candidate.lang) === langBase(guildRow.lang)) &&
                (!opts.rating || candidate.rating === opts.rating) &&
                (!opts.lang || langBase(candidate.lang) === langBase(opts.lang)) &&
                (!tagQuery || matchesTagQuery(candidate.tags, tagQuery)) &&
                (!opts.eggboardOnly || candidate.eggboard)
            ) {
                exactIdEgg = candidate;
                jumpEggId = candidate.id;
            }
        }
    }

    const matched = await searchEggs({
        query,
        guildId: opts.guildId ?? null,
        isNsfw: Boolean(opts.isNsfw),
        tag: rawTag || null,
        limit: 500,
        viewerUserId: opts.viewerUserId
    });

    const merged = exactIdEgg
        ? [exactIdEgg, ...matched.filter((item) => item.id !== exactIdEgg.id)]
        : matched;

    const filtered = merged.filter((item) => {
        if (opts.rating && item.rating !== opts.rating) return false;
        if (opts.lang && langBase(item.lang) !== langBase(opts.lang)) return false;
        if (tagQuery && !matchesTagQuery(item.tags, tagQuery)) return false;
        if (opts.eggboardOnly && !item.eggboard) return false;
        return true;
    });

    if (opts.sort && opts.sort !== "newest") {
        filtered.sort((a, b) => {
            if (opts.sort === "oldest") return a.id - b.id;
            if (opts.sort === "top_voted") return b.vote_score - a.vote_score || b.id - a.id;
            if (opts.sort === "most_collected") {
                return b.collections_count - a.collections_count || b.id - a.id;
            }
            return b.id - a.id;
        });
    }

    return {
        eggs: filtered.slice(offset, offset + limit),
        total: filtered.length,
        jumpEggId
    };
}

export async function searchEggs(opts: {
    query?: string;
    guildId?: bigint | null;
    isNsfw?: boolean;
    tag?: string | null;
    limit?: number;
    viewerUserId?: bigint | null;
}): Promise<SerializedEgg[]> {
    const query = (opts.query ?? "").trim().slice(0, MAX_SEARCH_QUERY_LEN);
    const rawTag = opts.tag?.trim() ?? "";
    const tagQuery = rawTag ? parseTagQuery(rawTag) : null;
    if (tagQuery && !hasTagQueryTerms(tagQuery)) return [];
    if (!query && !tagQuery) return [];

    const guildRow = opts.guildId ? await findGuildRow(opts.guildId) : null;
    const allowed = channelRatingsFor(guildRow, Boolean(opts.isNsfw));
    if (allowed.length === 0) return [];

    const conditions: SQL[] = [
        eq(egg.secret, false),
        eq(egg.pendingScan, false),
        inArray(egg.rating, allowed)
    ];

    if (guildRow && !guildRow.allowExtLang) {
        conditions.push(eq(egg.lang, langBase(guildRow.lang)));
    }

    if (tagQuery) {
        conditions.push(...buildTagQuerySql(egg.tags, tagQuery));
    }

    if (opts.guildId) {
        const filteredRows = await db
            .select({ eggId: guildFilteredEggs.eggId })
            .from(guildFilteredEggs)
            .where(eq(guildFilteredEggs.guildId, opts.guildId));
        const filteredIds = filteredRows.map((r) => r.eggId);
        if (filteredIds.length > 0) {
            conditions.push(notInArray(egg.id, filteredIds));
        }
    }

    const max = Math.min(Math.max(opts.limit ?? 200, 1), 500);
    if (!query) {
        const rows = await db
            .select()
            .from(egg)
            .where(and(...conditions))
            .orderBy(desc(egg.id))
            .limit(max);
        return hydrateEggs(rows, opts.viewerUserId);
    }

    const normQuery = normalizeSearchText(query);
    const pattern = accentRegexPattern(query);
    const terms = Array.from(expandSearchTerms(query)).filter((t) => t !== query);

    const textPredicates: SQL[] = [sql`${egg.text} ~* ${pattern}`];
    for (const alt of terms) {
        textPredicates.push(sql`${egg.text} ILIKE ${`%${escapeLikePattern(alt)}%`} ESCAPE '\\'`);
    }
    const textFilter = textPredicates.length === 1 ? textPredicates[0] : or(...textPredicates)!;

    const exactCandidates = await db
        .select()
        .from(egg)
        .where(and(...conditions, textFilter))
        .limit(1000);

    let matched = exactCandidates.filter((row) =>
        normalizeSearchText(row.text ?? "").includes(normQuery)
    );

    if (matched.length > 0) {
        matched.sort((a, b) => {
            const na = normalizeSearchText(a.text ?? "");
            const nb = normalizeSearchText(b.text ?? "");
            const exactDiff = Number(na !== normQuery) - Number(nb !== normQuery);
            if (exactDiff !== 0) return exactDiff;
            const prefixDiff =
                Number(!na.startsWith(normQuery)) - Number(!nb.startsWith(normQuery));
            if (prefixDiff !== 0) return prefixDiff;
            const lenDiff = (a.text?.length ?? 0) - (b.text?.length ?? 0);
            if (lenDiff !== 0) return lenDiff;
            return a.id - b.id;
        });
    } else {
        const fuzzyRows = await db.transaction(async (tx) => {
            await tx.execute(
                sql`SELECT set_config('pg_trgm.word_similarity_threshold', ${String(FUZZY_THRESHOLD)}, true)`
            );
            return tx
                .select({ id: egg.id })
                .from(egg)
                .where(and(...conditions, sql`${egg.text} %> ${query}`))
                .orderBy(sql`${egg.text} <->> ${query}`)
                .limit(FUZZY_LIMIT);
        });

        const ids = fuzzyRows.map((r) => r.id);
        if (ids.length === 0) return [];

        const fetched = await db
            .select()
            .from(egg)
            .where(and(...conditions, inArray(egg.id, ids)));

        const scored = fetched
            .map((row) => ({
                score: fuzzyWordScore(query, normalizeSearchText(row.text ?? "")),
                row
            }))
            .filter((item) => item.score >= FUZZY_CUTOFF)
            .sort((a, b) => {
                if (b.score !== a.score) return b.score - a.score;
                const lenDiff = (a.row.text?.length ?? 0) - (b.row.text?.length ?? 0);
                if (lenDiff !== 0) return lenDiff;
                return a.row.id - b.row.id;
            });

        matched = scored.map((item) => item.row);
    }

    if (matched.length === 0) return [];

    return hydrateEggs(matched.slice(0, max), opts.viewerUserId);
}

async function checkLanguageAllowed(
    lang: string,
    guildRow: { allowExtLang: boolean; lang: string } | null
): Promise<string> {
    let languageName = lang;
    try {
        const languages = await getBotLanguages();
        const found = languages.find((l) => l.code === lang);
        if (!found) {
            throw new ApiError(400, "bad_lang", "This language is not supported.");
        }
        languageName = found.name;

        if (guildRow && !guildRow.allowExtLang && langBase(lang) !== langBase(guildRow.lang)) {
            const guildBase = langBase(guildRow.lang);
            const guildLangName =
                languages.find((l) => l.code === guildBase)?.name ??
                languages.find((l) => l.code === guildRow.lang)?.name ??
                guildRow.lang;
            throw new ApiError(
                403,
                "lang_not_allowed",
                `You may not use a language other than ${guildLangName} in this server.`,
                { language: guildLangName }
            );
        }
    } catch (err) {
        if (err instanceof ApiError) throw err;
        if (!/^[a-z]{2,3}(-[A-Za-z0-9]{2,4})?$/.test(lang)) {
            throw new ApiError(400, "bad_lang", "This language is not supported.");
        }
        if (guildRow && !guildRow.allowExtLang && langBase(lang) !== langBase(guildRow.lang)) {
            throw new ApiError(403, "lang_not_allowed", "External languages are not allowed.", {
                language: languageName
            });
        }
    }

    return langBase(lang);
}

async function prepareEggMedia(opts: {
    file?: { bytes: Buffer; filename: string; mimeType?: string | null } | null;
    link?: string | null;
}): Promise<{
    attachPath: string | null;
    attachHash: string | null;
    attachLink: string | null;
    embedPreview: EggEmbedPreview | null;
    scanBytes: Buffer | null;
    scanFilename: string | null;
    scanContentType: MediaContentType | null;
    scanMimeType: string | null;
    needsScan: boolean;
}> {
    if (opts.file && opts.link) {
        throw new ApiError(400, "toomanyattach", "Cannot use both file and link.");
    }

    let attachPath: string | null = null;
    let attachHash: string | null = null;
    let attachLink: string | null = null;
    let embedPreview: EggEmbedPreview | null = null;
    let scanBytes: Buffer | null = null;
    let scanFilename: string | null = null;
    let scanContentType: MediaContentType | null = null;
    let scanMimeType: string | null = null;

    if (opts.file) {
        const contentType = getContentType(opts.file.filename, opts.file.mimeType);
        if (!opts.file.mimeType || !contentType) {
            throw new ApiError(400, "supported_only", "Unsupported media format.");
        }
        if (opts.file.bytes.byteLength > UPLOAD_LIMIT) {
            throw new ApiError(400, "too_big", "Attachment exceeds 20 MB limit.");
        }

        scanBytes = opts.file.bytes;

        try {
            const processed = await processAttachment(
                opts.file.bytes,
                opts.file.filename,
                opts.file.mimeType
            );
            if (!processed) {
                throw new ApiError(400, "convert_failed", "Failed to convert attachment.");
            }
            attachPath = processed.attachPath;
            attachHash = processed.attachHash;
            scanContentType = processed.contentType;
            scanMimeType = processed.detectedMime;
            scanFilename = `upload${processed.detectedExt}`;
        } catch (err) {
            if (err instanceof ApiError) throw err;
            if (err instanceof MediaTooBigError) {
                throw new ApiError(400, "too_big", "Attachment exceeds 20 MB limit.");
            }
            if (err instanceof UnsupportedMediaError) {
                throw new ApiError(400, "supported_only", "Unsupported media format.");
            }
            throw new ApiError(400, "convert_failed", "Failed to convert attachment.");
        }
    } else if (opts.link) {
        attachLink = await resolveMediaUrl(opts.link);
        if (!attachLink) {
            throw new ApiError(400, "invalid_url", "URL does not resolve to supported media.");
        }

        const linkKind = getContentType(attachLink);
        if (linkKind === "audio") {
            let downloaded: { bytes: Buffer; filename: string; mimeType: string | null } | null;
            try {
                downloaded = await downloadUrlToBuffer(attachLink, UPLOAD_LIMIT);
            } catch (err) {
                if (err instanceof MediaTooBigError) {
                    throw new ApiError(400, "too_big", "Attachment exceeds 20 MB limit.");
                }
                throw new ApiError(400, "could_not_scan", "Could not download URL media.");
            }
            if (!downloaded) {
                throw new ApiError(400, "could_not_scan", "Could not download URL media.");
            }

            try {
                const processed = await processAttachment(
                    downloaded.bytes,
                    downloaded.filename,
                    downloaded.mimeType ?? "audio/mpeg"
                );
                if (!processed) {
                    throw new ApiError(400, "convert_failed", "Failed to convert attachment.");
                }
                attachPath = processed.attachPath;
                attachHash = processed.attachHash;
                attachLink = null;
            } catch (err) {
                if (err instanceof ApiError) throw err;
                if (err instanceof MediaTooBigError) {
                    throw new ApiError(400, "too_big", "Attachment exceeds 20 MB limit.");
                }
                if (err instanceof UnsupportedMediaError) {
                    throw new ApiError(400, "supported_only", "Unsupported media format.");
                }
                throw new ApiError(400, "convert_failed", "Failed to convert attachment.");
            }
        } else if (linkKind === "image" || linkKind === "video") {
            let downloaded: { bytes: Buffer; filename: string; mimeType: string | null } | null;
            try {
                downloaded = await downloadUrlToBuffer(attachLink, UPLOAD_LIMIT);
            } catch (err) {
                if (err instanceof MediaTooBigError) {
                    throw new ApiError(400, "too_big", "Attachment exceeds 20 MB limit.");
                }
                throw new ApiError(400, "could_not_scan", "Could not download URL media.");
            }
            if (!downloaded) {
                throw new ApiError(400, "could_not_scan", "Could not download URL media.");
            }
            const detected = detectMediaFormat(downloaded.bytes);
            if (
                !detected ||
                (detected.contentType !== "image" && detected.contentType !== "video")
            ) {
                throw new ApiError(
                    400,
                    "supported_only",
                    "URL does not resolve to supported image or video media."
                );
            }
            scanBytes = downloaded.bytes;
            scanContentType = detected.contentType;
            scanMimeType = detected.mime;
            scanFilename = `media${detected.ext}`;
        } else {
            embedPreview = await fetchEmbedPreview(attachLink).catch(() => null);
        }
    }

    const needsScan = Boolean(
        scanBytes &&
        scanFilename &&
        scanContentType &&
        csamScanNeeded(scanFilename, scanMimeType, scanContentType)
    );
    return {
        attachPath,
        attachHash,
        attachLink,
        embedPreview,
        scanBytes,
        scanFilename,
        scanContentType,
        scanMimeType,
        needsScan
    };
}

async function findDuplicateEgg(opts: {
    excludeId?: number;
    text: string | null;
    attachHash: string | null;
    attachLink: string | null;
}): Promise<number | null> {
    const checks: SQL[] = [];
    if (opts.attachHash) {
        checks.push(eq(egg.attachHash, opts.attachHash));
    }
    if (opts.attachLink) {
        checks.push(eq(egg.attachLink, opts.attachLink));
    }
    if (checks.length === 0 && opts.text !== null) {
        checks.push(and(eq(egg.text, opts.text), isNull(egg.attachHash), isNull(egg.attachLink))!);
    }
    if (checks.length === 0) return null;

    const combined = checks.length === 1 ? checks[0] : or(...checks)!;
    const where = opts.excludeId ? and(combined, sql`${egg.id} <> ${opts.excludeId}`) : combined;

    const [existing] = await db.select({ id: egg.id }).from(egg).where(where).limit(1);
    return existing?.id ?? null;
}

export interface CreateEggInput {
    creatorId: bigint;
    originId: bigint;
    channelId?: bigint | null;
    isNsfw?: boolean;
    text?: string | null;
    file?: { bytes: Buffer; filename: string; mimeType?: string | null } | null;
    link?: string | null;
    clearAttachment?: boolean;
    mediaCredit?: string | null;
    rating?: Rating | null;
    secret?: boolean | null;
    eggboard?: boolean | null;
    lang?: string | null;
    tags?: string | readonly string[] | null;
}

export async function createEgg(input: CreateEggInput): Promise<{
    egg: SerializedEgg;
    creator_egg_count: number;
}> {
    const { startScan, ...result } = await createEggWithScanHandle(input);
    startScan?.();
    return result;
}

export async function createEggWithScanHandle(input: CreateEggInput): Promise<{
    egg: SerializedEgg;
    creator_egg_count: number;
    startScan?: () => void;
}> {
    const cleanText = truncateEggText(input.text);
    const cleanLink = input.link?.trim() || null;
    const cleanMediaCredit = normalizeMediaCredit(input.mediaCredit);

    if (cleanText === null && !input.file && !cleanLink) {
        throw new ApiError(400, "empty_create", "Cannot create an empty Egg.");
    }
    if (input.file && cleanLink) {
        throw new ApiError(400, "toomanyattach", "Cannot use both file and link.");
    }

    const guildRow = await getOrCreateGuildRow(input.originId);
    let rating = input.rating ?? null;
    if (!rating) {
        rating =
            defaultChannelRatingFor(
                parseChannelRatingsJson(guildRow.channelRatingsRaw),
                input.channelId
            ) ?? "SAFE";
    }

    const allowedRatings = channelRatingsFor(guildRow, Boolean(input.isNsfw));
    if (!allowedRatings.includes(rating)) {
        throw new ApiError(403, "rating_not_allowed", "Rating is not allowed in this channel.");
    }

    let finalLang = langBase(guildRow.lang);
    if (input.lang) {
        finalLang = await checkLanguageAllowed(input.lang, guildRow);
    }

    const userRow = await getOrCreateUser(input.creatorId);
    if (userRow.banned) {
        throw new ApiError(403, "banned", "You are banned from creating Eggs.");
    }

    let validatedTags: string[] = [];
    if (input.tags !== undefined && input.tags !== null) {
        const tagCheck = validateTagsStrict(input.tags);
        if (!tagCheck.ok) {
            throw new ApiError(400, "invalid_tags", tagCheck.error);
        }
        validatedTags = tagCheck.tags;
    }

    const media = await prepareEggMedia({ file: input.file, link: cleanLink });
    let committed = false;

    try {
        const dupId = await findDuplicateEgg({
            text: cleanText,
            attachHash: media.attachHash,
            attachLink: media.attachLink
        });
        if (dupId !== null) {
            safeRemoveMedia(media.attachPath);
            throw new ApiError(409, "duplicate", `Duplicate of Egg #${dupId}.`, {
                egg_id: dupId
            });
        }

        const nowIso = new Date().toISOString();
        const [created] = await db
            .insert(egg)
            .values({
                text: cleanText,
                attachPath: media.attachPath,
                attachHash: media.attachHash,
                attachLink: media.attachLink,
                mediaCredit: cleanMediaCredit,
                embedPreview: media.embedPreview,
                lang: finalLang,
                rating,
                secret: Boolean(input.secret),
                eggboard: Boolean(input.eggboard),
                pendingScan: media.needsScan,
                tags: validatedTags,
                creatorId: input.creatorId,
                originId: input.originId,
                createdAt: nowIso,
                editedAt: nowIso
            })
            .returning();
        committed = true;

        const [[countRow], hydrated] = await Promise.all([
            db.select({ c: count() }).from(egg).where(eq(egg.creatorId, input.creatorId)),
            hydrateEggs([created])
        ]);

        const serialized = hydrated[0];
        let startScan: (() => void) | undefined;

        if (media.needsScan && media.scanBytes && media.scanFilename) {
            const scanBytes = media.scanBytes;
            const scanFilename = media.scanFilename;
            startScan = () =>
                scheduleCsamScan(created.id, scanBytes, scanFilename, {
                    expectedHash: created.attachHash,
                    expectedLink: created.attachLink,
                    guildId: input.originId,
                    actorId: input.creatorId,
                    creatorId: input.creatorId,
                    originId: input.originId,
                    isEdit: false,
                    contentType: media.scanContentType,
                    mimeType: media.scanMimeType
                });
        } else if (guildRow.logch) {
            void postGuildModLog(
                { logch: guildRow.logch, lang: guildRow.lang },
                {
                    id: created.id,
                    text: serialized.text,
                    attachPath: serialized.attach_path,
                    attachLink: serialized.attach_link,
                    mediaCredit: serialized.media_credit,
                    embedPreview: serialized.embed_preview,
                    rating: serialized.rating,
                    secret: serialized.secret,
                    eggboard: serialized.eggboard,
                    creatorId: created.creatorId,
                    creatorPublic: serialized.creator_public,
                    originId: created.originId,
                    originDescription: serialized.origin_description,
                    collectionsCount: serialized.collections_count,
                    voteScore: serialized.vote_score,
                    battleWinsCount: serialized.battle_wins_count,
                    battleLossesCount: serialized.battle_losses_count,
                    battleTiesCount: serialized.battle_ties_count
                },
                input.creatorId,
                false
            );
        }

        return {
            egg: serialized,
            creator_egg_count: Number(countRow?.c ?? 0),
            startScan
        };
    } catch (error) {
        if (!committed) safeRemoveMedia(media.attachPath);
        throw error;
    }
}

export interface EditEggInput {
    actorId: bigint;
    canManageOverride?: boolean;
    isGlobalMod?: boolean;
    bypassChannelRatingCheck?: boolean;
    notifyLog?: boolean;
    guildId?: bigint | null;
    isNsfw?: boolean;
    text?: string | null;
    hasText?: boolean;
    file?: { bytes: Buffer; filename: string; mimeType?: string | null } | null;
    link?: string | null;
    clearAttachment?: boolean;
    mediaCredit?: string | null;
    hasMediaCredit?: boolean;
    rating?: Rating | null;
    secret?: boolean | null;
    lang?: string | null;
    tags?: string | readonly string[] | null;
    hasTags?: boolean;
}

export async function editEgg(id: number, input: EditEggInput): Promise<SerializedEgg> {
    const hasLink = input.link !== undefined && input.link !== null && input.link.trim() !== "";
    const hasFile = Boolean(input.file);
    const requestedClearAttachment = Boolean(input.clearAttachment) && !hasFile && !hasLink;
    const hasText = Boolean(input.hasText || (input.text !== undefined && input.text !== null));
    const hasMediaCredit = Boolean(
        input.hasMediaCredit || (input.mediaCredit !== undefined && input.mediaCredit !== null)
    );
    const hasTags = Boolean(input.hasTags || (input.tags !== undefined && input.tags !== null));

    if (
        !hasText &&
        !hasFile &&
        !hasLink &&
        !requestedClearAttachment &&
        !hasMediaCredit &&
        !hasTags &&
        input.secret === undefined &&
        input.rating === undefined &&
        input.lang === undefined
    ) {
        throw new ApiError(400, "empty_edit", "You did not specify any edits.");
    }

    if (hasFile && hasLink) {
        throw new ApiError(400, "toomanyattach", "Cannot use both file and link.");
    }

    const guildRow = input.guildId ? await getOrCreateGuildRow(input.guildId) : null;

    if (input.rating !== undefined && input.rating !== null && !input.bypassChannelRatingCheck) {
        const allowed = channelRatingsFor(guildRow, Boolean(input.isNsfw));
        if (!allowed.includes(input.rating)) {
            throw new ApiError(403, "rating_not_allowed", "Rating is not allowed in this channel.");
        }
    }

    let finalLang: string | undefined;
    if (input.lang !== undefined && input.lang !== null && input.lang !== "") {
        finalLang = await checkLanguageAllowed(input.lang, input.isGlobalMod ? null : guildRow);
    }

    const userRow = await getOrCreateUser(input.actorId);
    if (userRow.banned && !input.isGlobalMod) {
        throw new ApiError(403, "banned", "You are banned from editing Eggs.");
    }

    const existing = await getEggRowById(id);
    if (!existing) {
        throw new ApiError(404, "not_found", `Egg #${id} does not exist.`, { egg_id: id });
    }

    if (!input.canManageOverride && existing.creatorId !== input.actorId) {
        throw new ApiError(403, "cannot", "You don't have permission to manage this Egg.");
    }

    const clearAttachment = resolveEditedAttachmentClear({
        requestedClear: requestedClearAttachment,
        hasFile,
        hasLink,
        existingAttachPath: existing.attachPath,
        existingAttachLink: existing.attachLink
    });

    if (
        !hasText &&
        !hasFile &&
        !hasLink &&
        !clearAttachment &&
        !hasMediaCredit &&
        !hasTags &&
        input.secret === undefined &&
        input.rating === undefined &&
        input.lang === undefined
    ) {
        throw new ApiError(400, "empty_edit", "You did not specify any edits.");
    }

    let nextTags = existing.tags ?? [];
    if (hasTags) {
        const tagCheck = validateTagsStrict(input.tags);
        if (!tagCheck.ok) {
            throw new ApiError(400, "invalid_tags", tagCheck.error);
        }
        nextTags = tagCheck.tags;
    }

    const nextText = hasText ? truncateEggText(input.text) : existing.text;
    const cleanLink = hasLink ? input.link!.trim() : null;
    const nextMediaCredit = hasMediaCredit
        ? normalizeMediaCredit(input.mediaCredit)
        : existing.mediaCredit;

    const media =
        hasFile || hasLink ? await prepareEggMedia({ file: input.file, link: cleanLink }) : null;

    const nextAttachPath = clearAttachment ? null : media ? media.attachPath : existing.attachPath;
    const nextAttachHash = clearAttachment ? null : media ? media.attachHash : existing.attachHash;
    const nextAttachLink = clearAttachment ? null : media ? media.attachLink : existing.attachLink;
    const nextEmbedPreview = clearAttachment
        ? null
        : media
          ? media.embedPreview
          : existing.embedPreview;
    const nextPendingScan = clearAttachment
        ? false
        : media
          ? media.needsScan
          : existing.pendingScan;

    if (nextText === null && !nextAttachPath && !nextAttachLink) {
        if (media) safeRemoveMedia(media.attachPath);
        throw new ApiError(400, "empty_create", "An Egg cannot become completely empty.");
    }

    let committed = false;

    try {
        const dupId = await findDuplicateEgg({
            excludeId: id,
            text: nextText,
            attachHash: nextAttachHash,
            attachLink: nextAttachLink
        });

        if (dupId !== null) {
            if (media) safeRemoveMedia(media.attachPath);
            throw new ApiError(409, "duplicate", `Duplicate of Egg #${dupId}.`, {
                egg_id: dupId
            });
        }

        const oldAttachPath = existing.attachPath;
        const [updated] = await db
            .update(egg)
            .set({
                text: nextText,
                attachPath: nextAttachPath,
                attachHash: nextAttachHash,
                attachLink: nextAttachLink,
                mediaCredit: nextMediaCredit,
                embedPreview: nextEmbedPreview,
                pendingScan: nextPendingScan,
                rating: input.rating ?? existing.rating,
                secret:
                    input.secret !== undefined && input.secret !== null
                        ? input.secret
                        : existing.secret,
                lang: finalLang ?? existing.lang,
                tags: nextTags,
                editedAt: new Date().toISOString()
            })
            .where(eq(egg.id, id))
            .returning();
        if (!updated) {
            throw new ApiError(404, "not_found", `Egg #${id} does not exist.`, { egg_id: id });
        }
        committed = true;

        if ((media || clearAttachment) && oldAttachPath && oldAttachPath !== nextAttachPath) {
            safeRemoveMedia(oldAttachPath);
        }
        if (media || clearAttachment) {
            removeCachedEggAudioLink(id);
        }

        const enriched = await ensureEggEmbedPreview(updated);
        const [serialized] = await hydrateEggs([enriched]);

        const logGuildIds = new Set<bigint>();
        if (input.notifyLog !== false) {
            if (updated.originId !== null) logGuildIds.add(updated.originId);
            if (input.guildId) logGuildIds.add(input.guildId);
        }

        if (media?.needsScan && media.scanBytes && media.scanFilename) {
            const ids = [...logGuildIds];
            scheduleCsamScan(updated.id, media.scanBytes, media.scanFilename, {
                expectedHash: updated.attachHash,
                expectedLink: updated.attachLink,
                guildId: ids[0] ?? null,
                extraLogGuildId: ids[1] ?? null,
                actorId: input.actorId,
                creatorId: updated.creatorId,
                originId: updated.originId,
                isEdit: true,
                contentType: media.scanContentType,
                mimeType: media.scanMimeType
            });
        } else if (!updated.pendingScan && logGuildIds.size > 0) {
            const logEggPayload = {
                id: updated.id,
                text: serialized.text,
                attachPath: serialized.attach_path,
                attachLink: serialized.attach_link,
                mediaCredit: serialized.media_credit,
                embedPreview: serialized.embed_preview,
                rating: serialized.rating,
                secret: serialized.secret,
                eggboard: serialized.eggboard,
                creatorId: updated.creatorId,
                creatorPublic: serialized.creator_public,
                originId: updated.originId,
                originDescription: serialized.origin_description,
                collectionsCount: serialized.collections_count,
                voteScore: serialized.vote_score,
                battleWinsCount: serialized.battle_wins_count,
                battleLossesCount: serialized.battle_losses_count,
                battleTiesCount: serialized.battle_ties_count
            };

            for (const targetGid of logGuildIds) {
                const logGuildRow =
                    guildRow?.id === targetGid ? guildRow : await findGuildRow(targetGid);
                if (!logGuildRow?.logch) continue;
                const allowManageButtons =
                    updated.originId === null || targetGid === updated.originId;
                void postGuildModLog(
                    { logch: logGuildRow.logch, lang: logGuildRow.lang },
                    logEggPayload,
                    input.actorId,
                    true,
                    { allowManageButtons }
                );
            }
        }

        return serialized;
    } catch (error) {
        if (!committed && media) safeRemoveMedia(media.attachPath);
        throw error;
    }
}

export async function deleteEggById(id: number): Promise<boolean> {
    const existing = await getEggRowById(id);
    if (!existing) return false;

    await db.delete(egg).where(eq(egg.id, id));
    safeRemoveMedia(existing.attachPath);
    removeCachedEggAudioLink(id);
    return true;
}

export async function voteEgg(
    eggId: number,
    voterId: bigint,
    value: VoteValue
): Promise<{
    egg: SerializedEgg;
    vote_score: number;
    my_vote: EffectiveVote;
    action: VoteAction;
}> {
    const voter = await getOrCreateUser(voterId);
    if (voter.banned) {
        throw new ApiError(403, "banned", "You are banned from voting on Eggs.");
    }

    const txResult = await db.transaction(async (tx) => {
        const [target] = await tx
            .select()
            .from(egg)
            .where(eq(egg.id, eggId))
            .for("update")
            .limit(1);

        if (!target || target.pendingScan) {
            throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, {
                egg_id: eggId
            });
        }

        const [existing] = await tx
            .select()
            .from(eggVote)
            .where(and(eq(eggVote.eggId, eggId), eq(eggVote.voterId, voterId)))
            .limit(1);

        const previousVote: EffectiveVote = existing ? (existing.value === 1 ? 1 : -1) : 0;
        const { nextVote, action } = resolveVoteTransition(previousVote, value);

        if (nextVote === 0) {
            await tx
                .delete(eggVote)
                .where(and(eq(eggVote.eggId, eggId), eq(eggVote.voterId, voterId)));
        } else if (existing) {
            await tx
                .update(eggVote)
                .set({ value: nextVote, updatedAt: new Date().toISOString() })
                .where(eq(eggVote.id, existing.id));
        } else {
            await tx.insert(eggVote).values({ eggId, voterId, value: nextVote });
        }

        const [sumRow] = await tx
            .select({ score: sql<number>`coalesce(sum(${eggVote.value}), 0)::int` })
            .from(eggVote)
            .where(eq(eggVote.eggId, eggId));
        const voteScore = Number(sumRow?.score ?? 0);

        const [updatedRow] = await tx
            .update(egg)
            .set({ voteScore })
            .where(eq(egg.id, eggId))
            .returning();

        return { updatedRow, voteScore, nextVote, action };
    });

    const [hydrated] = await hydrateEggs([txResult.updatedRow], voterId);
    if (txResult.action !== "removed" && txResult.voteScore > 0) {
        void checkVoteMilestone(eggId, txResult.voteScore);
    }
    return {
        egg: hydrated,
        vote_score: txResult.voteScore,
        my_vote: txResult.nextVote,
        action: txResult.action
    };
}

export async function rollDailyEgg(userId: bigint): Promise<{
    egg: SerializedEgg | null;
    collected: boolean;
}> {
    const userRow = await getOrCreateUser(userId);
    const collectedIds = await getUserCollectedIds(userId);
    const allowed = allowedDailyRatings(userRow);

    let result = await pickRandomEgg({
        excludeIds: collectedIds,
        secretChance: 0.25,
        allowedRatings: allowed,
        collectForUserId: userId
    });

    if (!result.egg) {
        result = await pickRandomEgg({
            excludeIds: collectedIds,
            secretChance: 1.0,
            allowedRatings: allowed,
            collectForUserId: userId
        });
    }

    if (!result.egg) {
        result = await pickRandomEgg({
            secretChance: 0.25,
            allowedRatings: allowed,
            collectForUserId: userId
        });
    }

    return result;
}

export async function claimAutoDropEgg(opts: {
    messageId: bigint;
    guildId: bigint;
    eggId: number;
    userId: bigint;
}): Promise<{
    claimed: boolean;
    already_claimed: boolean;
    already_owned: boolean;
    claimed_by_user_id: string | null;
}> {
    const claimer = await getOrCreateUser(opts.userId);
    if (claimer.banned) {
        throw new ApiError(403, "banned", "You are banned from collecting Eggs.");
    }

    const outcome = await db.transaction(async (tx) => {
        const [target] = await tx
            .select({ id: egg.id, pendingScan: egg.pendingScan })
            .from(egg)
            .where(eq(egg.id, opts.eggId))
            .limit(1);

        if (!target || target.pendingScan) {
            throw new ApiError(404, "not_found", `Egg #${opts.eggId} does not exist.`, {
                egg_id: opts.eggId
            });
        }

        const [existingClaim] = await tx
            .select({ claimedByUserId: autoDropClaim.claimedByUserId })
            .from(autoDropClaim)
            .where(eq(autoDropClaim.messageId, opts.messageId))
            .limit(1);

        if (existingClaim) {
            return {
                claimed: false,
                already_claimed: true,
                already_owned: false,
                claimed_by_user_id: existingClaim.claimedByUserId.toString(),
                newly_collected: false
            };
        }

        const [existingOwned] = await tx
            .select({ eggId: userCollectedEggs.eggId })
            .from(userCollectedEggs)
            .where(
                and(
                    eq(userCollectedEggs.userId, opts.userId),
                    eq(userCollectedEggs.eggId, opts.eggId)
                )
            )
            .limit(1);

        if (existingOwned) {
            return {
                claimed: false,
                already_claimed: false,
                already_owned: true,
                claimed_by_user_id: null,
                newly_collected: false
            };
        }

        const claimInserted = await tx
            .insert(autoDropClaim)
            .values({
                messageId: opts.messageId,
                guildId: opts.guildId,
                eggId: opts.eggId,
                claimedByUserId: opts.userId
            })
            .onConflictDoNothing()
            .returning({ messageId: autoDropClaim.messageId });

        if (claimInserted.length === 0) {
            const [winner] = await tx
                .select({ claimedByUserId: autoDropClaim.claimedByUserId })
                .from(autoDropClaim)
                .where(eq(autoDropClaim.messageId, opts.messageId))
                .limit(1);
            return {
                claimed: false,
                already_claimed: true,
                already_owned: false,
                claimed_by_user_id: winner?.claimedByUserId.toString() ?? null,
                newly_collected: false
            };
        }

        const collectedInserted = await tx
            .insert(userCollectedEggs)
            .values({ userId: opts.userId, eggId: opts.eggId })
            .onConflictDoNothing()
            .returning({ eggId: userCollectedEggs.eggId });

        return {
            claimed: true,
            already_claimed: false,
            already_owned: false,
            claimed_by_user_id: opts.userId.toString(),
            newly_collected: collectedInserted.length > 0
        };
    });

    if (outcome.newly_collected) {
        void checkCollectionMilestone(opts.eggId);
    }

    return {
        claimed: outcome.claimed,
        already_claimed: outcome.already_claimed,
        already_owned: outcome.already_owned,
        claimed_by_user_id: outcome.claimed_by_user_id
    };
}
