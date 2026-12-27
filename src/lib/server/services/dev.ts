import { asc, eq } from "drizzle-orm";

import { ApiError } from "$lib/server/api/http";
import { db } from "$lib/server/db";
import { embedhost, presence } from "$lib/server/db/bot-schema";
import { isPgUniqueViolation } from "$lib/server/db/helpers";
import {
    invalidateEmbedHostCache,
    isValidEmbedHostname,
    normalizeHost
} from "$lib/server/media";

export {
    createAchievement,
    deleteAchievement,
    getCachedAchievements,
    invalidateAchievementCache,
    listAchievements,
    updateAchievement
} from "./achievements";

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
    if (!host || !isValidEmbedHostname(host)) {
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
        if (isPgUniqueViolation(err)) {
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
