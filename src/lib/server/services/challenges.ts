import { and, desc, eq, gt, inArray, lte } from "drizzle-orm";

import { ApiError } from "$lib/server/api/http";
import { db } from "$lib/server/db";
import {
    battle,
    battleChallenge,
    duser,
    egg,
    type ChallengeStatus,
    type Rating
} from "$lib/server/db/bot-schema";
import { isPgUniqueViolation } from "$lib/server/db/helpers";
import {
    fightPoolIds,
    pickUserFighterEgg,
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
import { getOrCreateUser } from "$lib/server/services/users";
import {
    canViewChallengeEggA,
    CHALLENGE_TTL_MS,
    generateChallengeCode,
    isValidChallengeCode,
    normalizeBattleDuration,
    validateChallengeEggs,
    validateChallengeOpen
} from "$lib/server/web-challenges";

export type ChallengeRow = typeof battleChallenge.$inferSelect;

export interface SerializedChallenge {
    id: string;
    code: string;
    status: ChallengeStatus;
    challenger_id: string;
    challenger_public?: boolean;
    opponent_id: string | null;
    opponent_public?: boolean;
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
    viewerUserId?: bigint | null,
    opts: { skipPreview?: boolean } = {}
): Promise<SerializedChallenge[]> {
    if (rows.length === 0) return [];

    const eggIds = [...new Set(rows.map((r) => r.eggAId))];
    const userIds = [
        ...new Set(
            rows.flatMap((r) =>
                r.opponentId !== null ? [r.challengerId, r.opponentId] : [r.challengerId]
            )
        )
    ];
    const [eggRows, userRows] = await Promise.all([
        db.select().from(egg).where(inArray(egg.id, eggIds)),
        userIds.length > 0
            ? db
                  .select({ id: duser.id, public: duser.public })
                  .from(duser)
                  .where(inArray(duser.id, userIds))
            : Promise.resolve([])
    ]);
    const publicMap = new Map(userRows.map((u) => [u.id.toString(), u.public]));
    const nowMs = Date.now();
    const rowById = new Map(eggRows.map((r) => [r.id, r]));

    const visibleForPreview = new Set<number>();
    if (!opts.skipPreview) {
        for (const row of rows) {
            const eggRow = rowById.get(row.eggAId);
            if (!eggRow || eggRow.pendingScan) continue;
            const effectiveStatus: ChallengeStatus =
                row.status === "OPEN" && new Date(row.expiresAt).getTime() <= nowMs
                    ? "EXPIRED"
                    : row.status;
            if (effectiveStatus !== "OPEN") continue;
            if (
                canViewChallengeEggA({
                    eggASecret: eggRow.secret,
                    viewerUserId,
                    challengerId: row.challengerId,
                    acceptorId: row.opponentId
                })
            ) {
                visibleForPreview.add(eggRow.id);
            }
        }
    }

    const enriched = await Promise.all(
        eggRows.map((row) =>
            visibleForPreview.has(row.id) ? ensureEggEmbedPreview(row) : Promise.resolve(row)
        )
    );
    const hydrated = await hydrateEggs(enriched, viewerUserId);
    const eggMap = new Map(hydrated.map((item) => [item.id, item]));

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

        const challengerId = row.challengerId.toString();
        const opponentId = row.opponentId !== null ? row.opponentId.toString() : null;

        return {
            id: row.id.toString(),
            code: row.code,
            status: effectiveStatus,
            challenger_id: challengerId,
            challenger_public: publicMap.get(challengerId) ?? true,
            opponent_id: opponentId,
            opponent_public: opponentId ? (publicMap.get(opponentId) ?? true) : true,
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
    const eggA = await pickUserFighterEgg({
        userId: opts.challengerId,
        eggId: opts.eggAId,
        allowSecret: false,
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
        } catch (err) {
            if (!isPgUniqueViolation(err)) {
                console.error("[challenges] failed to create web challenge:", err);
                throw err;
            }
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

    const combined = await serializeChallengeRows([...outRows, ...inRows], userId, {
        skipPreview: true
    });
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

    const earlyCheck = validateChallengeOpen({
        status: row.status,
        expiresAt: row.expiresAt,
        challengerId: row.challengerId,
        acceptorId: opts.acceptorId
    });
    if (!earlyCheck.ok) {
        throw new ApiError(earlyCheck.httpStatus, earlyCheck.code, earlyCheck.message);
    }

    const eggARow = await getEggRowById(row.eggAId);
    if (!eggARow || eggARow.pendingScan) {
        throw new ApiError(404, "not_found", "The challenger's Egg is no longer available.");
    }

    const eggB = await pickUserFighterEgg({
        userId: opts.acceptorId,
        eggId: opts.eggBId,
        excludeIds: [eggARow.id],
        targetVoteScore: eggARow.voteScore,
        allowSecret: false,
        allowedRatings: opts.allowedRatings
    });

    const check = validateChallengeEggs({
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

export function redactChallengeForWebViewer(
    ch: SerializedChallenge,
    opts: { viewerUserId?: bigint | null; isGlobalMod?: boolean; showExplicit?: boolean } = {}
): SerializedChallenge {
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
        if (
            redacted.challenger_id &&
            redacted.challenger_id !== viewerStr &&
            redacted.challenger_public === false
        ) {
            redacted.challenger_id = "";
        }
        if (
            redacted.opponent_id &&
            redacted.opponent_id !== viewerStr &&
            redacted.opponent_public === false
        ) {
            redacted.opponent_id = null;
        }
    }
    return redacted;
}
