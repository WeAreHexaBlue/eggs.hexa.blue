export interface BattleStealInput {
    status: string;
    eggAId: number | null;
    eggBId: number | null;
    userAId: bigint | null;
    userBId: bigint | null;
    winnerId: number | null;
    winnerUserId: bigint | null;
    stolenAt: string | null;
}

export interface BattleStealTarget {
    winnerUserId: bigint;
    loserUserId: bigint;
    targetEggId: number | null;
}

export function resolveBattleStealTarget(b: BattleStealInput): BattleStealTarget | null {
    if (
        b.status !== "FINISHED" ||
        b.userAId === null ||
        b.userBId === null ||
        b.winnerId === null ||
        b.winnerUserId === null
    ) {
        return null;
    }

    if (b.winnerUserId === b.userAId) {
        return {
            winnerUserId: b.userAId,
            loserUserId: b.userBId,
            targetEggId: b.eggBId
        };
    }

    if (b.winnerUserId === b.userBId) {
        return {
            winnerUserId: b.userBId,
            loserUserId: b.userAId,
            targetEggId: b.eggAId
        };
    }

    return null;
}

export function evaluateBattleStealEligibility(opts: {
    battle: BattleStealInput;
    targetEggExists: boolean;
    winnerAlreadyCollected: boolean;
}): {
    loserUserId: bigint | null;
    stealableEggId: number | null;
    winnerAlreadyCollected: boolean;
} {
    const target = resolveBattleStealTarget(opts.battle);
    if (!target) {
        return {
            loserUserId: null,
            stealableEggId: null,
            winnerAlreadyCollected: false
        };
    }

    if (opts.battle.stolenAt !== null || target.targetEggId === null || !opts.targetEggExists) {
        return {
            loserUserId: target.loserUserId,
            stealableEggId: null,
            winnerAlreadyCollected: false
        };
    }

    if (opts.winnerAlreadyCollected) {
        return {
            loserUserId: target.loserUserId,
            stealableEggId: null,
            winnerAlreadyCollected: true
        };
    }

    return {
        loserUserId: target.loserUserId,
        stealableEggId: target.targetEggId,
        winnerAlreadyCollected: false
    };
}

export type StealValidationResult =
    | { ok: true; loserUserId: bigint; targetEggId: number }
    | { ok: false; status: number; code: string; message: string; eggId?: number };

export function validateStealAttempt(opts: {
    battle: BattleStealInput;
    actorId: bigint;
    targetEggExists: boolean;
    winnerAlreadyCollected: boolean;
}): StealValidationResult {
    const { battle } = opts;

    if (battle.status !== "FINISHED") {
        return {
            ok: false,
            status: 409,
            code: "not_finished",
            message: "This battle has not finished yet."
        };
    }

    if (battle.userAId === null || battle.userBId === null) {
        return {
            ok: false,
            status: 400,
            code: "not_a_challenge",
            message: "Only user challenges allow stealing Eggs."
        };
    }

    if (battle.winnerUserId === null || battle.winnerId === null) {
        return {
            ok: false,
            status: 409,
            code: "no_winner",
            message: "This battle ended without a winner."
        };
    }

    if (battle.winnerUserId !== opts.actorId) {
        return {
            ok: false,
            status: 403,
            code: "not_winner",
            message: "Only the battle winner can steal the opponent's Egg."
        };
    }

    if (battle.stolenAt !== null) {
        return {
            ok: false,
            status: 409,
            code: "already_stolen",
            message: "The Egg from this battle has already been stolen."
        };
    }

    const target = resolveBattleStealTarget(battle);
    if (!target || target.targetEggId === null || !opts.targetEggExists) {
        return {
            ok: false,
            status: 404,
            code: "egg_deleted",
            message: "The opponent's Egg no longer exists."
        };
    }

    if (opts.winnerAlreadyCollected) {
        return {
            ok: false,
            status: 409,
            code: "already_collected",
            message: `You already have Egg #${target.targetEggId} in your collection.`,
            eggId: target.targetEggId
        };
    }

    return {
        ok: true,
        loserUserId: target.loserUserId,
        targetEggId: target.targetEggId
    };
}
