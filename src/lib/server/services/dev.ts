import { asc, eq, sql } from "drizzle-orm";

import {
    isAchievementMetric,
    mergeAchievementLocalizations,
    slugifyAchievementKey,
    type AchievementDefinition,
    type AchievementLocalizationPatch,
    type AchievementLocalizations
} from "$lib/server/achievements";
import { db } from "$lib/server/db";
import { achievement, embedhost, presence } from "$lib/server/db/bot-schema";
import { invalidateEmbedHostCache, normalizeHost } from "$lib/server/media";
import { ApiError } from "$lib/server/api/http";

export async function listPresences() {
    const rows = await db.select().from(presence).orderBy(asc(presence.id));
    return rows.map((r) => ({
        id: r.id.toString(),
        text: r.text,
        code: r.code,
        info: r.info,
        created_at: r.createdAt
    }));
}

export async function createPresence(input: {
    text: string;
    code?: string | null;
    info?: string | null;
}) {
    const text = input.text.trim();
    if (!text) {
        throw new ApiError(400, "invalid_presence", "Presence text is required.");
    }

    const [created] = await db
        .insert(presence)
        .values({
            text,
            code: input.code?.trim() || null,
            info: input.info?.trim() || null,
            createdAt: new Date().toISOString()
        })
        .returning();

    return {
        id: created.id.toString(),
        text: created.text,
        code: created.code,
        info: created.info,
        created_at: created.createdAt
    };
}

export async function deletePresence(id: bigint): Promise<boolean> {
    const deleted = await db
        .delete(presence)
        .where(eq(presence.id, id))
        .returning({ id: presence.id });
    return deleted.length > 0;
}

export async function listEmbedHosts() {
    const rows = await db.select().from(embedhost).orderBy(asc(embedhost.id));
    return rows.map((r) => ({
        id: r.id.toString(),
        host: r.host,
        created_at: r.createdAt
    }));
}

export async function addEmbedHost(rawHost: string) {
    const host = normalizeHost(rawHost);
    if (!host) {
        throw new ApiError(400, "invalid_host", "That is not a valid host.");
    }

    const [existing] = await db.select().from(embedhost).where(eq(embedhost.host, host)).limit(1);

    if (existing) {
        throw new ApiError(409, "already", `${existing.host} is already an embeddable host.`, {
            host: existing.host
        });
    }

    let created: typeof embedhost.$inferSelect;
    try {
        [created] = await db
            .insert(embedhost)
            .values({ host, createdAt: new Date().toISOString() })
            .returning();
    } catch (err) {
        const code =
            (err as { code?: unknown; cause?: { code?: unknown } })?.code ??
            (err as { cause?: { code?: unknown } })?.cause?.code;
        if (String(code) === "23505") {
            throw new ApiError(409, "already", `${host} is already an embeddable host.`, { host });
        }
        throw err;
    }

    invalidateEmbedHostCache();

    return {
        id: created.id.toString(),
        host: created.host,
        created_at: created.createdAt
    };
}

export async function removeEmbedHost(rawHost: string): Promise<string | null> {
    const host = normalizeHost(rawHost);
    if (!host) return null;

    const deleted = await db
        .delete(embedhost)
        .where(eq(embedhost.host, host))
        .returning({ host: embedhost.host });

    if (deleted.length === 0) return null;
    invalidateEmbedHostCache();
    return deleted[0].host;
}

const ACHIEVEMENT_CACHE_TTL = 30_000;
let achievementCache: { items: AchievementDefinition[]; at: number } | null = null;

export function invalidateAchievementCache(): void {
    achievementCache = null;
}

function serializeAchievement(row: typeof achievement.$inferSelect): AchievementDefinition {
    return {
        id: row.id.toString(),
        key: row.key,
        name: row.name,
        emoji: row.emoji,
        description: row.description,
        localizations: row.localizations ?? {},
        metric: row.metric,
        threshold: row.threshold,
        sort_order: row.sortOrder,
        created_at: row.createdAt
    };
}

export async function listAchievements(): Promise<AchievementDefinition[]> {
    const rows = await db
        .select()
        .from(achievement)
        .orderBy(asc(achievement.sortOrder), asc(achievement.id));
    const items = rows.map(serializeAchievement);
    achievementCache = { items, at: Date.now() };
    return items;
}

export async function getCachedAchievements(): Promise<AchievementDefinition[]> {
    if (achievementCache && Date.now() - achievementCache.at < ACHIEVEMENT_CACHE_TTL) {
        return achievementCache.items;
    }

    return listAchievements();
}

export async function createAchievement(input: {
    key?: string | null;
    name: string;
    emoji: string;
    description?: string | null;
    localizations?: AchievementLocalizationPatch;
    metric: string;
    threshold: number;
    sort_order?: number | null;
}): Promise<AchievementDefinition> {
    const name = input.name.trim();
    if (!name || name.length > 100) {
        throw new ApiError(
            400,
            "invalid_achievement",
            "Achievement name must be between 1 and 100 characters."
        );
    }

    const emoji = input.emoji.trim();
    if (!emoji || emoji.length > 32) {
        throw new ApiError(
            400,
            "invalid_achievement",
            "Achievement emoji must be between 1 and 32 characters."
        );
    }

    const description = input.description?.trim() || null;
    if (description && description.length > 200) {
        throw new ApiError(
            400,
            "invalid_achievement",
            "Achievement description must be at most 200 characters."
        );
    }

    const metric = input.metric.trim();
    if (!isAchievementMetric(metric)) {
        throw new ApiError(400, "invalid_metric", `Unsupported achievement metric: ${metric}`);
    }

    const threshold = input.threshold;
    if (
        !Number.isFinite(threshold) ||
        !Number.isInteger(threshold) ||
        threshold < 1 ||
        threshold > 1_000_000_000 ||
        (metric === "collected_pct" && threshold > 100)
    ) {
        throw new ApiError(
            400,
            "invalid_threshold",
            metric === "collected_pct"
                ? "Percentage threshold must be an integer between 1 and 100."
                : "Threshold must be an integer between 1 and 1000000000."
        );
    }

    let key: string;
    const rawKey = input.key?.trim().toLowerCase() ?? "";
    if (rawKey) {
        if (!/^[a-z0-9_]{1,64}$/.test(rawKey)) {
            throw new ApiError(
                400,
                "invalid_key",
                "Achievement key may only contain lowercase letters, numbers, and underscores (max 64)."
            );
        }
        const [existing] = await db
            .select({ id: achievement.id })
            .from(achievement)
            .where(eq(achievement.key, rawKey))
            .limit(1);
        if (existing) {
            throw new ApiError(
                409,
                "already_exists",
                `Achievement key "${rawKey}" already exists.`
            );
        }
        key = rawKey;
    } else {
        const base = slugifyAchievementKey(name, metric, threshold);
        const existingRows = await db.select({ key: achievement.key }).from(achievement);
        const taken = new Set(existingRows.map((r) => r.key));
        key = base;
        let suffix = 2;
        while (taken.has(key)) {
            const tail = `_${suffix}`;
            key = `${base.slice(0, 64 - tail.length)}${tail}`;
            suffix++;
        }
    }

    let sortOrder: number;
    if (
        input.sort_order !== undefined &&
        input.sort_order !== null &&
        Number.isFinite(input.sort_order) &&
        Number.isInteger(input.sort_order)
    ) {
        sortOrder = input.sort_order;
    } else {
        const [maxRow] = await db
            .select({ next: sql<number>`coalesce(max(${achievement.sortOrder}), 0) + 10` })
            .from(achievement);
        sortOrder = Number(maxRow?.next ?? 10);
    }

    let localizations: AchievementLocalizations = {};
    if (input.localizations !== undefined) {
        try {
            localizations = mergeAchievementLocalizations({}, input.localizations);
        } catch (err) {
            throw new ApiError(
                400,
                "invalid_localization",
                err instanceof Error ? err.message : "Invalid localizations."
            );
        }
    }

    let created: typeof achievement.$inferSelect;
    try {
        [created] = await db
            .insert(achievement)
            .values({
                key,
                name,
                emoji,
                description,
                localizations,
                metric,
                threshold,
                sortOrder,
                createdAt: new Date().toISOString()
            })
            .returning();
    } catch (err) {
        const code =
            (err as { code?: unknown; cause?: { code?: unknown } })?.code ??
            (err as { cause?: { code?: unknown } })?.cause?.code;
        if (String(code) === "23505") {
            throw new ApiError(409, "already_exists", `Achievement key "${key}" already exists.`);
        }
        throw err;
    }

    invalidateAchievementCache();
    return serializeAchievement(created);
}

export async function updateAchievement(
    id: bigint,
    input: {
        name?: string;
        emoji?: string;
        description?: string | null;
        localizations?: AchievementLocalizationPatch;
        metric?: string;
        threshold?: number;
        sort_order?: number;
    }
): Promise<AchievementDefinition | null> {
    const [existing] = await db
        .select()
        .from(achievement)
        .where(eq(achievement.id, id))
        .limit(1);
    if (!existing) return null;

    const patch: Partial<typeof achievement.$inferInsert> = {};

    if (input.name !== undefined) {
        const name = input.name.trim();
        if (!name || name.length > 100) {
            throw new ApiError(
                400,
                "invalid_achievement",
                "Achievement name must be between 1 and 100 characters."
            );
        }
        patch.name = name;
    }

    if (input.emoji !== undefined) {
        const emoji = input.emoji.trim();
        if (!emoji || emoji.length > 32) {
            throw new ApiError(
                400,
                "invalid_achievement",
                "Achievement emoji must be between 1 and 32 characters."
            );
        }
        patch.emoji = emoji;
    }

    if (input.description !== undefined) {
        const description = input.description?.trim() || null;
        if (description && description.length > 200) {
            throw new ApiError(
                400,
                "invalid_achievement",
                "Achievement description must be at most 200 characters."
            );
        }
        patch.description = description;
    }

    let effectiveMetric = existing.metric;
    if (input.metric !== undefined) {
        const metric = input.metric.trim();
        if (!isAchievementMetric(metric)) {
            throw new ApiError(400, "invalid_metric", `Unsupported achievement metric: ${metric}`);
        }
        effectiveMetric = metric;
        patch.metric = metric;
    }

    const effectiveThreshold = input.threshold !== undefined ? input.threshold : existing.threshold;
    if (input.threshold !== undefined || input.metric !== undefined) {
        if (
            !Number.isFinite(effectiveThreshold) ||
            !Number.isInteger(effectiveThreshold) ||
            effectiveThreshold < 1 ||
            effectiveThreshold > 1_000_000_000 ||
            (effectiveMetric === "collected_pct" && effectiveThreshold > 100)
        ) {
            throw new ApiError(
                400,
                "invalid_threshold",
                effectiveMetric === "collected_pct"
                    ? "Percentage threshold must be an integer between 1 and 100."
                    : "Threshold must be an integer between 1 and 1000000000."
            );
        }
        if (input.threshold !== undefined) {
            patch.threshold = input.threshold;
        }
    }

    if (input.sort_order !== undefined) {
        if (!Number.isFinite(input.sort_order) || !Number.isInteger(input.sort_order)) {
            throw new ApiError(400, "invalid_achievement", "sort_order must be an integer.");
        }
        patch.sortOrder = input.sort_order;
    }

    if (input.localizations !== undefined) {
        try {
            patch.localizations = mergeAchievementLocalizations(
                existing.localizations,
                input.localizations
            );
        } catch (err) {
            throw new ApiError(
                400,
                "invalid_localization",
                err instanceof Error ? err.message : "Invalid localizations."
            );
        }
    }

    if (Object.keys(patch).length === 0) {
        return serializeAchievement(existing);
    }

    const [updated] = await db
        .update(achievement)
        .set(patch)
        .where(eq(achievement.id, id))
        .returning();

    invalidateAchievementCache();
    return serializeAchievement(updated);
}

export async function deleteAchievement(id: bigint): Promise<boolean> {
    const deleted = await db
        .delete(achievement)
        .where(eq(achievement.id, id))
        .returning({ id: achievement.id });
    if (deleted.length === 0) return false;
    invalidateAchievementCache();
    return true;
}
