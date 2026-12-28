import crypto from "node:crypto";
import type { ChallengeStatus } from "./db/bot-schema";

export const CHALLENGE_TTL_MS = 24 * 60 * 60 * 1000;
export const MIN_BATTLE_DURATION_MINUTES = 1;
export const MAX_BATTLE_DURATION_MINUTES = 1440;
export const DEFAULT_BATTLE_DURATION_MINUTES = 5;

export function isValidBattleDuration(value: unknown): value is number {
    return (
        typeof value === "number" &&
        Number.isSafeInteger(value) &&
        value >= MIN_BATTLE_DURATION_MINUTES &&
        value <= MAX_BATTLE_DURATION_MINUTES
    );
}

export function normalizeBattleDuration(value: unknown): number {
    if (typeof value === "number" && Number.isFinite(value)) {
        const rounded = Math.trunc(value);
        if (rounded >= MIN_BATTLE_DURATION_MINUTES && rounded <= MAX_BATTLE_DURATION_MINUTES) {
            return rounded;
        }
    }
    if (typeof value === "string" && /^\d+$/.test(value.trim())) {
        const parsed = Number(value.trim());
        if (parsed >= MIN_BATTLE_DURATION_MINUTES && parsed <= MAX_BATTLE_DURATION_MINUTES) {
            return parsed;
        }
    }
    return DEFAULT_BATTLE_DURATION_MINUTES;
}

export function isValidChallengeCode(code: string): boolean {
    return /^[A-Za-z0-9_-]{6,32}$/.test(code);
}

export function generateChallengeCode(): string {
    return crypto.randomBytes(9).toString("base64url");
}

export interface ChallengeAcceptanceInput {
    status: ChallengeStatus;
    expiresAt: string;
    challengerId: bigint;
    acceptorId: bigint;
    eggAId: number;
    eggBId: number;
    eggASecret: boolean;
    eggBSecret: boolean;
    now?: Date;
}

export type ChallengeAcceptanceValidation =
    { ok: true } | { ok: false; code: string; httpStatus: number; message: string };

export function validateChallengeOpen(input: {
    status: ChallengeStatus;
    expiresAt: string;
    challengerId: bigint;
    acceptorId: bigint;
    now?: Date;
}): ChallengeAcceptanceValidation {
    const now = input.now ?? new Date();
    const expiresMs = new Date(input.expiresAt).getTime();

    if (input.status === "CANCELLED") {
        return {
            ok: false,
            code: "challenge_cancelled",
            httpStatus: 409,
            message: "This challenge invite has been cancelled."
        };
    }

    if (input.status === "ACCEPTED") {
        return {
            ok: false,
            code: "challenge_already_accepted",
            httpStatus: 409,
            message: "This challenge invite has already been accepted."
        };
    }

    if (input.status === "EXPIRED" || !Number.isFinite(expiresMs) || expiresMs <= now.getTime()) {
        return {
            ok: false,
            code: "challenge_expired",
            httpStatus: 410,
            message: "This challenge invite has expired."
        };
    }

    if (input.status !== "OPEN") {
        return {
            ok: false,
            code: "challenge_not_open",
            httpStatus: 409,
            message: "This challenge invite is not open."
        };
    }

    if (input.challengerId === input.acceptorId) {
        return {
            ok: false,
            code: "cannot_accept_own_challenge",
            httpStatus: 400,
            message: "You cannot accept your own challenge invite."
        };
    }

    return { ok: true };
}

export function validateChallengeEggs(input: {
    eggAId: number;
    eggBId: number;
    eggASecret: boolean;
    eggBSecret: boolean;
}): ChallengeAcceptanceValidation {
    if (input.eggAId === input.eggBId) {
        return {
            ok: false,
            code: "same_egg",
            httpStatus: 400,
            message: "Challenger and opponent Eggs must be different."
        };
    }

    if (input.eggASecret || input.eggBSecret) {
        return {
            ok: false,
            code: "secret_egg_ineligible",
            httpStatus: 400,
            message: "Secret Eggs cannot be used in Challenges."
        };
    }

    return { ok: true };
}

export function validateChallengeAcceptance(
    input: ChallengeAcceptanceInput
): ChallengeAcceptanceValidation {
    const openCheck = validateChallengeOpen({
        status: input.status,
        expiresAt: input.expiresAt,
        challengerId: input.challengerId,
        acceptorId: input.acceptorId,
        now: input.now
    });
    if (!openCheck.ok) return openCheck;

    return validateChallengeEggs({
        eggAId: input.eggAId,
        eggBId: input.eggBId,
        eggASecret: input.eggASecret,
        eggBSecret: input.eggBSecret
    });
}

export function canViewChallengeEggA(input: {
    eggASecret: boolean;
    viewerUserId?: bigint | null;
    challengerId: bigint;
    acceptorId?: bigint | null;
}): boolean {
    if (!input.eggASecret) return true;
    if (input.viewerUserId === undefined || input.viewerUserId === null) return false;
    return (
        input.viewerUserId === input.challengerId ||
        (input.acceptorId !== undefined &&
            input.acceptorId !== null &&
            input.viewerUserId === input.acceptorId)
    );
}
