import { and, count, eq, inArray, notInArray, type SQL } from "drizzle-orm";

import { db } from "$lib/server/db";
import {
    duser,
    egg,
    guild,
    guildFilteredEggs,
    userCollectedEggs,
    userFavoriteEggs,
    userShowcaseEggs,
    type Rating
} from "$lib/server/db/bot-schema";
import { ApiError } from "$lib/server/api/http";
import {
    computeDailyStatus,
    computeStreakTransition,
    DAILY_STREAK_MILESTONE,
    dailySecretChance,
    effectiveLastClaimDate,
    utcDateKey,
    type DailyStatus
} from "$lib/server/daily";
import { langBase } from "$lib/server/languages";
import {
    ensureEggEmbedPreview,
    getEggRowById,
    hydrateEggs,
    redactEggForViewer,
    type EggRow,
    type SerializedEgg
} from "$lib/server/services/eggs";
import { channelRatingsFor } from "$lib/server/services/guilds";
import { checkCollectionMilestone } from "$lib/server/services/notifications";
import { allowedDailyRatings, getOrCreateUser, type UserRow } from "$lib/server/services/users";
import { resolveWebUserProfiles, type WebUserProfile } from "$lib/server/web-profiles";
import { buildAllowedRatings } from "$lib/web-app";

export type DailySource = "command" | "dm" | "web";

export interface DmRollbackSnapshot {
    last_daily_at: string | null;
    daily_last_claim_date: string | null;
    daily_streak: number;
    daily_best_streak: number;
    daily_egg_id: number | null;
    daily_egg_was_new: boolean;
    daily_freeze_week: string | null;
    daily_freezes_used: number;
    daily_last_dm_date: string | null;
}

export interface DailyStatusPayload {
    status: DailyStatus;
    egg: SerializedEgg | null;
    egg_redacted: "explicit" | null;
    creator_profile: WebUserProfile | null;
}

export interface ClaimDailyPayload extends DailyStatusPayload {
    collected: boolean;
    already_claimed: boolean;
    freezes_consumed: number;
    is_milestone: boolean;
    secret_chance: number;
    dm_rollback: DmRollbackSnapshot | null;
}

export interface RerollDailyPayload {
    egg: SerializedEgg;
    collected: boolean;
    swapped_out_egg_id: number;
    swapped_out_uncollected: boolean;
    status: DailyStatus;
    creator_profile: WebUserProfile | null;
}

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function snapshotUserForDmRollback(row: UserRow): DmRollbackSnapshot {
    return {
        last_daily_at: row.lastDailyAt,
        daily_last_claim_date: row.dailyLastClaimDate,
        daily_streak: row.dailyStreak,
        daily_best_streak: row.dailyBestStreak,
        daily_egg_id: row.dailyEggId,
        daily_egg_was_new: row.dailyEggWasNew,
        daily_freeze_week: row.dailyFreezeWeek,
        daily_freezes_used: row.dailyFreezesUsed,
        daily_last_dm_date: row.dailyLastDmDate
    };
}

async function resolveDailyPoolConditions(
    tx: DbTx,
    opts: {
        userRow: UserRow;
        guildId?: bigint | null;
        isNsfw?: boolean;
        source: DailySource;
    }
): Promise<SQL[] | null> {
    let allowedRatings: Rating[];
    const conditions: SQL[] = [eq(egg.pendingScan, false)];

    if (opts.guildId) {
        const [guildRow] = await tx.select().from(guild).where(eq(guild.id, opts.guildId)).limit(1);
        allowedRatings = channelRatingsFor(guildRow ?? null, Boolean(opts.isNsfw));
        if (allowedRatings.length === 0) return null;

        const filteredRows = await tx
            .select({ eggId: guildFilteredEggs.eggId })
            .from(guildFilteredEggs)
            .where(eq(guildFilteredEggs.guildId, opts.guildId));
        if (filteredRows.length > 0) {
            conditions.push(
                notInArray(
                    egg.id,
                    filteredRows.map((r) => r.eggId)
                )
            );
        }
        if (guildRow && !guildRow.allowExtLang) {
            conditions.push(eq(egg.lang, langBase(guildRow.lang)));
        }
    } else if (opts.source === "web") {
        allowedRatings = buildAllowedRatings(Boolean(opts.isNsfw));
    } else {
        allowedRatings = allowedDailyRatings(opts.userRow);
    }

    if (allowedRatings.length === 0) return null;
    conditions.push(inArray(egg.rating, allowedRatings));
    return conditions;
}

async function pickOneBySecretFlag(
    tx: DbTx,
    baseConditions: SQL[],
    secret: boolean
): Promise<EggRow | null> {
    const where = and(...baseConditions, eq(egg.secret, secret));
    const [countRow] = await tx.select({ c: count() }).from(egg).where(where);
    const total = Number(countRow?.c ?? 0);
    if (total === 0) return null;

    const offset = Math.floor(Math.random() * total);
    const [picked] = await tx.select().from(egg).where(where).offset(offset).limit(1);
    return picked ?? null;
}

async function pickWithFallback(
    tx: DbTx,
    baseConditions: SQL[],
    secretChance: number
): Promise<EggRow | null> {
    const trySecretFirst = secretChance > 0 && Math.random() < secretChance;
    const first = await pickOneBySecretFlag(tx, baseConditions, trySecretFirst);
    if (first) return first;
    return pickOneBySecretFlag(tx, baseConditions, !trySecretFirst);
}

async function pickDailyEggInTx(
    tx: DbTx,
    opts: {
        userId: bigint;
        userRow: UserRow;
        guildId?: bigint | null;
        isNsfw?: boolean;
        source: DailySource;
        secretChance: number;
        extraExcludeIds?: number[];
        allowAlreadyCollectedFallback?: boolean;
    }
): Promise<EggRow | null> {
    const poolConditions = await resolveDailyPoolConditions(tx, {
        userRow: opts.userRow,
        guildId: opts.guildId,
        isNsfw: opts.isNsfw,
        source: opts.source
    });
    if (!poolConditions) return null;

    const collectedRows = await tx
        .select({ eggId: userCollectedEggs.eggId })
        .from(userCollectedEggs)
        .where(eq(userCollectedEggs.userId, opts.userId));
    const collectedIds = collectedRows.map((r) => r.eggId);
    const extraExclude = opts.extraExcludeIds ?? [];

    const uncollectedExclude = [...new Set([...collectedIds, ...extraExclude])];
    const pass1Conditions =
        uncollectedExclude.length > 0
            ? [...poolConditions, notInArray(egg.id, uncollectedExclude)]
            : poolConditions;
    const uncollectedPick = await pickWithFallback(tx, pass1Conditions, opts.secretChance);
    if (uncollectedPick) return uncollectedPick;

    if (!(opts.allowAlreadyCollectedFallback ?? true)) {
        return null;
    }

    const fallbackConditions =
        extraExclude.length > 0
            ? [...poolConditions, notInArray(egg.id, extraExclude)]
            : poolConditions;
    return pickWithFallback(tx, fallbackConditions, opts.secretChance);
}

async function hydrateDailyEggForViewer(
    eggRow: EggRow | null,
    opts: {
        viewerUserId: bigint;
        isBot?: boolean;
        showExplicit?: boolean;
        viewerIsGlobalMod?: boolean;
        redactExplicit?: boolean;
    }
): Promise<{
    egg: SerializedEgg | null;
    egg_redacted: "explicit" | null;
    creator_profile: WebUserProfile | null;
}> {
    if (!eggRow || eggRow.pendingScan) {
        return { egg: null, egg_redacted: null, creator_profile: null };
    }

    if (
        opts.redactExplicit &&
        eggRow.rating === "EXPLICIT" &&
        !opts.showExplicit &&
        !opts.viewerIsGlobalMod
    ) {
        return { egg: null, egg_redacted: "explicit", creator_profile: null };
    }

    const enriched = await ensureEggEmbedPreview(eggRow);
    const [hydrated] = await hydrateEggs([enriched], opts.viewerUserId);
    if (!hydrated) {
        return { egg: null, egg_redacted: null, creator_profile: null };
    }

    let creatorProfile: WebUserProfile | null = null;
    if (hydrated.creator_id) {
        const profiles = await resolveWebUserProfiles([hydrated.creator_id], {
            viewerUserId: opts.viewerUserId,
            isGlobalMod: Boolean(opts.viewerIsGlobalMod),
            publicMap: new Map([[hydrated.creator_id, hydrated.creator_public]])
        });
        creatorProfile = profiles[hydrated.creator_id] ?? null;
    }

    const safeEgg = redactEggForViewer(hydrated, {
        isBot: opts.isBot,
        viewerUserId: opts.viewerUserId,
        isGlobalMod: opts.viewerIsGlobalMod
    });

    return { egg: safeEgg, egg_redacted: null, creator_profile: creatorProfile };
}

export async function getDailyStatusForUser(
    userId: bigint,
    opts: {
        isSupporter: boolean;
        isBot?: boolean;
        showExplicit?: boolean;
        viewerIsGlobalMod?: boolean;
    }
): Promise<DailyStatusPayload> {
    const userRow = await getOrCreateUser(userId);
    const status = computeDailyStatus(userRow, opts.isSupporter);

    if (!status.claimed_today || userRow.dailyEggId === null) {
        return { status, egg: null, egg_redacted: null, creator_profile: null };
    }

    const eggRow = await getEggRowById(userRow.dailyEggId);
    const hydrated = await hydrateDailyEggForViewer(eggRow, {
        viewerUserId: userId,
        isBot: opts.isBot,
        showExplicit: opts.showExplicit,
        viewerIsGlobalMod: opts.viewerIsGlobalMod,
        redactExplicit: !opts.isBot
    });

    return {
        status,
        egg: hydrated.egg,
        egg_redacted: hydrated.egg_redacted,
        creator_profile: hydrated.creator_profile
    };
}

export async function claimDailyEgg(
    userId: bigint,
    opts: {
        isSupporter: boolean;
        isBot?: boolean;
        guildId?: bigint | null;
        isNsfw?: boolean;
        source: DailySource;
        viewerIsGlobalMod?: boolean;
    }
): Promise<ClaimDailyPayload> {
    await getOrCreateUser(userId);
    const now = new Date();
    const nowIso = now.toISOString();

    const txResult = await db.transaction(async (tx) => {
        const [lockedUser] = await tx
            .select()
            .from(duser)
            .where(eq(duser.id, userId))
            .for("update");
        if (!lockedUser) {
            throw new Error("User row disappeared during daily claim.");
        }
        if (lockedUser.banned) {
            throw new ApiError(403, "banned", "You are banned from claiming Daily Eggs.");
        }

        const transition = computeStreakTransition({
            prevClaimDate: effectiveLastClaimDate(lockedUser),
            currentStreak: lockedUser.dailyStreak,
            bestStreak: lockedUser.dailyBestStreak,
            freezeWeek: lockedUser.dailyFreezeWeek,
            freezesUsed: lockedUser.dailyFreezesUsed,
            isSupporter: opts.isSupporter,
            now
        });

        if (transition.alreadyClaimed) {
            return {
                alreadyClaimed: true,
                userRow: lockedUser,
                pickedEgg: null as EggRow | null,
                existingEggId: lockedUser.dailyEggId,
                collected: false,
                freezesConsumed: 0,
                isMilestone: transition.isMilestone,
                secretChance: transition.secretChance,
                dmRollback: null as DmRollbackSnapshot | null
            };
        }

        const picked = await pickDailyEggInTx(tx, {
            userId,
            userRow: lockedUser,
            guildId: opts.guildId,
            isNsfw: opts.isNsfw,
            source: opts.source,
            secretChance: transition.secretChance
        });

        if (!picked) {
            return {
                alreadyClaimed: false,
                userRow: lockedUser,
                pickedEgg: null as EggRow | null,
                existingEggId: null as number | null,
                collected: false,
                freezesConsumed: 0,
                isMilestone: transition.isMilestone,
                secretChance: transition.secretChance,
                dmRollback: null as DmRollbackSnapshot | null
            };
        }

        if (opts.guildId) {
            await tx.insert(guild).values({ id: opts.guildId }).onConflictDoNothing();
        }
        const inserted = await tx
            .insert(userCollectedEggs)
            .values({ userId, eggId: picked.id, guildId: opts.guildId ?? null })
            .onConflictDoNothing()
            .returning({ eggId: userCollectedEggs.eggId });
        const wasNew = inserted.length > 0;

        const dmRollback = opts.source === "dm" ? snapshotUserForDmRollback(lockedUser) : null;

        const [updatedUser] = await tx
            .update(duser)
            .set({
                lastDailyAt: nowIso,
                dailyLastClaimDate: transition.today,
                dailyStreak: transition.nextStreak,
                dailyBestStreak: transition.nextBestStreak,
                dailyEggId: picked.id,
                dailyEggWasNew: wasNew,
                dailyFreezeWeek: transition.freezeWeek,
                dailyFreezesUsed: transition.nextFreezesUsed,
                ...(opts.source === "dm" ? { dailyLastDmDate: transition.today } : {})
            })
            .where(eq(duser.id, userId))
            .returning();

        return {
            alreadyClaimed: false,
            userRow: updatedUser ?? lockedUser,
            pickedEgg: picked,
            existingEggId: null as number | null,
            collected: wasNew,
            freezesConsumed: transition.freezesConsumed,
            isMilestone: transition.isMilestone,
            secretChance: transition.secretChance,
            dmRollback
        };
    });

    const targetEggRow = txResult.alreadyClaimed
        ? txResult.existingEggId !== null
            ? await getEggRowById(txResult.existingEggId)
            : null
        : txResult.pickedEgg;

    if (!txResult.alreadyClaimed && txResult.collected && txResult.pickedEgg) {
        void checkCollectionMilestone(txResult.pickedEgg.id);
    }

    const hydrated = await hydrateDailyEggForViewer(targetEggRow, {
        viewerUserId: userId,
        isBot: opts.isBot,
        showExplicit: Boolean(opts.isNsfw),
        viewerIsGlobalMod: opts.viewerIsGlobalMod,
        redactExplicit: txResult.alreadyClaimed && opts.source === "web"
    });

    return {
        status: computeDailyStatus(txResult.userRow, opts.isSupporter, now),
        egg: hydrated.egg,
        egg_redacted: hydrated.egg_redacted,
        creator_profile: hydrated.creator_profile,
        collected: txResult.collected,
        already_claimed: txResult.alreadyClaimed,
        freezes_consumed: txResult.freezesConsumed,
        is_milestone: txResult.isMilestone,
        secret_chance: txResult.secretChance,
        dm_rollback: txResult.dmRollback
    };
}

export async function rerollDailyEgg(
    userId: bigint,
    opts: {
        isSupporter: boolean;
        isBot?: boolean;
        expectedDate?: string | null;
        guildId?: bigint | null;
        isNsfw?: boolean;
        source: DailySource;
        viewerIsGlobalMod?: boolean;
    }
): Promise<RerollDailyPayload> {
    if (!opts.isSupporter) {
        throw new ApiError(403, "supporter_only", "Daily Egg reroll is a Supporter perk.");
    }

    await getOrCreateUser(userId);
    const now = new Date();
    const today = utcDateKey(now);

    const txResult = await db.transaction(async (tx) => {
        const [lockedUser] = await tx
            .select()
            .from(duser)
            .where(eq(duser.id, userId))
            .for("update");
        if (!lockedUser) {
            throw new Error("User row disappeared during daily reroll.");
        }
        if (lockedUser.banned) {
            throw new ApiError(403, "banned", "You are banned from rerolling Daily Eggs.");
        }

        if (opts.expectedDate && opts.expectedDate !== today) {
            throw new ApiError(409, "daily_expired", "This Daily Egg is from a previous day.");
        }

        const lastClaim = effectiveLastClaimDate(lockedUser);
        if (lastClaim !== today || lockedUser.dailyEggId === null) {
            throw new ApiError(
                400,
                "daily_not_claimed",
                "Claim today's Daily Egg before rerolling."
            );
        }

        if (lockedUser.dailyRerollDate === today) {
            throw new ApiError(
                409,
                "daily_already_rerolled",
                "You have already used today's Daily Egg reroll."
            );
        }

        const oldEggId = lockedUser.dailyEggId;
        const oldWasNew = lockedUser.dailyEggWasNew;
        const isMilestone =
            lockedUser.dailyStreak > 0 && lockedUser.dailyStreak % DAILY_STREAK_MILESTONE === 0;
        const secretChance = dailySecretChance(true, isMilestone);

        const picked = await pickDailyEggInTx(tx, {
            userId,
            userRow: lockedUser,
            guildId: opts.guildId,
            isNsfw: opts.isNsfw,
            source: opts.source,
            secretChance,
            extraExcludeIds: [oldEggId],
            allowAlreadyCollectedFallback: true
        });

        if (!picked) {
            throw new ApiError(
                409,
                "no_reroll_candidate",
                "No other Eggs are available to reroll right now."
            );
        }

        if (oldWasNew) {
            await tx
                .delete(userCollectedEggs)
                .where(
                    and(eq(userCollectedEggs.userId, userId), eq(userCollectedEggs.eggId, oldEggId))
                );
            const [oldMeta] = await tx
                .select({ secret: egg.secret, creatorId: egg.creatorId })
                .from(egg)
                .where(eq(egg.id, oldEggId))
                .limit(1);
            if (oldMeta?.secret && oldMeta.creatorId !== userId) {
                await tx
                    .delete(userFavoriteEggs)
                    .where(
                        and(
                            eq(userFavoriteEggs.userId, userId),
                            eq(userFavoriteEggs.eggId, oldEggId)
                        )
                    );
                await tx
                    .delete(userShowcaseEggs)
                    .where(
                        and(
                            eq(userShowcaseEggs.userId, userId),
                            eq(userShowcaseEggs.eggId, oldEggId)
                        )
                    );
            }
        }

        if (opts.guildId) {
            await tx.insert(guild).values({ id: opts.guildId }).onConflictDoNothing();
        }
        const inserted = await tx
            .insert(userCollectedEggs)
            .values({ userId, eggId: picked.id, guildId: opts.guildId ?? null })
            .onConflictDoNothing()
            .returning({ eggId: userCollectedEggs.eggId });
        const newWasNew = inserted.length > 0;

        const [updatedUser] = await tx
            .update(duser)
            .set({
                dailyEggId: picked.id,
                dailyEggWasNew: newWasNew,
                dailyRerollDate: today
            })
            .where(eq(duser.id, userId))
            .returning();

        return {
            picked,
            newWasNew,
            oldEggId,
            oldWasNew,
            userRow: updatedUser ?? lockedUser
        };
    });

    const hydrated = await hydrateDailyEggForViewer(txResult.picked, {
        viewerUserId: userId,
        isBot: opts.isBot,
        showExplicit: true,
        viewerIsGlobalMod: opts.viewerIsGlobalMod,
        redactExplicit: false
    });

    if (txResult.newWasNew) {
        void checkCollectionMilestone(txResult.picked.id);
    }

    if (!hydrated.egg) {
        throw new ApiError(500, "reroll_hydrate_failed", "Failed to load rerolled Daily Egg.");
    }

    return {
        egg: hydrated.egg,
        collected: txResult.newWasNew,
        swapped_out_egg_id: txResult.oldEggId,
        swapped_out_uncollected: txResult.oldWasNew,
        status: computeDailyStatus(txResult.userRow, opts.isSupporter, now),
        creator_profile: hydrated.creator_profile
    };
}

export async function revertDailyDmClaim(
    userId: bigint,
    opts: {
        eggId: number;
        markDmAttempted: boolean;
        previous: DmRollbackSnapshot;
    }
): Promise<boolean> {
    const today = utcDateKey(new Date());

    return db.transaction(async (tx) => {
        const [lockedUser] = await tx
            .select()
            .from(duser)
            .where(eq(duser.id, userId))
            .for("update");
        if (!lockedUser) return false;

        if (
            lockedUser.dailyLastClaimDate !== today ||
            lockedUser.dailyEggId !== opts.eggId ||
            lockedUser.dailyRerollDate === today
        ) {
            return false;
        }

        if (lockedUser.dailyEggWasNew) {
            await tx
                .delete(userCollectedEggs)
                .where(
                    and(
                        eq(userCollectedEggs.userId, userId),
                        eq(userCollectedEggs.eggId, opts.eggId)
                    )
                );
            const [oldMeta] = await tx
                .select({ secret: egg.secret, creatorId: egg.creatorId })
                .from(egg)
                .where(eq(egg.id, opts.eggId))
                .limit(1);
            if (oldMeta?.secret && oldMeta.creatorId !== userId) {
                await tx
                    .delete(userFavoriteEggs)
                    .where(
                        and(
                            eq(userFavoriteEggs.userId, userId),
                            eq(userFavoriteEggs.eggId, opts.eggId)
                        )
                    );
                await tx
                    .delete(userShowcaseEggs)
                    .where(
                        and(
                            eq(userShowcaseEggs.userId, userId),
                            eq(userShowcaseEggs.eggId, opts.eggId)
                        )
                    );
            }
        }

        await tx
            .update(duser)
            .set({
                lastDailyAt: opts.previous.last_daily_at,
                dailyLastClaimDate: opts.previous.daily_last_claim_date,
                dailyStreak: opts.previous.daily_streak,
                dailyBestStreak: opts.previous.daily_best_streak,
                dailyEggId: opts.previous.daily_egg_id,
                dailyEggWasNew: opts.previous.daily_egg_was_new,
                dailyFreezeWeek: opts.previous.daily_freeze_week,
                dailyFreezesUsed: opts.previous.daily_freezes_used,
                dailyLastDmDate: opts.markDmAttempted
                    ? today
                    : (opts.previous.daily_last_dm_date ?? null)
            })
            .where(eq(duser.id, userId));

        return true;
    });
}
