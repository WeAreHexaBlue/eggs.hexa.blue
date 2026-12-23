import { and, count, desc, eq, gt, inArray, lte } from "drizzle-orm";

import { ApiError } from "$lib/server/api/http";
import { db } from "$lib/server/db";
import {
    battle,
    battleChallenge,
    egg,
    type ChallengeStatus,
    type Rating
} from "$lib/server/db/bot-schema";
import { pickMmrCandidateId } from "$lib/server/egg-voting";
import {
    checkFighterEgg,
    fightPoolIds,
    serializeBattles,
    type SerializedBattle
} from "$lib/server/services/battles";
import {
    ensureEggEmbedPreview,
    getEggRowById,
    hydrateEggs,
    redactEggForViewer,
    type SerializedEgg
} from "$lib/server/services/eggs";
import { findUser, getOrCreateUser } from "$lib/server/services/users";
import {
    canViewChallengeEggA,
    CHALLENGE_TTL_MS,
    generateChallengeCode,
    isValidChallengeCode,
    normalizeBattleDuration,
    validateChallengeAcceptance
} from "$lib/server/web-challenges";

export type ChallengeRow = typeof battleChallenge.$inferSelect;

export interface SerializedChallenge {
    id: string;
    code: string;
    status: ChallengeStatus;
    challenger_id: string;
    opponent_id: string | null;
    egg_a_id: number;
    egg_a: SerializedEgg | null;
    egg_a_redacted?: "secret" | "pending_scan" | "explicit" | null;
    duration_minutes: number;
    battle_id: string | null;
    created_at: string;
    expires_at: string;
}

export async function expireStaleChallenges(now = new Date()): Promise<void> {
    await db
        .update(battleChallenge)
        .set({ status: "EXPIRED" })
        .where(
            and(
                eq(battleChallenge.status, "OPEN"),
                lte(battleChallenge.expiresAt, now.toISOString())
            )
        );
}

async function serializeChallengeRows(
    rows: ChallengeRow[],
    viewerUserId?: bigint | null
): Promise<SerializedChallenge[]> {
    if (rows.length === 0) return [];

    const eggIds = [...new Set(rows.map((r) => r.eggAId))];
    const eggRows = await db.select().from(egg).where(inArray(egg.id, eggIds));
    const enriched = await Promise.all(eggRows.map((row) => ensureEggEmbedPreview(row)));
    const hydrated = await hydrateEggs(enriched, viewerUserId);
    const eggMap = new Map(hydrated.map((item) => [item.id, item]));
    const nowMs = Date.now();

    return rows.map((row) => {
        const eggA = eggMap.get(row.eggAId) ?? null;
        let eggARedacted: "secret" | "pending_scan" | "explicit" | null = null;
        if (eggA?.pending_scan) {
            eggARedacted = "pending_scan";
        } else if (
            eggA &&
            !canViewChallengeEggA({
                eggASecret: eggA.secret,
                viewerUserId,
                challengerId: row.challengerId,
                acceptorId: row.opponentId
            })
        ) {
            eggARedacted = "secret";
        }

        const effectiveStatus: ChallengeStatus =
            row.status === "OPEN" && new Date(row.expiresAt).getTime() <= nowMs
                ? "EXPIRED"
                : row.status;

        return {
            id: row.id.toString(),
            code: row.code,
            status: effectiveStatus,
            challenger_id: row.challengerId.toString(),
            opponent_id: row.opponentId !== null ? row.opponentId.toString() : null,
            egg_a_id: row.eggAId,
            egg_a: eggA && !eggARedacted ? eggA : null,
            egg_a_redacted: eggARedacted,
            duration_minutes: row.durationMinutes,
            battle_id: row.battleId !== null ? row.battleId.toString() : null,
            created_at: row.createdAt,
            expires_at: row.expiresAt
        };
    });
}

async function pickNonSecretUserFighterEgg(opts: {
    userId: bigint;
    eggId?: number | null;
    excludeIds?: number[];
    targetVoteScore?: number | null;
    allowedRatings?: Rating[];
}): Promise<SerializedEgg> {
    const pool = await fightPoolIds(opts.userId);
    if (pool.length === 0) {
        throw new ApiError(
            404,
            "empty_pool",
            "You don't have any eligible Eggs (create or collect an Egg first)."
        );
    }

    const excluded = new Set(opts.excludeIds ?? []);

    if (opts.eggId !== undefined && opts.eggId !== null) {
        if (excluded.has(opts.eggId)) {
            throw new ApiError(400, "same_egg", "Challenger and opponent Eggs must be different.");
        }
        if (!pool.includes(opts.eggId)) {
            throw new ApiError(
                403,
                "not_your_egg",
                `Egg #${opts.eggId} was neither created nor collected by you.`,
                { egg_id: opts.eggId }
            );
        }
        const allowExplicit = opts.allowedRatings ? opts.allowedRatings.includes("EXPLICIT") : true;
        const checked = await checkFighterEgg({
            eggId: opts.eggId,
            guildId: null,
            isNsfw: allowExplicit,
            allowSecret: false
        });
        if (opts.allowedRatings && !opts.allowedRatings.includes(checked.rating)) {
            throw new ApiError(403, "rating_not_allowed", "Selected Egg rating is not allowed.");
        }
        return checked;
    }

    const candidateIds = pool.filter((id) => !excluded.has(id));
    if (candidateIds.length === 0) {
        throw new ApiError(404, "empty_pool", "You don't have any other non-secret Eggs to fight.");
    }

    const conditions = [
        inArray(egg.id, candidateIds),
        eq(egg.secret, false),
        eq(egg.pendingScan, false)
    ];
    if (opts.allowedRatings && opts.allowedRatings.length > 0) {
        conditions.push(inArray(egg.rating, opts.allowedRatings));
    }
    const where = and(...conditions);

    let pickedRow: typeof egg.$inferSelect | undefined;
    if (opts.targetVoteScore !== undefined && opts.targetVoteScore !== null) {
        const candidates = await db
            .select({ id: egg.id, voteScore: egg.voteScore })
            .from(egg)
            .where(where);
        const pickedId = pickMmrCandidateId(opts.targetVoteScore, candidates);
        if (pickedId !== null) {
            pickedRow = (await getEggRowById(pickedId)) ?? undefined;
        }
    } else {
        const [countRow] = await db.select({ c: count() }).from(egg).where(where);
        const total = Number(countRow?.c ?? 0);
        if (total > 0) {
            const offset = Math.floor(Math.random() * total);
            [pickedRow] = await db.select().from(egg).where(where).offset(offset).limit(1);
        }
    }

    if (!pickedRow) {
        throw new ApiError(404, "empty_pool", "You don't have any non-secret Eggs that can fight.");
    }

    const enriched = await ensureEggEmbedPreview(pickedRow);
    const [hydrated] = await hydrateEggs([enriched], opts.userId);
    return hydrated;
}

export async function listUserChallengePoolEggs(
    userId: bigint,
    opts: { allowedRatings?: Rating[]; limit?: number } = {}
): Promise<SerializedEgg[]> {
    const pool = await fightPoolIds(userId);
    if (pool.length === 0) return [];

    const conditions = [inArray(egg.id, pool), eq(egg.secret, false), eq(egg.pendingScan, false)];
    if (opts.allowedRatings && opts.allowedRatings.length > 0) {
        conditions.push(inArray(egg.rating, opts.allowedRatings));
    }

    const rows = await db
        .select()
        .from(egg)
        .where(and(...conditions))
        .orderBy(desc(egg.id))
        .limit(Math.min(Math.max(opts.limit ?? 150, 1), 300));

    return hydrateEggs(rows, userId);
}

export async function createWebChallenge(opts: {
    challengerId: bigint;
    eggAId?: number | null;
    durationMinutes?: unknown;
    allowedRatings?: Rating[];
}): Promise<SerializedChallenge> {
    const challenger = await getOrCreateUser(opts.challengerId);
    if (challenger.banned) {
        throw new ApiError(403, "banned", "You are banned from creating challenges.");
    }

    const durationMinutes = normalizeBattleDuration(opts.durationMinutes);
    const eggA = await pickNonSecretUserFighterEgg({
        userId: opts.challengerId,
        eggId: opts.eggAId,
        allowedRatings: opts.allowedRatings
    });

    const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS).toISOString();

    for (let attempt = 0; attempt < 5; attempt++) {
        const code = generateChallengeCode();
        try {
            const [created] = await db
                .insert(battleChallenge)
                .values({
                    code,
                    challengerId: opts.challengerId,
                    eggAId: eggA.id,
                    durationMinutes,
                    status: "OPEN",
                    expiresAt
                })
                .returning();
            const [serialized] = await serializeChallengeRows([created], opts.challengerId);
            return serialized;
        } catch {
            // Retry on rare unique code collision
        }
    }

    throw new ApiError(500, "challenge_create_failed", "Could not generate a unique invite link.");
}

export async function getWebChallengeByCode(
    code: string,
    viewerUserId?: bigint | null
): Promise<SerializedChallenge | null> {
    if (!isValidChallengeCode(code)) return null;
    await expireStaleChallenges();

    const [row] = await db
        .select()
        .from(battleChallenge)
        .where(eq(battleChallenge.code, code))
        .limit(1);
    if (!row) return null;

    const [serialized] = await serializeChallengeRows([row], viewerUserId);
    return serialized;
}

export async function listUserWebChallenges(
    userId: bigint,
    limit = 30
): Promise<{ outgoing: SerializedChallenge[]; incoming: SerializedChallenge[] }> {
    await expireStaleChallenges();

    const capped = Math.min(Math.max(limit, 1), 50);
    const [outRows, inRows] = await Promise.all([
        db
            .select()
            .from(battleChallenge)
            .where(eq(battleChallenge.challengerId, userId))
            .orderBy(desc(battleChallenge.id))
            .limit(capped),
        db
            .select()
            .from(battleChallenge)
            .where(eq(battleChallenge.opponentId, userId))
            .orderBy(desc(battleChallenge.id))
            .limit(capped)
    ]);

    const combined = await serializeChallengeRows([...outRows, ...inRows], userId);
    const byId = new Map(combined.map((item) => [item.id, item]));

    return {
        outgoing: outRows.map((r) => byId.get(r.id.toString())!).filter(Boolean),
        incoming: inRows.map((r) => byId.get(r.id.toString())!).filter(Boolean)
    };
}

export async function cancelWebChallenge(
    code: string,
    actorUserId: bigint
): Promise<SerializedChallenge> {
    if (!isValidChallengeCode(code)) {
        throw new ApiError(404, "not_found", "Challenge invite not found.");
    }
    await expireStaleChallenges();

    const [row] = await db
        .select()
        .from(battleChallenge)
        .where(eq(battleChallenge.code, code))
        .limit(1);
    if (!row) {
        throw new ApiError(404, "not_found", "Challenge invite not found.");
    }
    if (row.challengerId !== actorUserId) {
        throw new ApiError(403, "forbidden", "Only the challenger can cancel this invite.");
    }
    if (row.status !== "OPEN") {
        throw new ApiError(
            409,
            "challenge_not_open",
            "This challenge invite can no longer be cancelled."
        );
    }

    const [updated] = await db
        .update(battleChallenge)
        .set({ status: "CANCELLED" })
        .where(and(eq(battleChallenge.id, row.id), eq(battleChallenge.status, "OPEN")))
        .returning();

    if (!updated) {
        throw new ApiError(
            409,
            "challenge_not_open",
            "This challenge invite can no longer be cancelled."
        );
    }

    const [serialized] = await serializeChallengeRows([updated], actorUserId);
    return serialized;
}

export async function acceptWebChallenge(opts: {
    code: string;
    acceptorId: bigint;
    eggBId?: number | null;
    allowedRatings?: Rating[];
}): Promise<{ challenge: SerializedChallenge; battle: SerializedBattle }> {
    if (!isValidChallengeCode(opts.code)) {
        throw new ApiError(404, "not_found", "Challenge invite not found.");
    }

    const acceptor = await getOrCreateUser(opts.acceptorId);
    if (acceptor.banned) {
        throw new ApiError(403, "banned", "You are banned from accepting challenges.");
    }

    await expireStaleChallenges();

    const [row] = await db
        .select()
        .from(battleChallenge)
        .where(eq(battleChallenge.code, opts.code))
        .limit(1);
    if (!row) {
        throw new ApiError(404, "not_found", "Challenge invite not found.");
    }

    if (row.challengerId === opts.acceptorId) {
        throw new ApiError(
            400,
            "cannot_accept_own_challenge",
            "You cannot accept your own challenge invite."
        );
    }

    const earlyCheck = validateChallengeAcceptance({
        status: row.status,
        expiresAt: row.expiresAt,
        challengerId: row.challengerId,
        acceptorId: opts.acceptorId,
        eggAId: row.eggAId,
        eggBId: row.eggAId + 1,
        eggASecret: false,
        eggBSecret: false
    });
    if (!earlyCheck.ok) {
        throw new ApiError(earlyCheck.httpStatus, earlyCheck.code, earlyCheck.message);
    }

    const eggARow = await getEggRowById(row.eggAId);
    if (!eggARow || eggARow.pendingScan) {
        throw new ApiError(404, "not_found", "The challenger's Egg is no longer available.");
    }

    const eggB = await pickNonSecretUserFighterEgg({
        userId: opts.acceptorId,
        eggId: opts.eggBId,
        excludeIds: [eggARow.id],
        targetVoteScore: eggARow.voteScore,
        allowedRatings: opts.allowedRatings
    });

    const check = validateChallengeAcceptance({
        status: row.status,
        expiresAt: row.expiresAt,
        challengerId: row.challengerId,
        acceptorId: opts.acceptorId,
        eggAId: eggARow.id,
        eggBId: eggB.id,
        eggASecret: eggARow.secret,
        eggBSecret: eggB.secret
    });
    if (!check.ok) {
        throw new ApiError(check.httpStatus, check.code, check.message);
    }

    await getOrCreateUser(row.challengerId);

    const endsAtIso = new Date(Date.now() + row.durationMinutes * 60_000).toISOString();
    const nowIso = new Date().toISOString();

    const { claimedChallenge, createdBattle } = await db.transaction(async (tx) => {
        const [claimed] = await tx
            .update(battleChallenge)
            .set({
                status: "ACCEPTED",
                opponentId: opts.acceptorId
            })
            .where(
                and(
                    eq(battleChallenge.id, row.id),
                    eq(battleChallenge.status, "OPEN"),
                    gt(battleChallenge.expiresAt, nowIso)
                )
            )
            .returning();

        if (!claimed) {
            throw new ApiError(
                409,
                "challenge_not_open",
                "This challenge invite is no longer open."
            );
        }

        const [battleRow] = await tx
            .insert(battle)
            .values({
                guildId: null,
                eggAId: eggARow.id,
                eggBId: eggB.id,
                userAId: row.challengerId,
                userBId: opts.acceptorId,
                endsAt: endsAtIso,
                status: "OPEN"
            })
            .returning();

        const [linked] = await tx
            .update(battleChallenge)
            .set({ battleId: battleRow.id })
            .where(eq(battleChallenge.id, claimed.id))
            .returning();

        return { claimedChallenge: linked ?? claimed, createdBattle: battleRow };
    });

    const [[serializedChallenge], [serializedBattle]] = await Promise.all([
        serializeChallengeRows([claimedChallenge], opts.acceptorId),
        serializeBattles([createdBattle], opts.acceptorId)
    ]);

    return { challenge: serializedChallenge, battle: serializedBattle };
}

export function redactChallengeEggForViewer(
    ch: SerializedChallenge,
    opts: { viewerUserId?: bigint | null; isGlobalMod?: boolean } = {}
): SerializedChallenge {
    return {
        ...ch,
        egg_a: ch.egg_a ? redactEggForViewer(ch.egg_a, opts) : null
    };
}

export async function redactChallengeForWebViewer(
    ch: SerializedChallenge,
    opts: { viewerUserId?: bigint | null; isGlobalMod?: boolean; showExplicit?: boolean } = {}
): Promise<SerializedChallenge> {
    const redacted = redactChallengeEggForViewer(ch, {
        viewerUserId: opts.viewerUserId,
        isGlobalMod: opts.isGlobalMod
    });
    if (opts.showExplicit === false && redacted.egg_a?.rating === "EXPLICIT") {
        redacted.egg_a = null;
        redacted.egg_a_redacted = "explicit";
    }
    if (!opts.isGlobalMod) {
        const viewerStr = opts.viewerUserId?.toString() ?? null;
        const [chUser, oppUser] = await Promise.all([
            redacted.challenger_id && redacted.challenger_id !== viewerStr
                ? findUser(BigInt(redacted.challenger_id))
                : null,
            redacted.opponent_id && redacted.opponent_id !== viewerStr
                ? findUser(BigInt(redacted.opponent_id))
                : null
        ]);
        if (chUser && !chUser.public) redacted.challenger_id = "";
        if (oppUser && !oppUser.public) redacted.opponent_id = null;
    }
    return redacted;
}
