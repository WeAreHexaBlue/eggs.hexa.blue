import { and, asc, count, eq, inArray } from "drizzle-orm";

import { db } from "$lib/server/db";
import {
    duser,
    egg,
    guildFilteredEggs,
    userCollectedEggs,
    userFavoriteEggs,
    userShowcaseEggs
} from "$lib/server/db/bot-schema";
import { ApiError } from "$lib/server/api/http";
import {
    canFavoriteEgg,
    canPinShowcaseEgg,
    isEggVisibleInShowcase,
    showcaseSlotLimit,
    sliceShowcasePins
} from "$lib/server/carton";
import { langBase } from "$lib/server/languages";
import {
    getEggRowById,
    hasUserCollectedEgg,
    hydrateEggs,
    redactEggForViewer,
    type SerializedEgg
} from "$lib/server/services/eggs";
import { channelRatingsFor, findGuildRow } from "$lib/server/services/guilds";
import { getOrCreateUser } from "$lib/server/services/users";
import { resolveWebUserProfiles, type WebUserProfile } from "$lib/server/web-profiles";

export interface EggCartonFlags {
    is_favorite: boolean;
    is_pinned: boolean;
    can_pin: boolean;
    showcase_count: number;
    showcase_limit: number;
}

export interface ShowcasePayload {
    eggs: SerializedEgg[];
    creator_profiles: Record<string, WebUserProfile>;
    total_saved: number;
    active_limit: number;
    hidden_count: number;
}

export async function getUserEggCartonFlags(
    userId: bigint,
    eggId: number,
    opts: {
        isSupporter: boolean;
        isCreator: boolean;
        isCollector: boolean;
        isGlobalMod: boolean;
        pendingScan: boolean;
    }
): Promise<EggCartonFlags> {
    const [[favRow], [pinRow], [pinCountRow]] = await Promise.all([
        db
            .select({ eggId: userFavoriteEggs.eggId })
            .from(userFavoriteEggs)
            .where(and(eq(userFavoriteEggs.userId, userId), eq(userFavoriteEggs.eggId, eggId)))
            .limit(1),
        db
            .select({ eggId: userShowcaseEggs.eggId })
            .from(userShowcaseEggs)
            .where(and(eq(userShowcaseEggs.userId, userId), eq(userShowcaseEggs.eggId, eggId)))
            .limit(1),
        db.select({ c: count() }).from(userShowcaseEggs).where(eq(userShowcaseEggs.userId, userId))
    ]);

    return {
        is_favorite: Boolean(favRow),
        is_pinned: Boolean(pinRow),
        can_pin: canPinShowcaseEgg({
            eggExists: true,
            pendingScan: opts.pendingScan,
            isCreator: opts.isCreator,
            isCollector: opts.isCollector,
            isGlobalMod: opts.isGlobalMod
        }),
        showcase_count: Number(pinCountRow?.c ?? 0),
        showcase_limit: showcaseSlotLimit(opts.isSupporter)
    };
}

export async function favoriteEgg(
    userId: bigint,
    eggId: number,
    opts: { isGlobalMod?: boolean } = {}
): Promise<{ favorited: boolean }> {
    const target = await getEggRowById(eggId);
    const isCreator = target !== null && target.creatorId === userId;
    const isCollector =
        target !== null && !isCreator && target.secret
            ? await hasUserCollectedEgg(userId, eggId)
            : false;

    if (
        !target ||
        !canFavoriteEgg({
            eggExists: true,
            pendingScan: target.pendingScan,
            secret: target.secret,
            isCreator,
            isCollector,
            isGlobalMod: Boolean(opts.isGlobalMod)
        })
    ) {
        throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, { egg_id: eggId });
    }

    await getOrCreateUser(userId);
    await db.insert(userFavoriteEggs).values({ userId, eggId }).onConflictDoNothing();

    return { favorited: true };
}

export async function unfavoriteEgg(
    userId: bigint,
    eggId: number
): Promise<{ favorited: boolean; removed: boolean }> {
    const deleted = await db
        .delete(userFavoriteEggs)
        .where(and(eq(userFavoriteEggs.userId, userId), eq(userFavoriteEggs.eggId, eggId)))
        .returning({ eggId: userFavoriteEggs.eggId });
    return { favorited: false, removed: deleted.length > 0 };
}

export async function pinShowcaseEgg(
    userId: bigint,
    eggId: number,
    opts: { isSupporter: boolean; isGlobalMod?: boolean }
): Promise<{ pinned: boolean; showcase_count: number; showcase_limit: number }> {
    const target = await getEggRowById(eggId);
    if (!target || target.pendingScan) {
        throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, { egg_id: eggId });
    }

    const isCreator = target.creatorId === userId;
    const isCollector = !isCreator ? await hasUserCollectedEgg(userId, eggId) : false;
    if (target.secret && !isCreator && !isCollector && !opts.isGlobalMod) {
        throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, { egg_id: eggId });
    }
    if (
        !canPinShowcaseEgg({
            eggExists: true,
            pendingScan: target.pendingScan,
            secret: target.secret,
            isCreator,
            isCollector,
            isGlobalMod: Boolean(opts.isGlobalMod)
        })
    ) {
        throw new ApiError(
            403,
            "not_owned",
            "You can only pin Eggs that you have collected or created."
        );
    }

    const limit = showcaseSlotLimit(opts.isSupporter);
    await getOrCreateUser(userId);

    const showcaseCount = await db.transaction(async (tx) => {
        await tx.select({ id: duser.id }).from(duser).where(eq(duser.id, userId)).for("update");

        const existingPins = await tx
            .select({ eggId: userShowcaseEggs.eggId, position: userShowcaseEggs.position })
            .from(userShowcaseEggs)
            .where(eq(userShowcaseEggs.userId, userId))
            .orderBy(asc(userShowcaseEggs.position), asc(userShowcaseEggs.createdAt));

        if (existingPins.some((p) => p.eggId === eggId)) {
            return existingPins.length;
        }

        if (existingPins.length >= limit) {
            throw new ApiError(
                409,
                "showcase_full",
                opts.isSupporter
                    ? `Your Showcase is full (${limit}/${limit}). Unpin an Egg first.`
                    : `Your Showcase is full (${limit}/${limit}). Unpin an Egg or upgrade to Supporter for 6 slots.`,
                { count: existingPins.length, limit }
            );
        }

        const nextPos =
            existingPins.length > 0 ? Math.max(...existingPins.map((p) => p.position)) + 1 : 0;

        await tx
            .insert(userShowcaseEggs)
            .values({ userId, eggId, position: nextPos })
            .onConflictDoNothing();

        return existingPins.length + 1;
    });

    return { pinned: true, showcase_count: showcaseCount, showcase_limit: limit };
}

export async function unpinShowcaseEgg(
    userId: bigint,
    eggId: number,
    opts: { isSupporter: boolean }
): Promise<{ pinned: boolean; removed: boolean; showcase_count: number; showcase_limit: number }> {
    const deleted = await db
        .delete(userShowcaseEggs)
        .where(and(eq(userShowcaseEggs.userId, userId), eq(userShowcaseEggs.eggId, eggId)))
        .returning({ eggId: userShowcaseEggs.eggId });

    const [countRow] = await db
        .select({ c: count() })
        .from(userShowcaseEggs)
        .where(eq(userShowcaseEggs.userId, userId));

    return {
        pinned: false,
        removed: deleted.length > 0,
        showcase_count: Number(countRow?.c ?? 0),
        showcase_limit: showcaseSlotLimit(opts.isSupporter)
    };
}

export async function listUserShowcaseEggs(
    ownerId: bigint,
    opts: {
        ownerIsSupporter: boolean;
        viewerUserId?: bigint | null;
        viewerIsGlobalMod?: boolean;
        showExplicit?: boolean;
        isBot?: boolean;
        guildId?: bigint | null;
    }
): Promise<ShowcasePayload> {
    const isSelf = opts.viewerUserId !== undefined && opts.viewerUserId === ownerId;
    const viewerCanSeePrivate = Boolean(isSelf || opts.viewerIsGlobalMod);

    const [rows, guildRow, filteredIds] = await Promise.all([
        db
            .select({
                egg,
                position: userShowcaseEggs.position,
                pinnedAt: userShowcaseEggs.createdAt
            })
            .from(userShowcaseEggs)
            .innerJoin(egg, eq(userShowcaseEggs.eggId, egg.id))
            .where(and(eq(userShowcaseEggs.userId, ownerId), eq(egg.pendingScan, false)))
            .orderBy(asc(userShowcaseEggs.position), asc(userShowcaseEggs.createdAt)),
        opts.guildId ? findGuildRow(opts.guildId) : Promise.resolve(null),
        opts.guildId
            ? db
                  .select({ eggId: guildFilteredEggs.eggId })
                  .from(guildFilteredEggs)
                  .where(eq(guildFilteredEggs.guildId, opts.guildId))
                  .then((r) => new Set(r.map((x) => x.eggId)))
            : Promise.resolve(null)
    ]);
    const allowedGuildRatings = opts.guildId
        ? channelRatingsFor(guildRow, Boolean(opts.showExplicit))
        : null;

    const { visible, activeLimit, hiddenCount } = sliceShowcasePins(rows, {
        ownerIsSupporter: opts.ownerIsSupporter,
        viewerCanSeeAll: Boolean(isSelf || opts.viewerIsGlobalMod)
    });

    const viewerSecretIds = new Set<number>();
    if (!viewerCanSeePrivate && opts.viewerUserId && visible.some((r) => r.egg.secret)) {
        const secretIds = visible.filter((r) => r.egg.secret).map((r) => r.egg.id);
        const owned = await db
            .select({ eggId: userCollectedEggs.eggId })
            .from(userCollectedEggs)
            .where(
                and(
                    eq(userCollectedEggs.userId, opts.viewerUserId),
                    inArray(userCollectedEggs.eggId, secretIds)
                )
            );
        for (const row of owned) viewerSecretIds.add(row.eggId);
    }

    const filteredRows = visible
        .map((r) => r.egg)
        .filter((item) => {
            if (filteredIds && filteredIds.has(item.id)) return false;
            if (allowedGuildRatings && !allowedGuildRatings.includes(item.rating)) return false;
            if (
                guildRow &&
                !guildRow.allowExtLang &&
                langBase(item.lang) !== langBase(guildRow.lang)
            ) {
                return false;
            }
            return isEggVisibleInShowcase(item, {
                showExplicit: Boolean(opts.showExplicit),
                viewerCanSeePrivate,
                viewerHasCollected: viewerSecretIds.has(item.id),
                isCreator: opts.viewerUserId !== undefined && opts.viewerUserId === item.creatorId
            });
        });

    if (filteredRows.length === 0) {
        return {
            eggs: [],
            creator_profiles: {},
            total_saved: rows.length,
            active_limit: activeLimit,
            hidden_count: hiddenCount
        };
    }

    const hydrated = await hydrateEggs(filteredRows, opts.viewerUserId);
    const publicMap = new Map<string, boolean>();
    for (const item of hydrated) {
        if (item.creator_id) {
            publicMap.set(item.creator_id, item.creator_public);
        }
    }
    const resolvedProfiles = opts.isBot
        ? {}
        : await resolveWebUserProfiles(
              hydrated.map((e) => e.creator_id),
              {
                  viewerUserId: opts.viewerUserId,
                  isGlobalMod: Boolean(opts.viewerIsGlobalMod),
                  publicMap
              }
          );

    const creatorProfiles: Record<string, WebUserProfile> = {};
    const eggs = hydrated.map((item) => {
        if (item.creator_id && resolvedProfiles[item.creator_id]) {
            creatorProfiles[String(item.id)] = resolvedProfiles[item.creator_id];
        }
        return redactEggForViewer(item, {
            isBot: opts.isBot,
            viewerUserId: opts.viewerUserId,
            isGlobalMod: opts.viewerIsGlobalMod
        });
    });

    return {
        eggs,
        creator_profiles: creatorProfiles,
        total_saved: rows.length,
        active_limit: activeLimit,
        hidden_count: hiddenCount
    };
}
