import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";

import { ApiError } from "$lib/server/api/http";
import {
    buildUserBoostStatus,
    canSwitchBoost,
    computeBoostTier,
    effectiveAutoDropInterval,
    effectiveEggboardEmoji,
    guildRateLimitMultiplier,
    isAutoDropDue,
    type AutoDropIntervalHours,
    type BoostTier,
    type UserBoostStatus
} from "$lib/server/boosts";
export type { UserBoostStatus };
import { db } from "$lib/server/db";
import {
    autoDropClaim,
    duser,
    egg,
    guild,
    guildSupporterBoost,
    userCollectedEggs
} from "$lib/server/db/bot-schema";
import { getOrCreateGuildRow } from "$lib/server/services/guilds";
import { checkCollectionMilestone } from "$lib/server/services/notifications";
import { getOrCreateUser } from "$lib/server/services/users";
import { getActiveSupporterIds, isUserSupporter } from "$lib/server/supporter";

export interface GuildBoostSummary {
    guild_id: string;
    boost_count: number;
    boost_tier: BoostTier;
    rate_limit_multiplier: number;
    public_booster_ids: string[];
    private_booster_count: number;
    eggboard_emoji: string | null;
    effective_eggboard_emoji: string;
    auto_drop_channel_id: string | null;
    auto_drop_interval_hours: number | null;
    effective_auto_drop_interval_hours: AutoDropIntervalHours | null;
    auto_drop_last_at: string | null;
}

export interface DueAutoDropGuild {
    guild_id: string;
    channel_id: string;
    lang: string;
    boost_count: number;
    boost_tier: 1 | 2;
    interval_hours: AutoDropIntervalHours;
    public_booster_ids: string[];
    private_booster_count: number;
}

export async function getActiveBoostCountsByGuild(
    supporterIds?: Set<string>,
    extraActiveUserIds?: Iterable<string>
): Promise<Map<string, number>> {
    const activeSet = new Set(supporterIds ?? (await getActiveSupporterIds()));
    if (extraActiveUserIds) {
        for (const uid of extraActiveUserIds) {
            activeSet.add(uid);
        }
    }
    const counts = new Map<string, number>();
    if (activeSet.size === 0) return counts;

    const rows = await db
        .select({
            userId: guildSupporterBoost.userId,
            guildId: guildSupporterBoost.guildId
        })
        .from(guildSupporterBoost)
        .where(eq(guildSupporterBoost.active, true));

    for (const row of rows) {
        if (!activeSet.has(row.userId.toString())) continue;
        const gid = row.guildId.toString();
        counts.set(gid, (counts.get(gid) ?? 0) + 1);
    }

    return counts;
}

export async function getAllActiveGuildBoostTiers(): Promise<Record<string, 1 | 2>> {
    const counts = await getActiveBoostCountsByGuild();
    const out: Record<string, 1 | 2> = {};
    for (const [gid, count] of counts.entries()) {
        const tier = computeBoostTier(count);
        if (tier >= 1) out[gid] = tier as 1 | 2;
    }
    return out;
}

export async function getGuildBoostSummary(
    guildId: bigint,
    opts: { viewerUserId?: bigint | null; viewerIsGlobalMod?: boolean } = {}
): Promise<GuildBoostSummary> {
    const [[guildRow], boostRows, activeSupporters] = await Promise.all([
        db
            .select({
                eggboardEmoji: guild.eggboardEmoji,
                autoDropChannelId: guild.autoDropChannelId,
                autoDropIntervalHours: guild.autoDropIntervalHours,
                autoDropLastAt: guild.autoDropLastAt
            })
            .from(guild)
            .where(eq(guild.id, guildId))
            .limit(1),
        db
            .select({
                userId: guildSupporterBoost.userId,
                isPublic: duser.public
            })
            .from(guildSupporterBoost)
            .leftJoin(duser, eq(duser.id, guildSupporterBoost.userId))
            .where(
                and(eq(guildSupporterBoost.guildId, guildId), eq(guildSupporterBoost.active, true))
            )
            .orderBy(asc(guildSupporterBoost.createdAt), asc(guildSupporterBoost.userId)),
        getActiveSupporterIds()
    ]);

    const publicBoosterIds: string[] = [];
    let privateBoosterCount = 0;
    let boostCount = 0;

    for (const row of boostRows) {
        const uid = row.userId.toString();
        if (!activeSupporters.has(uid)) continue;
        boostCount++;
        const isSelf = opts.viewerUserId !== undefined && opts.viewerUserId === row.userId;
        if (row.isPublic !== false || isSelf || opts.viewerIsGlobalMod) {
            publicBoosterIds.push(uid);
        } else {
            privateBoosterCount++;
        }
    }

    const boostTier = computeBoostTier(boostCount);
    const savedEmoji = guildRow?.eggboardEmoji ?? null;
    const savedInterval = guildRow?.autoDropIntervalHours ?? null;

    return {
        guild_id: guildId.toString(),
        boost_count: boostCount,
        boost_tier: boostTier,
        rate_limit_multiplier: guildRateLimitMultiplier(boostTier),
        public_booster_ids: publicBoosterIds,
        private_booster_count: privateBoosterCount,
        eggboard_emoji: savedEmoji,
        effective_eggboard_emoji: effectiveEggboardEmoji(savedEmoji, boostTier),
        auto_drop_channel_id:
            guildRow?.autoDropChannelId !== null && guildRow?.autoDropChannelId !== undefined
                ? guildRow.autoDropChannelId.toString()
                : null,
        auto_drop_interval_hours: savedInterval,
        effective_auto_drop_interval_hours: effectiveAutoDropInterval(savedInterval, boostTier),
        auto_drop_last_at: guildRow?.autoDropLastAt ?? null
    };
}

export async function getUserLastBoostRecord(
    userId: bigint
): Promise<{ guildId: bigint; switchedAt: string; active: boolean } | null> {
    const [row] = await db
        .select({
            guildId: guildSupporterBoost.guildId,
            switchedAt: guildSupporterBoost.switchedAt,
            active: guildSupporterBoost.active
        })
        .from(guildSupporterBoost)
        .where(eq(guildSupporterBoost.userId, userId))
        .limit(1);
    return row ?? null;
}

export async function getUserBoostStatus(
    userId: bigint,
    opts: { extraActiveUserIds?: Iterable<string>; isSupporterOverride?: boolean } = {}
): Promise<UserBoostStatus | null> {
    const [row] = await db
        .select()
        .from(guildSupporterBoost)
        .where(and(eq(guildSupporterBoost.userId, userId), eq(guildSupporterBoost.active, true)))
        .limit(1);
    if (!row) return null;

    const uid = userId.toString();
    const activeSupporters = await getActiveSupporterIds();
    const userIsSupporter =
        opts.isSupporterOverride !== undefined
            ? opts.isSupporterOverride
            : activeSupporters.has(uid)
              ? true
              : await isUserSupporter(userId, { allowSingleFallback: true });

    const extraActive = new Set<string>(opts.extraActiveUserIds ?? []);
    if (userIsSupporter) {
        extraActive.add(uid);
    }

    const counts = await getActiveBoostCountsByGuild(activeSupporters, extraActive);
    const gid = row.guildId.toString();

    return buildUserBoostStatus({
        userId: uid,
        guildId: gid,
        switchedAt: row.switchedAt,
        isSupporter: userIsSupporter,
        guildBoostCount: counts.get(gid) ?? 0
    });
}

export async function setUserServerBoost(
    userId: bigint,
    targetGuildId: bigint,
    opts: { isSupporterOverride?: boolean; botInOldGuild?: boolean } = {}
): Promise<{ boost: UserBoostStatus; already: boolean; unlocked_tier_2: boolean }> {
    const isSupporter =
        opts.isSupporterOverride !== undefined
            ? opts.isSupporterOverride
            : await isUserSupporter(userId, { allowSingleFallback: true });
    if (!isSupporter) {
        throw new ApiError(
            403,
            "supporter_required",
            "Only active Server Eggs Supporters can boost a server."
        );
    }

    if (opts.isSupporterOverride === true) {
        // Warm the single-user fallback cache for brand-new Discord subscribers.
        await isUserSupporter(userId, { allowSingleFallback: true }).catch(() => false);
    }
    const extraActive = opts.isSupporterOverride === true ? [userId.toString()] : undefined;

    await Promise.all([getOrCreateUser(userId), getOrCreateGuildRow(targetGuildId)]);

    const { already, prevTargetCount } = await db.transaction(async (tx) => {
        await tx.select({ id: duser.id }).from(duser).where(eq(duser.id, userId)).for("update");

        const activeRows = await tx
            .select({ userId: guildSupporterBoost.userId })
            .from(guildSupporterBoost)
            .where(
                and(
                    eq(guildSupporterBoost.guildId, targetGuildId),
                    eq(guildSupporterBoost.active, true)
                )
            );
        const rawActiveIds = await getActiveSupporterIds();
        const activeIds =
            extraActive && extraActive.length > 0
                ? new Set([...rawActiveIds, ...extraActive])
                : rawActiveIds;
        let currentTargetCount = 0;
        for (const r of activeRows) {
            if (activeIds.has(r.userId.toString())) currentTargetCount++;
        }

        const [existing] = await tx
            .select()
            .from(guildSupporterBoost)
            .where(eq(guildSupporterBoost.userId, userId))
            .limit(1);

        if (existing && existing.guildId === targetGuildId) {
            if (existing.active) {
                return { already: true, prevTargetCount: currentTargetCount };
            }
            await tx
                .update(guildSupporterBoost)
                .set({ active: true })
                .where(eq(guildSupporterBoost.userId, userId));
            return { already: false, prevTargetCount: currentTargetCount };
        }

        if (existing) {
            const check = canSwitchBoost(
                existing.switchedAt,
                targetGuildId.toString(),
                existing.guildId.toString(),
                opts.botInOldGuild ?? true
            );
            if (!check.allowed) {
                throw new ApiError(
                    409,
                    "boost_cooldown",
                    "You can switch your boosted server once every 7 days.",
                    { next_switch_at: check.next_switch_at }
                );
            }

            await tx
                .update(guildSupporterBoost)
                .set({
                    guildId: targetGuildId,
                    switchedAt: new Date().toISOString(),
                    active: true
                })
                .where(eq(guildSupporterBoost.userId, userId));
            return { already: false, prevTargetCount: currentTargetCount };
        }

        const nowIso = new Date().toISOString();
        await tx.insert(guildSupporterBoost).values({
            userId,
            guildId: targetGuildId,
            active: true,
            createdAt: nowIso,
            switchedAt: nowIso
        });
        return { already: false, prevTargetCount: currentTargetCount };
    });

    const updated = await getUserBoostStatus(userId, {
        extraActiveUserIds: extraActive,
        isSupporterOverride: true
    });
    if (!updated) {
        // Concurrent removeUserServerBoost cleared the row after commit; return a safe fallback.
        return {
            boost: buildUserBoostStatus({
                userId: userId.toString(),
                guildId: targetGuildId.toString(),
                switchedAt: new Date().toISOString(),
                guildBoostCount: 0,
                isSupporter: true
            }),
            already: false,
            unlocked_tier_2: false
        };
    }

    if (already) {
        return {
            boost: updated,
            already: true,
            unlocked_tier_2: false
        };
    }

    const unlockedTier2 = prevTargetCount === 1 && updated.guild_boost_count >= 2;
    return {
        boost: updated,
        already: false,
        unlocked_tier_2: unlockedTier2
    };
}

export async function removeUserServerBoost(userId: bigint): Promise<{
    removed: boolean;
    old_guild_id: string | null;
    old_guild_boost_count: number;
    old_guild_boost_tier: BoostTier;
}> {
    const updated = await db.transaction(async (tx) => {
        await tx.select({ id: duser.id }).from(duser).where(eq(duser.id, userId)).for("update");
        return tx
            .update(guildSupporterBoost)
            .set({ active: false })
            .where(
                and(eq(guildSupporterBoost.userId, userId), eq(guildSupporterBoost.active, true))
            )
            .returning({ guildId: guildSupporterBoost.guildId });
    });

    if (updated.length === 0) {
        return {
            removed: false,
            old_guild_id: null,
            old_guild_boost_count: 0,
            old_guild_boost_tier: 0
        };
    }

    const oldGuildId = updated[0].guildId.toString();
    const counts = await getActiveBoostCountsByGuild();
    const remaining = counts.get(oldGuildId) ?? 0;

    return {
        removed: true,
        old_guild_id: oldGuildId,
        old_guild_boost_count: remaining,
        old_guild_boost_tier: computeBoostTier(remaining)
    };
}

export async function getDueAutoDropGuilds(limit = 20): Promise<DueAutoDropGuild[]> {
    const activeSupporters = await getActiveSupporterIds();
    const counts = await getActiveBoostCountsByGuild(activeSupporters);
    const boostedIds: bigint[] = [];
    for (const [gid, count] of counts.entries()) {
        if (count >= 1) boostedIds.push(BigInt(gid));
    }
    if (boostedIds.length === 0) return [];

    const rows = await db
        .select({
            id: guild.id,
            lang: guild.lang,
            channelId: guild.autoDropChannelId,
            intervalHours: guild.autoDropIntervalHours,
            lastAt: guild.autoDropLastAt
        })
        .from(guild)
        .where(
            and(
                inArray(guild.id, boostedIds),
                isNotNull(guild.autoDropChannelId),
                isNotNull(guild.autoDropIntervalHours)
            )
        );

    const nowMs = Date.now();
    const candidates: Array<{
        guildIdBig: bigint;
        guild_id: string;
        channel_id: string;
        lang: string;
        boost_count: number;
        boost_tier: 1 | 2;
        interval_hours: AutoDropIntervalHours;
    }> = [];

    for (const row of rows) {
        const gid = row.id.toString();
        const boostCount = counts.get(gid) ?? 0;
        const boostTier = computeBoostTier(boostCount);
        if (boostTier === 0 || !row.channelId) continue;
        const interval = effectiveAutoDropInterval(row.intervalHours, boostTier);
        if (!interval || !isAutoDropDue(row.lastAt, interval, nowMs)) continue;
        candidates.push({
            guildIdBig: row.id,
            guild_id: gid,
            channel_id: row.channelId.toString(),
            lang: row.lang || "en",
            boost_count: boostCount,
            boost_tier: boostTier as 1 | 2,
            interval_hours: interval
        });
    }

    const capped = candidates.slice(0, Math.min(Math.max(limit, 1), 100));
    if (capped.length === 0) return [];

    const boostRows = await db
        .select({
            guildId: guildSupporterBoost.guildId,
            userId: guildSupporterBoost.userId,
            isPublic: duser.public
        })
        .from(guildSupporterBoost)
        .leftJoin(duser, eq(duser.id, guildSupporterBoost.userId))
        .where(
            and(
                inArray(
                    guildSupporterBoost.guildId,
                    capped.map((c) => c.guildIdBig)
                ),
                eq(guildSupporterBoost.active, true)
            )
        )
        .orderBy(asc(guildSupporterBoost.createdAt), asc(guildSupporterBoost.userId));

    const publicByGuild = new Map<string, string[]>();
    const privateByGuild = new Map<string, number>();

    for (const row of boostRows) {
        const uid = row.userId.toString();
        if (!activeSupporters.has(uid)) continue;
        const gid = row.guildId.toString();
        if (row.isPublic !== false) {
            const list = publicByGuild.get(gid) ?? [];
            list.push(uid);
            publicByGuild.set(gid, list);
        } else {
            privateByGuild.set(gid, (privateByGuild.get(gid) ?? 0) + 1);
        }
    }

    return capped.map((item) => ({
        guild_id: item.guild_id,
        channel_id: item.channel_id,
        lang: item.lang,
        boost_count: item.boost_count,
        boost_tier: item.boost_tier,
        interval_hours: item.interval_hours,
        public_booster_ids: publicByGuild.get(item.guild_id) ?? [],
        private_booster_count: privateByGuild.get(item.guild_id) ?? 0
    }));
}

export async function markGuildAutoDropSent(guildId: bigint): Promise<void> {
    await db
        .update(guild)
        .set({ autoDropLastAt: new Date().toISOString() })
        .where(eq(guild.id, guildId));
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
        await tx
            .select({ id: duser.id })
            .from(duser)
            .where(eq(duser.id, opts.userId))
            .for("update");

        const [guildExists] = await tx
            .select({ id: guild.id })
            .from(guild)
            .where(eq(guild.id, opts.guildId))
            .limit(1);
        if (!guildExists) {
            throw new ApiError(404, "guild_not_found", "This server is no longer registered.");
        }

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
            .values({ userId: opts.userId, eggId: opts.eggId, guildId: opts.guildId })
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
