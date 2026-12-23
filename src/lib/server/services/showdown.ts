import { and, desc, eq, isNotNull } from "drizzle-orm";

import { nextUtcMidnightIso, utcDateKey } from "$lib/server/daily";
import { db } from "$lib/server/db";
import { battle, egg } from "$lib/server/db/bot-schema";
import {
    finalizeDueBattles,
    serializeBattles,
    type SerializedBattle
} from "$lib/server/services/battles";
import { pickShowdownPair } from "$lib/server/showdown";

export async function getOrCreateDailyShowdown(
    opts: { dateUtc?: string; viewerUserId?: bigint | null } = {}
): Promise<SerializedBattle | null> {
    await finalizeDueBattles(10, { webOnly: true });

    const now = new Date();
    const todayUtc = opts.dateUtc ?? utcDateKey(now);

    const [existing] = await db
        .select()
        .from(battle)
        .where(eq(battle.showdownDate, todayUtc))
        .limit(1);

    if (existing) {
        const [serialized] = await serializeBattles([existing], opts.viewerUserId);
        return serialized ?? null;
    }

    const [candidates, prevShowdownRows] = await Promise.all([
        db
            .select({ id: egg.id })
            .from(egg)
            .where(and(eq(egg.pendingScan, false), eq(egg.secret, false), eq(egg.rating, "SAFE")))
            .orderBy(desc(egg.voteScore), desc(egg.id))
            .limit(20),
        db
            .select({ eggAId: battle.eggAId, eggBId: battle.eggBId })
            .from(battle)
            .where(isNotNull(battle.showdownDate))
            .orderBy(desc(battle.showdownDate))
            .limit(1)
    ]);

    const prev = prevShowdownRows[0];
    const previousPair: [number, number] | null =
        prev && prev.eggAId !== null && prev.eggBId !== null ? [prev.eggAId, prev.eggBId] : null;

    const pair = pickShowdownPair(
        candidates.map((c) => c.id),
        todayUtc,
        previousPair
    );
    if (!pair) return null;

    const endsAtIso = nextUtcMidnightIso(new Date(`${todayUtc}T00:00:00.000Z`));

    await db
        .insert(battle)
        .values({
            guildId: null,
            channelId: null,
            messageId: null,
            userAId: null,
            userBId: null,
            eggAId: pair[0],
            eggBId: pair[1],
            status: "OPEN",
            endsAt: endsAtIso,
            showdownDate: todayUtc
        })
        .onConflictDoNothing();

    const [created] = await db
        .select()
        .from(battle)
        .where(eq(battle.showdownDate, todayUtc))
        .limit(1);
    if (!created) return null;

    const [serialized] = await serializeBattles([created], opts.viewerUserId);
    return serialized ?? null;
}
