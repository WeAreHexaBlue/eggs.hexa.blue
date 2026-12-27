import {
    and,
    asc,
    count,
    desc,
    eq,
    gte,
    inArray,
    lte,
    notInArray,
    or,
    sql,
    type SQL
} from "drizzle-orm";
import type { EggSortOption } from "$lib/web-app";

import { db } from "$lib/server/db";
import { parsePgInt4Id } from "$lib/server/db/helpers";
import {
    egg,
    guildFilteredEggs,
    userCollectedEggs,
    userFavoriteEggs,
    type Rating
} from "$lib/server/db/bot-schema";
import { ApiError } from "$lib/server/api/http";
import { buildMmrBandBounds } from "$lib/server/egg-voting";
import { checkCollectionMilestone } from "$lib/server/services/notifications";
import { langBase } from "$lib/server/languages";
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
    parseTagQuery
} from "$lib/server/tags";
import { channelRatingsFor, findGuildRow, getOrCreateGuildRow } from "$lib/server/services/guilds";
import { getOrCreateUser } from "$lib/server/services/users";
import { ensureEggEmbedPreview } from "./embed-preview";
import {
    getEggRowById,
    hasUserCollectedEgg,
    hydrateEggs,
    type EggRow,
    type SerializedEgg
} from "./hydration";
import {
    guildLangMatchesSql,
    notFilteredInGuildSql,
    secretAccessibleByUserSql
} from "./visibility";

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
        conditions.push(notFilteredInGuildSql(opts.guildId));
        if (guildRow && !guildRow.allowExtLang) {
            conditions.push(guildLangMatchesSql(guildRow.lang));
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
        const [picked] = await db
            .select()
            .from(egg)
            .where(where)
            .orderBy(asc(egg.id))
            .offset(offset)
            .limit(1);
        if (picked) return picked;

        // Concurrent deletion can empty a high random offset; fall back to offset 0.
        const [fallback] = await db.select().from(egg).where(where).orderBy(asc(egg.id)).limit(1);
        return fallback ?? null;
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
        if (opts.guildId && !guildRow) {
            await getOrCreateGuildRow(opts.guildId);
        }
        const inserted = await db
            .insert(userCollectedEggs)
            .values({
                userId: opts.collectForUserId,
                eggId: picked.id,
                guildId: opts.guildId ?? null
            })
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
        conditions.push(notFilteredInGuildSql(opts.guildId));
        if (guildRow && !guildRow.allowExtLang) {
            conditions.push(guildLangMatchesSql(guildRow.lang));
        }
    }

    const [latest] = await db
        .select()
        .from(egg)
        .where(and(...conditions))
        .orderBy(desc(egg.createdAt), desc(egg.id))
        .limit(1);

    if (!latest) return null;
    const enriched = await ensureEggEmbedPreview(latest);
    const [hydrated] = await hydrateEggs([enriched], opts.viewerUserId);
    return hydrated;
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

        const missingCode =
            opts.mode === "collected"
                ? "not_collected"
                : opts.mode === "favorites"
                  ? "not_favorited"
                  : opts.mode === "created"
                    ? "not_created"
                    : "not_found";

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
            throw new ApiError(404, missingCode, `Egg #${opts.checkId} not found.`, {
                egg_id: opts.checkId
            });
        }

        if (opts.mode === "all") {
            if (found.secret && !(opts.isGlobalMod && opts.includeSecret === true)) {
                throw new ApiError(404, missingCode, `Egg #${opts.checkId} not found.`, {
                    egg_id: opts.checkId
                });
            }
            if (opts.guildId) {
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
                        { egg_id: found.id }
                    );
                }
            }
        } else if (opts.mode === "favorites" && opts.userId && found.secret && !opts.isGlobalMod) {
            // Even for bot calls (/favorites list), favorited eggs promoted to secret later
            // stay hidden unless the user created or collected them.
            const isCreator = found.creatorId === opts.userId;
            const isCollected = isCreator || (await hasUserCollectedEgg(opts.userId, found.id));
            if (!isCollected || opts.includeSecret === false) {
                throw new ApiError(404, missingCode, `Egg #${opts.checkId} not found.`, {
                    egg_id: opts.checkId
                });
            }
        } else if (found.secret && opts.includeSecret === false) {
            throw new ApiError(404, missingCode, `Egg #${opts.checkId} not found.`, {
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
        conditions.push(guildLangMatchesSql(opts.lang));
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
        const parsedId = parsePgInt4Id(textQuery);
        if (parsedId !== null) {
            pred.push(eq(egg.id, parsedId));
        }
        conditions.push(pred.length === 1 ? pred[0] : or(...pred)!);
    }

    if (opts.mode === "all") {
        conditions.push(eq(egg.secret, false));
        if (opts.guildId) {
            conditions.push(notFilteredInGuildSql(opts.guildId));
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
        conditions.push(guildLangMatchesSql(guildRow.lang));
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
        // Enforce ownership/collection for secret favorited eggs regardless of isBot.
        if (opts.includeSecret !== false && !opts.isGlobalMod) {
            favConditions.push(secretAccessibleByUserSql(opts.userId));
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
    const allowedRatings = channelRatingsFor(guildRow, Boolean(opts.isNsfw));
    const parsedId = parsePgInt4Id(query);

    let exactIdEgg: SerializedEgg | null = null;
    let jumpEggId: number | null = null;
    if (parsedId !== null) {
        const [candidateRow] = await db
            .select()
            .from(egg)
            .where(
                and(
                    eq(egg.id, parsedId),
                    eq(egg.pendingScan, false),
                    eq(egg.secret, false),
                    ...(allowedRatings.length > 0
                        ? [inArray(egg.rating, allowedRatings)]
                        : [sql`false`]),
                    ...(opts.guildId ? [notFilteredInGuildSql(opts.guildId)] : []),
                    ...(guildRow && !guildRow.allowExtLang
                        ? [guildLangMatchesSql(guildRow.lang)]
                        : []),
                    ...(opts.rating ? [eq(egg.rating, opts.rating)] : []),
                    ...(opts.lang ? [guildLangMatchesSql(opts.lang)] : []),
                    ...(tagQuery ? buildTagQuerySql(egg.tags, tagQuery) : []),
                    ...(opts.eggboardOnly ? [eq(egg.eggboard, true)] : [])
                )
            )
            .limit(1);
        if (candidateRow) {
            const [hydrated] = await hydrateEggs([candidateRow], opts.viewerUserId);
            if (hydrated) {
                exactIdEgg = hydrated;
                jumpEggId = hydrated.id;
            }
        }
    }

    // Push rating, lang, tag, and eggboard filters into SQL BEFORE the 500-row cap.
    const matched = await searchEggs({
        query,
        guildId: opts.guildId ?? null,
        isNsfw: Boolean(opts.isNsfw),
        rating: opts.rating ?? null,
        lang: opts.lang ?? null,
        tag: rawTag || null,
        eggboardOnly: Boolean(opts.eggboardOnly),
        limit: 500,
        viewerUserId: opts.viewerUserId
    });

    const merged = exactIdEgg
        ? [exactIdEgg, ...matched.filter((item) => item.id !== exactIdEgg.id)]
        : matched;

    const filtered = merged.filter((item) => {
        if (tagQuery && !matchesTagQuery(item.tags, tagQuery)) return false;
        return true;
    });

    const sort = opts.sort ?? "newest";
    filtered.sort((a, b) => {
        if (exactIdEgg) {
            if (a.id === exactIdEgg.id) return -1;
            if (b.id === exactIdEgg.id) return 1;
        }
        if (sort === "oldest") return a.id - b.id;
        if (sort === "top_voted") return b.vote_score - a.vote_score || b.id - a.id;
        if (sort === "most_collected") {
            return b.collections_count - a.collections_count || b.id - a.id;
        }
        return b.id - a.id;
    });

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
    rating?: Rating | null;
    lang?: string | null;
    tag?: string | null;
    eggboardOnly?: boolean;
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
    if (opts.rating && !allowed.includes(opts.rating)) return [];

    const conditions: SQL[] = [
        eq(egg.secret, false),
        eq(egg.pendingScan, false),
        inArray(egg.rating, allowed)
    ];

    if (opts.rating) {
        conditions.push(eq(egg.rating, opts.rating));
    }
    if (opts.lang) {
        conditions.push(guildLangMatchesSql(opts.lang));
    }
    if (opts.eggboardOnly) {
        conditions.push(eq(egg.eggboard, true));
    }
    if (guildRow && !guildRow.allowExtLang) {
        conditions.push(guildLangMatchesSql(guildRow.lang));
    }
    if (tagQuery) {
        conditions.push(...buildTagQuerySql(egg.tags, tagQuery));
    }
    if (opts.guildId) {
        conditions.push(notFilteredInGuildSql(opts.guildId));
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
        .orderBy(desc(egg.id))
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
            return b.id - a.id;
        });
    } else {
        const fetched = await db.transaction(async (tx) => {
            await tx.execute(
                sql`SELECT set_config('pg_trgm.word_similarity_threshold', ${String(FUZZY_THRESHOLD)}, true)`
            );
            return tx
                .select()
                .from(egg)
                .where(and(...conditions, sql`${egg.text} %> ${query}`))
                .orderBy(sql`${egg.text} <->> ${query}`)
                .limit(FUZZY_LIMIT);
        });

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
                return b.row.id - a.row.id;
            });

        matched = scored.map((item) => item.row);
    }

    if (matched.length === 0) return [];

    return hydrateEggs(matched.slice(0, max), opts.viewerUserId);
}
