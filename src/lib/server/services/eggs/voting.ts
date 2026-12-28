import { and, eq, sql } from "drizzle-orm";

import { db } from "$lib/server/db";
import { egg, eggVote } from "$lib/server/db/bot-schema";
import { ApiError } from "$lib/server/api/http";
import {
    resolveVoteTransition,
    type EffectiveVote,
    type VoteAction,
    type VoteValue
} from "$lib/server/egg-voting";
import { checkVoteMilestone } from "$lib/server/services/notifications";
import { getOrCreateUser } from "$lib/server/services/users";
import { hydrateEggs, type SerializedEgg } from "./hydration";

export async function voteEgg(
    eggId: number,
    voterId: bigint,
    value: VoteValue
): Promise<{
    egg: SerializedEgg;
    vote_score: number;
    my_vote: EffectiveVote;
    action: VoteAction;
}> {
    const voter = await getOrCreateUser(voterId);
    if (voter.banned) {
        throw new ApiError(403, "banned", "You are banned from voting on Eggs.");
    }

    const txResult = await db.transaction(async (tx) => {
        const [target] = await tx
            .select()
            .from(egg)
            .where(eq(egg.id, eggId))
            .for("update")
            .limit(1);

        if (!target || target.pendingScan) {
            throw new ApiError(404, "not_found", `Egg #${eggId} does not exist.`, {
                egg_id: eggId
            });
        }

        const [existing] = await tx
            .select()
            .from(eggVote)
            .where(and(eq(eggVote.eggId, eggId), eq(eggVote.voterId, voterId)))
            .limit(1);

        const previousVote: EffectiveVote = existing ? (existing.value === 1 ? 1 : -1) : 0;
        const { nextVote, action } = resolveVoteTransition(previousVote, value);

        if (nextVote === 0) {
            await tx
                .delete(eggVote)
                .where(and(eq(eggVote.eggId, eggId), eq(eggVote.voterId, voterId)));
        } else if (existing) {
            await tx
                .update(eggVote)
                .set({ value: nextVote, updatedAt: new Date().toISOString() })
                .where(eq(eggVote.id, existing.id));
        } else {
            await tx.insert(eggVote).values({ eggId, voterId, value: nextVote });
        }

        const [sumRow] = await tx
            .select({ score: sql<number>`coalesce(sum(${eggVote.value}), 0)::int` })
            .from(eggVote)
            .where(eq(eggVote.eggId, eggId));
        const voteScore = Number(sumRow?.score ?? 0);

        const [updatedRow] = await tx
            .update(egg)
            .set({ voteScore })
            .where(eq(egg.id, eggId))
            .returning();

        return { updatedRow, voteScore, nextVote, action };
    });

    const [hydrated] = await hydrateEggs([txResult.updatedRow], voterId);
    // Only trigger vote-milestone checks on actual upvotes (never downvotes).
    if (txResult.action === "upvoted" && txResult.voteScore > 0) {
        void checkVoteMilestone(eggId, txResult.voteScore);
    }
    return {
        egg: hydrated,
        vote_score: txResult.voteScore,
        my_vote: txResult.nextVote,
        action: txResult.action
    };
}
