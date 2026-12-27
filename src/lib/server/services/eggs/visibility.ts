import { and, eq, or, sql, type SQL } from "drizzle-orm";

import { db } from "$lib/server/db";
import { battle, egg, type EggEmbedPreview } from "$lib/server/db/bot-schema";
import { hasGuildManagePermission } from "$lib/server/discord";
import { langBase } from "$lib/server/languages";
import { ensureEggEmbedPreview } from "./embed-preview";
import { hasUserCollectedEgg, hydrateEggs, type EggRow, type SerializedEgg } from "./hydration";

export function notFilteredInGuildSql(guildId: bigint): SQL {
    return sql`NOT EXISTS (SELECT 1 FROM guild_filtered_eggs gfe WHERE gfe.guild_id = ${guildId} AND gfe.egg_id = ${egg.id})`;
}

export function guildLangMatchesSql(guildLang: string): SQL {
    const base = langBase(guildLang);
    return sql`split_part(${egg.lang}, '-', 1) = ${base}`;
}

export function secretAccessibleByUserSql(userId: bigint): SQL {
    return or(
        eq(egg.secret, false),
        eq(egg.creatorId, userId),
        sql`EXISTS (SELECT 1 FROM user_collected_eggs uce WHERE uce.user_id = ${userId} AND uce.egg_id = ${egg.id})`
    )!;
}

export async function isEggInOpenBattleNow(eggId: number): Promise<boolean> {
    const nowIso = new Date().toISOString();
    const [row] = await db
        .select({ id: battle.id })
        .from(battle)
        .where(
            and(
                eq(battle.status, "OPEN"),
                sql`${battle.endsAt} > ${nowIso}`,
                or(eq(battle.eggAId, eggId), eq(battle.eggBId, eggId))
            )
        )
        .limit(1);
    return Boolean(row);
}

export interface EggAccessOptions {
    isBot?: boolean;
    isGlobalMod?: boolean;
    viewerUserId?: bigint | null;
    allowOpenBattle?: boolean;
    allowPendingForManager?: boolean;
    allowSecretForBot?: boolean;
}

export async function canViewerAccessEgg(
    row: Pick<EggRow, "id" | "secret" | "pendingScan" | "creatorId" | "originId">,
    opts: EggAccessOptions = {}
): Promise<boolean> {
    if (opts.isBot) {
        if (row.pendingScan && !opts.allowPendingForManager) return true;
        if (row.secret && opts.allowSecretForBot === false) return false;
        return true;
    }

    if (opts.isGlobalMod) return true;

    const viewerId = opts.viewerUserId ?? null;
    const isCreator = viewerId !== null && row.creatorId === viewerId;

    if (row.pendingScan) {
        if (!opts.allowPendingForManager || viewerId === null) return false;
        if (isCreator) return true;
        return row.originId !== null ? hasGuildManagePermission(viewerId, row.originId) : false;
    }

    if (!row.secret) return true;
    if (isCreator) return true;

    if (viewerId !== null) {
        if (await hasUserCollectedEgg(viewerId, row.id)) return true;
        if (row.originId !== null && (await hasGuildManagePermission(viewerId, row.originId))) {
            return true;
        }
    }

    if (opts.allowOpenBattle !== false && (await isEggInOpenBattleNow(row.id))) {
        return true;
    }

    return false;
}

export async function getHydratedEggById(
    id: number,
    opts: { skipPreview?: boolean; viewerUserId?: bigint | null } = {}
): Promise<SerializedEgg | null> {
    const [row] = await db.select().from(egg).where(eq(egg.id, id)).limit(1);
    if (!row) return null;
    const enriched = opts.skipPreview ? row : await ensureEggEmbedPreview(row);
    const [hydrated] = await hydrateEggs([enriched], opts.viewerUserId);
    return hydrated ?? null;
}

export type { EggEmbedPreview };
