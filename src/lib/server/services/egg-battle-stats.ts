import { and, eq, inArray, sql } from "drizzle-orm";

import { db } from "$lib/server/db";
import { battle } from "$lib/server/db/bot-schema";
import { mergeEggBattleStatRows, type EggBattleStats } from "$lib/server/egg-fields";

function querySideBattleStats(
    sideColumn: typeof battle.eggAId | typeof battle.eggBId,
    eggIds: number[]
) {
    return db
        .select({
            eggId: sideColumn,
            wins: sql<number>`count(*) filter (where ${battle.winnerId} = ${sideColumn})::int`,
            losses: sql<number>`count(*) filter (where ${battle.winnerId} is not null and ${battle.winnerId} <> ${sideColumn})::int`,
            ties: sql<number>`count(*) filter (where ${battle.winnerId} is null)::int`
        })
        .from(battle)
        .where(and(eq(battle.status, "FINISHED"), inArray(sideColumn, eggIds)))
        .groupBy(sideColumn);
}

export async function fetchEggBattleStats(eggIds: number[]): Promise<Map<number, EggBattleStats>> {
    if (eggIds.length === 0) return new Map();

    const [sideA, sideB] = await Promise.all([
        querySideBattleStats(battle.eggAId, eggIds),
        querySideBattleStats(battle.eggBId, eggIds)
    ]);

    return mergeEggBattleStatRows(sideA, sideB);
}
