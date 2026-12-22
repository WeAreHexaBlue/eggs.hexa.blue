import { requireBot, resolveActor } from "$lib/server/api/auth";
import {
    ApiError,
    handleApi,
    jsonOk,
    parseJsonBody,
    parsePositiveInt,
    parseSnowflake
} from "$lib/server/api/http";
import { revertDailyDmClaim, type DmRollbackSnapshot } from "$lib/server/services/daily";

function parsePreviousSnapshot(raw: unknown): DmRollbackSnapshot {
    if (!raw || typeof raw !== "object") {
        throw new ApiError(400, "invalid_payload", "previous snapshot is required.");
    }
    const data = raw as Record<string, unknown>;
    const optStr = (v: unknown): string | null => (typeof v === "string" ? v : null);
    const optInt = (v: unknown): number | null =>
        typeof v === "number" && Number.isSafeInteger(v) ? v : null;
    const reqInt = (v: unknown): number =>
        typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0;

    return {
        last_daily_at: optStr(data.last_daily_at),
        daily_last_claim_date: optStr(data.daily_last_claim_date),
        daily_streak: reqInt(data.daily_streak),
        daily_best_streak: reqInt(data.daily_best_streak),
        daily_egg_id: optInt(data.daily_egg_id),
        daily_egg_was_new: Boolean(data.daily_egg_was_new),
        daily_freeze_week: optStr(data.daily_freeze_week),
        daily_freezes_used: reqInt(data.daily_freezes_used),
        daily_last_dm_date: optStr(data.daily_last_dm_date)
    };
}

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const targetId = parseSnowflake(event.params.id, "user_id");
        const body = await parseJsonBody<{
            egg_id?: unknown;
            mark_dm_attempted?: unknown;
            previous?: unknown;
        }>(event.request);

        const eggId = parsePositiveInt(body.egg_id, "egg_id");
        if (eggId === null) {
            throw new ApiError(400, "invalid_payload", "egg_id must be a positive integer.");
        }
        const reverted = await revertDailyDmClaim(targetId, {
            eggId,
            markDmAttempted: Boolean(body.mark_dm_attempted),
            previous: parsePreviousSnapshot(body.previous)
        });
        return jsonOk({ reverted });
    });
}
