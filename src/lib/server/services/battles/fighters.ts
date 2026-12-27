import { and, asc, count, eq, inArray, notInArray, or, sql, type SQL } from "drizzle-orm";

import { db } from "$lib/server/db";
import { egg, guildFilteredEggs, userCollectedEggs, type Rating } from "$lib/server/db/bot-schema";
import { ApiError } from "$lib/server/api/http";
import { pickMmrCandidateId } from "$lib/server/egg-voting";
import { langBase } from "$lib/server/languages";
import { channelRatingsFor, findGuildRow } from "$lib/server/services/guilds";
import {
    ensureEggEmbedPreview,
    getEggRowById,
    guildLangMatchesSql,
    hydrateEggs,
    notFilteredInGuildSql,
    type SerializedEgg
} from "$lib/server/services/eggs";

export function fightPoolExistsSql(userId: bigint): SQL {
    return or(
        eq(egg.creatorId, userId),
        sql`EXISTS (SELECT 1 FROM user_collected_eggs uce WHERE uce.user_id = ${userId} AND uce.egg_id = ${egg.id})`
    )!;
}

export async function isEggInUserFightPool(userId: bigint, eggId: number): Promise<boolean> {
    const [row] = await db
        .select({ id: egg.id })
        .from(egg)
        .where(and(eq(egg.id, eggId), fightPoolExistsSql(userId)))
        .limit(1);
    return Boolean(row);
}

export async function fightPoolIds(userId: bigint): Promise<number[]> {
    const [created, collected] = await Promise.all([
        db.select({ id: egg.id }).from(egg).where(eq(egg.creatorId, userId)),
        db
            .select({ id: userCollectedEggs.eggId })
            .from(userCollectedEggs)
            .where(eq(userCollectedEggs.userId, userId))
    ]);

    const seen = new Set<number>();
    for (const r of created) seen.add(r.id);
    for (const r of collected) seen.add(r.id);
    return [...seen];
}

export async function checkFighterEgg(opts: {
    eggId: number;
    guildId?: bigint | null;
    isNsfw?: boolean;
    allowSecret?: boolean;
    allowedRatings?: Rating[];
}): Promise<SerializedEgg> {
    const row = await getEggRowById(opts.eggId);
    if (!row || row.pendingScan) {
        throw new ApiError(404, "not_found", `Egg #${opts.eggId} does not exist.`, {
            egg_id: opts.eggId
        });
    }

    if (!opts.allowSecret && row.secret) {
        throw new ApiError(403, "secret", `Egg #${opts.eggId} is secret.`, {
            egg_id: opts.eggId
        });
    }

    const guildRow = opts.guildId ? await findGuildRow(opts.guildId) : null;
    const allowed = opts.allowedRatings ?? channelRatingsFor(guildRow, Boolean(opts.isNsfw));
    if (!allowed.includes(row.rating)) {
        throw new ApiError(
            403,
            "rating_not_allowed",
            `Egg #${opts.eggId}'s rating is not allowed in this channel.`,
            { egg_id: opts.eggId }
        );
    }

    if (guildRow && opts.guildId) {
        const [filtered] = await db
            .select({ eggId: guildFilteredEggs.eggId })
            .from(guildFilteredEggs)
            .where(
                and(
                    eq(guildFilteredEggs.guildId, opts.guildId),
                    eq(guildFilteredEggs.eggId, opts.eggId)
                )
            )
            .limit(1);

        if (filtered) {
            throw new ApiError(403, "filtered", `Egg #${opts.eggId} is filtered in this server.`, {
                egg_id: opts.eggId
            });
        }

        if (!guildRow.allowExtLang && langBase(row.lang) !== langBase(guildRow.lang)) {
            throw new ApiError(
                403,
                "lang_not_allowed",
                `Egg #${opts.eggId}'s language is not allowed in this server.`,
                { egg_id: opts.eggId }
            );
        }
    }

    const enriched = await ensureEggEmbedPreview(row);
    const [hydrated] = await hydrateEggs([enriched]);
    return hydrated;
}

export async function pickUserFighterEgg(opts: {
    userId: bigint;
    eggId?: number | null;
    guildId?: bigint | null;
    isNsfw?: boolean;
    excludeIds?: number[];
    targetVoteScore?: number | null;
    allowSecret?: boolean;
    allowedRatings?: Rating[];
}): Promise<SerializedEgg> {
    const allowSecret = opts.allowSecret !== false;

    if (opts.eggId !== undefined && opts.eggId !== null) {
        if (opts.excludeIds?.includes(opts.eggId)) {
            throw new ApiError(400, "same_egg", "Both fighters can't be the same Egg.");
        }
        if (!(await isEggInUserFightPool(opts.userId, opts.eggId))) {
            throw new ApiError(
                403,
                "not_your_egg",
                `Egg #${opts.eggId} was neither created nor collected by you.`,
                { egg_id: opts.eggId }
            );
        }

        return checkFighterEgg({
            eggId: opts.eggId,
            guildId: opts.guildId,
            isNsfw: opts.isNsfw,
            allowSecret,
            allowedRatings: opts.allowedRatings
        });
    }

    const guildRow = opts.guildId ? await findGuildRow(opts.guildId) : null;
    const allowed = opts.allowedRatings ?? channelRatingsFor(guildRow, Boolean(opts.isNsfw));
    if (allowed.length === 0) {
        throw new ApiError(404, "empty_pool", "You don't have any Eggs that can fight.");
    }

    const conditions: SQL[] = [
        fightPoolExistsSql(opts.userId),
        eq(egg.pendingScan, false),
        inArray(egg.rating, allowed)
    ];

    if (!allowSecret) {
        conditions.push(eq(egg.secret, false));
    }
    if (opts.excludeIds && opts.excludeIds.length > 0) {
        conditions.push(notInArray(egg.id, opts.excludeIds));
    }
    if (opts.guildId) {
        conditions.push(notFilteredInGuildSql(opts.guildId));
        if (guildRow && !guildRow.allowExtLang) {
            conditions.push(guildLangMatchesSql(guildRow.lang));
        }
    }

    const where = and(...conditions);
    let picked: typeof egg.$inferSelect | undefined;

    if (opts.targetVoteScore !== undefined && opts.targetVoteScore !== null) {
        const candidates = await db
            .select({ id: egg.id, voteScore: egg.voteScore })
            .from(egg)
            .where(where);
        const pickedId = pickMmrCandidateId(opts.targetVoteScore, candidates);
        if (pickedId === null) {
            throw new ApiError(404, "empty_pool", "You don't have any Eggs that can fight.");
        }
        picked = (await getEggRowById(pickedId)) ?? undefined;
    } else {
        const [countRow] = await db.select({ c: count() }).from(egg).where(where);
        const total = Number(countRow?.c ?? 0);
        if (total === 0) {
            throw new ApiError(404, "empty_pool", "You don't have any Eggs that can fight.");
        }

        const offset = Math.floor(Math.random() * total);
        [picked] = await db
            .select()
            .from(egg)
            .where(where)
            .orderBy(asc(egg.id))
            .offset(offset)
            .limit(1);
        if (!picked) {
            [picked] = await db.select().from(egg).where(where).orderBy(asc(egg.id)).limit(1);
        }
    }

    if (!picked) {
        throw new ApiError(404, "empty_pool", "You don't have any Eggs that can fight.");
    }

    const enriched = await ensureEggEmbedPreview(picked);
    const [hydrated] = await hydrateEggs([enriched]);
    return hydrated;
}
