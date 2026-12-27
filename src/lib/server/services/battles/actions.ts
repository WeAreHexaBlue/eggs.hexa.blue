import { and, eq } from "drizzle-orm";

import { db } from "$lib/server/db";
import { battle, battleVote, egg, userCollectedEggs } from "$lib/server/db/bot-schema";
import { ApiError } from "$lib/server/api/http";
import { resolveBattleStealTarget, validateStealAttempt } from "$lib/server/battle-steal";
import { uncollectEggInTx } from "$lib/server/services/eggs";
import { findGuildRow } from "$lib/server/services/guilds";
import { checkCollectionMilestone } from "$lib/server/services/notifications";
import { getOrCreateUser } from "$lib/server/services/users";
import { finalizeBattleRow } from "./lifecycle";
import { serializeBattles, type SerializedBattle } from "./serialization";

export async function castBattleVote(
    battleId: bigint,
    voterId: bigint,
    choice: number
): Promise<SerializedBattle> {
    if (choice !== 0 && choice !== 1) {
        throw new ApiError(400, "invalid_choice", "Vote choice must be 0 or 1.");
    }

    const voter = await getOrCreateUser(voterId);
    if (voter.banned) {
        throw new ApiError(403, "banned", "You are banned from voting in battles.");
    }

    const outcome = await db.transaction(async (tx) => {
        const [row] = await tx
            .select()
            .from(battle)
            .where(eq(battle.id, battleId))
            .for("update")
            .limit(1);

        if (!row) {
            throw new ApiError(404, "not_found", "Battle does not exist.");
        }

        if (row.status !== "OPEN") {
            throw new ApiError(409, "ended", "This battle has already ended.");
        }

        if (new Date(row.endsAt).getTime() <= Date.now()) {
            return { expired: true, row };
        }

        await tx
            .insert(battleVote)
            .values({ battleId, voterId, choice })
            .onConflictDoUpdate({
                target: [battleVote.battleId, battleVote.voterId],
                set: { choice }
            });

        return { expired: false, row };
    });

    if (outcome.expired) {
        if (outcome.row.guildId === null && outcome.row.messageId === null) {
            await finalizeBattleRow(outcome.row);
        }
        throw new ApiError(409, "ended", "This battle has already ended.");
    }

    const [serialized] = await serializeBattles([outcome.row], voterId);
    if (outcome.row.guildId !== null) {
        const guildRow = await findGuildRow(outcome.row.guildId);
        serialized.guild_lang = guildRow?.lang ?? "en";
    } else {
        serialized.guild_lang = "en";
    }
    return serialized;
}

export async function stealBattleEgg(
    battleId: bigint,
    actorId: bigint
): Promise<{
    battle: SerializedBattle;
    stolen_egg_id: number;
    removed_from_loser: boolean;
}> {
    const actor = await getOrCreateUser(actorId);
    if (actor.banned) {
        throw new ApiError(403, "banned", "You are banned from stealing Eggs.");
    }

    const [initialRow] = await db.select().from(battle).where(eq(battle.id, battleId)).limit(1);
    if (
        initialRow &&
        initialRow.status === "OPEN" &&
        initialRow.guildId === null &&
        initialRow.messageId === null &&
        new Date(initialRow.endsAt).getTime() <= Date.now()
    ) {
        await finalizeBattleRow(initialRow);
    }

    const txResult = await db.transaction(async (tx) => {
        const [row] = await tx
            .select()
            .from(battle)
            .where(eq(battle.id, battleId))
            .for("update")
            .limit(1);

        if (!row) {
            throw new ApiError(404, "not_found", "Battle does not exist.");
        }

        const target = resolveBattleStealTarget(row);
        let targetEggExists = false;
        let winnerAlreadyCollected = false;

        if (
            target &&
            target.targetEggId !== null &&
            row.stolenAt === null &&
            row.winnerUserId === actorId
        ) {
            const [eggRow] = await tx
                .select({ id: egg.id, pendingScan: egg.pendingScan })
                .from(egg)
                .where(eq(egg.id, target.targetEggId))
                .limit(1);
            targetEggExists = Boolean(eggRow && !eggRow.pendingScan);

            if (targetEggExists) {
                const [ownedRow] = await tx
                    .select({ eggId: userCollectedEggs.eggId })
                    .from(userCollectedEggs)
                    .where(
                        and(
                            eq(userCollectedEggs.userId, actorId),
                            eq(userCollectedEggs.eggId, target.targetEggId)
                        )
                    )
                    .limit(1);
                winnerAlreadyCollected = Boolean(ownedRow);
            }
        }

        const check = validateStealAttempt({
            battle: row,
            actorId,
            targetEggExists,
            winnerAlreadyCollected
        });

        if (!check.ok) {
            throw new ApiError(
                check.status,
                check.code,
                check.message,
                check.eggId !== undefined ? { egg_id: check.eggId } : undefined
            );
        }

        const removedFromLoser = await uncollectEggInTx(tx, check.loserUserId, check.targetEggId);

        await tx
            .insert(userCollectedEggs)
            .values({ userId: actorId, eggId: check.targetEggId, guildId: row.guildId ?? null })
            .onConflictDoNothing();

        const [updated] = await tx
            .update(battle)
            .set({
                stolenEggId: check.targetEggId,
                stolenAt: new Date().toISOString()
            })
            .where(eq(battle.id, battleId))
            .returning();

        return {
            updated,
            stolenEggId: check.targetEggId,
            removedFromLoser
        };
    });

    await checkCollectionMilestone(txResult.stolenEggId);

    const [serialized] = await serializeBattles([txResult.updated], actorId);
    if (txResult.updated.guildId !== null) {
        const guildRow = await findGuildRow(txResult.updated.guildId);
        serialized.guild_lang = guildRow?.lang ?? "en";
    } else {
        serialized.guild_lang = "en";
    }

    return {
        battle: serialized,
        stolen_egg_id: txResult.stolenEggId,
        removed_from_loser: txResult.removedFromLoser
    };
}
