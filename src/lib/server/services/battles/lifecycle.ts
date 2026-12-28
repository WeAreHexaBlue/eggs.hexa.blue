import { and, eq, inArray, isNull, lte, or, sql, type SQL } from "drizzle-orm";

import { db } from "$lib/server/db";
import { battle, battleVote, egg, guild, type BattleStatus } from "$lib/server/db/bot-schema";
import { ApiError } from "$lib/server/api/http";
import { normalizeTag } from "$lib/server/tags";
import { getOrCreateGuildRow } from "$lib/server/services/guilds";
import { isEggInOpenBattleNow, pickRandomEgg, type SerializedEgg } from "$lib/server/services/eggs";
import { getOrCreateUser } from "$lib/server/services/users";
import { checkBattleWinMilestone } from "$lib/server/services/notifications";
import { checkFighterEgg } from "./fighters";
import { serializeBattles, type BattleRow, type SerializedBattle } from "./serialization";

export const isEggInOpenBattle = isEggInOpenBattleNow;

async function finalizeBattleRowInDb(row: BattleRow): Promise<{
    finalized: boolean;
    row: BattleRow;
}> {
    return db.transaction(async (tx) => {
        const [locked] = await tx
            .select()
            .from(battle)
            .where(eq(battle.id, row.id))
            .for("update")
            .limit(1);

        if (!locked || locked.status !== "OPEN") {
            return { finalized: false, row: locked ?? row };
        }

        const [voteRow] = await tx
            .select({
                votesA: sql<number>`count(*) filter (where ${battleVote.choice} = 0)::int`,
                votesB: sql<number>`count(*) filter (where ${battleVote.choice} = 1)::int`
            })
            .from(battleVote)
            .where(eq(battleVote.battleId, locked.id));

        const votesA = Number(voteRow?.votesA ?? 0);
        const votesB = Number(voteRow?.votesB ?? 0);

        let winnerId: number | null = null;
        let winnerUserId: bigint | null = null;

        if (votesA > votesB) {
            winnerId = locked.eggAId;
            winnerUserId = locked.userAId;
        } else if (votesB > votesA) {
            winnerId = locked.eggBId;
            winnerUserId = locked.userBId;
        }

        if (winnerId !== null) {
            const [winnerEgg] = await tx
                .select({ id: egg.id })
                .from(egg)
                .where(eq(egg.id, winnerId))
                .limit(1);
            if (!winnerEgg) {
                winnerId = null;
            }
        }

        const [updated] = await tx
            .update(battle)
            .set({
                winnerId,
                winnerUserId: winnerId !== null ? winnerUserId : null,
                status: "FINISHED"
            })
            .where(eq(battle.id, locked.id))
            .returning();

        return { finalized: true, row: updated };
    });
}

export async function finalizeBattleRow(row: BattleRow): Promise<{
    finalized: boolean;
    battle: SerializedBattle;
}> {
    const txResult = await finalizeBattleRowInDb(row);
    const [serialized] = await serializeBattles([txResult.row]);
    if (txResult.finalized && txResult.row.winnerId !== null) {
        void checkBattleWinMilestone(txResult.row.winnerId);
    }
    return { finalized: txResult.finalized, battle: serialized };
}

export async function finalizeDueBattles(
    limit = 10,
    opts: { webOnly?: boolean } = {}
): Promise<{
    finalized: SerializedBattle[];
    overflow: boolean;
}> {
    const nowIso = new Date().toISOString();
    const conds: SQL[] = [eq(battle.status, "OPEN"), lte(battle.endsAt, nowIso)];
    if (opts.webOnly) {
        conds.push(isNull(battle.guildId), isNull(battle.messageId));
    }

    const due = await db
        .select()
        .from(battle)
        .where(and(...conds))
        .orderBy(battle.endsAt)
        .limit(limit + 1);

    const overflow = due.length > limit;
    const batch = overflow ? due.slice(0, limit) : due;

    const finalizedRows: BattleRow[] = [];
    for (const row of batch) {
        const res = await finalizeBattleRowInDb(row);
        if (res.finalized) {
            finalizedRows.push(res.row);
        }
    }

    if (finalizedRows.length === 0) {
        return { finalized: [], overflow };
    }

    // Batch serialize all finalized battles in one pass instead of N+1 per row.
    const finalized = await serializeBattles(finalizedRows);

    for (const row of finalizedRows) {
        if (row.winnerId !== null) {
            void checkBattleWinMilestone(row.winnerId);
        }
    }

    const guildIds = [
        ...new Set(
            finalized
                .map((b) => (b.guild_id ? BigInt(b.guild_id) : null))
                .filter((id): id is bigint => id !== null)
        )
    ];

    const guildLangs =
        guildIds.length > 0
            ? new Map(
                  (
                      await db
                          .select({ id: guild.id, lang: guild.lang })
                          .from(guild)
                          .where(inArray(guild.id, guildIds))
                  ).map((g) => [g.id.toString(), g.lang])
              )
            : new Map<string, string>();

    for (const b of finalized) {
        b.guild_lang = b.guild_id ? (guildLangs.get(b.guild_id) ?? "en") : "en";
    }

    return { finalized, overflow };
}

export async function getBattleById(
    id: bigint,
    viewerUserId?: bigint | null
): Promise<SerializedBattle | null> {
    const [row] = await db.select().from(battle).where(eq(battle.id, id)).limit(1);
    if (!row) return null;

    const isWebBattle = row.guildId === null && row.messageId === null;
    if (isWebBattle && row.status === "OPEN" && new Date(row.endsAt).getTime() <= Date.now()) {
        const finalized = await finalizeBattleRowInDb(row);
        if (finalized.finalized && finalized.row.winnerId !== null) {
            await checkBattleWinMilestone(finalized.row.winnerId);
        }
        const [serialized] = await serializeBattles([finalized.row], viewerUserId);
        return serialized;
    }

    const [serialized] = await serializeBattles([row], viewerUserId);
    return serialized;
}

export async function listBattles(opts: {
    status?: BattleStatus;
    guildId?: bigint | null;
    userId?: bigint | null;
    viewerUserId?: bigint | null;
    excludeExplicit?: boolean;
    limit?: number;
    offset?: number;
}): Promise<SerializedBattle[]> {
    // Only auto-finalize web battles; Discord-backed battles are finalized by the bot poller.
    await finalizeDueBattles(20, { webOnly: true });

    const conditions: SQL[] = [];
    if (opts.status) conditions.push(eq(battle.status, opts.status));
    if (opts.guildId !== undefined && opts.guildId !== null) {
        conditions.push(eq(battle.guildId, opts.guildId));
    }
    if (opts.userId) {
        conditions.push(or(eq(battle.userAId, opts.userId), eq(battle.userBId, opts.userId))!);
    }
    if (opts.excludeExplicit) {
        conditions.push(
            sql`NOT EXISTS (SELECT 1 FROM egg e WHERE (e.id = ${battle.eggAId} OR e.id = ${battle.eggBId}) AND e.rating = 'EXPLICIT')`
        );
    }

    const limit = Math.min(Math.max(opts.limit ?? 30, 1), 100);
    const offset = Math.max(opts.offset ?? 0, 0);

    const rows = await db
        .select()
        .from(battle)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(sql`${battle.id} DESC`)
        .limit(limit)
        .offset(offset);

    return serializeBattles(rows, opts.viewerUserId);
}

export async function createBattle(opts: {
    guildId?: bigint | null;
    isNsfw?: boolean;
    eggAId?: number | null;
    eggBId?: number | null;
    userAId?: bigint | null;
    userBId?: bigint | null;
    isChallenge?: boolean;
    allowSecret?: boolean;
    allowSecretA?: boolean;
    allowSecretB?: boolean;
    durationMinutes?: number;
    tag?: string | null;
}): Promise<SerializedBattle> {
    if (
        opts.eggAId !== undefined &&
        opts.eggAId !== null &&
        opts.eggBId !== undefined &&
        opts.eggBId !== null &&
        opts.eggAId === opts.eggBId
    ) {
        throw new ApiError(400, "same_egg", "Both fighters cannot be the same Egg.");
    }

    const rawTag = opts.tag?.trim() ?? "";
    const cleanTag = rawTag ? normalizeTag(rawTag) : null;
    if (rawTag && !cleanTag) {
        throw new ApiError(
            400,
            "invalid_tag",
            "Invalid tag. Use lowercase letters, numbers, and hyphens (max 24 chars)."
        );
    }

    // Ensure the guild row exists before inserting battle with guild_id FK.
    const guildRow = opts.guildId ? await getOrCreateGuildRow(opts.guildId) : null;

    let eggA: SerializedEgg | null = null;
    let eggB: SerializedEgg | null = null;

    if (opts.eggAId !== undefined && opts.eggAId !== null) {
        eggA = await checkFighterEgg({
            eggId: opts.eggAId,
            guildId: opts.guildId,
            isNsfw: opts.isNsfw,
            allowSecret: Boolean(opts.isChallenge || opts.allowSecretA || opts.allowSecret)
        });
    }
    if (opts.eggBId !== undefined && opts.eggBId !== null) {
        eggB = await checkFighterEgg({
            eggId: opts.eggBId,
            guildId: opts.guildId,
            isNsfw: opts.isNsfw,
            allowSecret: Boolean(opts.isChallenge || opts.allowSecretB || opts.allowSecret)
        });
    }

    if (!eggA) {
        const picked = await pickRandomEgg({
            guildId: opts.guildId,
            isNsfw: opts.isNsfw,
            tag: cleanTag,
            excludeIds: eggB ? [eggB.id] : undefined,
            targetVoteScore: eggB ? eggB.vote_score : null
        });
        eggA = picked.egg;
    }

    if (!eggB) {
        const excluded = eggA ? [eggA.id] : undefined;
        const picked = await pickRandomEgg({
            guildId: opts.guildId,
            isNsfw: opts.isNsfw,
            tag: cleanTag,
            excludeIds: excluded,
            targetVoteScore: eggA ? eggA.vote_score : null
        });
        eggB = picked.egg;
    }

    if (!eggA || !eggB) {
        throw new ApiError(
            404,
            "no_egg",
            cleanTag
                ? `There aren't enough #${cleanTag} Eggs to start a battle.`
                : "There aren't enough Eggs to start a battle."
        );
    }

    if (opts.userAId) await getOrCreateUser(opts.userAId);
    if (opts.userBId) await getOrCreateUser(opts.userBId);

    const durationMs = guildRow
        ? Math.max(60_000, Math.round(Number(guildRow.battleTime) / 1000))
        : Math.min(Math.max(opts.durationMinutes ?? 10, 1), 1440) * 60_000;

    const endsAtIso = new Date(Date.now() + durationMs).toISOString();

    const [created] = await db
        .insert(battle)
        .values({
            guildId: opts.guildId ?? null,
            eggAId: eggA.id,
            eggBId: eggB.id,
            userAId: opts.userAId ?? null,
            userBId: opts.userBId ?? null,
            endsAt: endsAtIso,
            status: "OPEN"
        })
        .returning();

    const [serialized] = await serializeBattles([created]);
    return serialized;
}

export async function updateBattleMessage(
    id: bigint,
    patch: { channel_id?: bigint | null; message_id?: bigint | null }
): Promise<SerializedBattle | null> {
    const [updated] = await db
        .update(battle)
        .set({
            channelId: patch.channel_id ?? null,
            messageId: patch.message_id ?? null
        })
        .where(eq(battle.id, id))
        .returning();

    if (!updated) return null;
    const [serialized] = await serializeBattles([updated]);
    return serialized;
}

/**
 * Deletes an OPEN battle only if it was never posted to Discord (no channel_id/message_id),
 * used by the bot to clean up when sending the battle message fails.
 */
export async function deleteOrphanedBattle(id: bigint): Promise<boolean> {
    const [deleted] = await db
        .delete(battle)
        .where(
            and(
                eq(battle.id, id),
                eq(battle.status, "OPEN"),
                isNull(battle.channelId),
                isNull(battle.messageId)
            )
        )
        .returning({ id: battle.id });
    return Boolean(deleted);
}
