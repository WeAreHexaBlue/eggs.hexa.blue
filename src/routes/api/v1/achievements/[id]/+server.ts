import { requireBot, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseJsonBody, parseSnowflake } from "$lib/server/api/http";
import type { AchievementLocalizationPatch } from "$lib/server/achievements";
import { deleteAchievement, updateAchievement } from "$lib/server/services/dev";

export async function PATCH(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const id = parseSnowflake(event.params.id, "achievement_id");
        const body = await parseJsonBody<Record<string, unknown>>(event.request);

        const patch: Parameters<typeof updateAchievement>[1] = {};
        if (body.name !== undefined) {
            patch.name = typeof body.name === "string" ? body.name : "";
        }
        if (body.emoji !== undefined) {
            patch.emoji = typeof body.emoji === "string" ? body.emoji : "";
        }
        if (body.description !== undefined) {
            patch.description =
                body.description === null
                    ? null
                    : typeof body.description === "string"
                      ? body.description
                      : "";
        }
        if (body.metric !== undefined) {
            patch.metric = typeof body.metric === "string" ? body.metric : "";
        }
        if (body.threshold !== undefined) {
            patch.threshold =
                typeof body.threshold === "number"
                    ? body.threshold
                    : typeof body.threshold === "string" && /^-?\d+$/.test(body.threshold.trim())
                      ? Number(body.threshold.trim())
                      : Number.NaN;
        }
        if (body.sort_order !== undefined) {
            patch.sort_order =
                typeof body.sort_order === "number"
                    ? body.sort_order
                    : typeof body.sort_order === "string" && /^-?\d+$/.test(body.sort_order.trim())
                      ? Number(body.sort_order.trim())
                      : Number.NaN;
        }
        if (body.localizations !== undefined) {
            if (
                !body.localizations ||
                typeof body.localizations !== "object" ||
                Array.isArray(body.localizations)
            ) {
                throw new ApiError(400, "invalid_localization", "localizations must be an object.");
            }
            patch.localizations = body.localizations as AchievementLocalizationPatch;
        }

        const achievement = await updateAchievement(id, patch);
        if (!achievement) {
            throw new ApiError(404, "not_found", `Achievement ${id.toString()} does not exist.`);
        }

        return jsonOk({ achievement });
    });
}

export async function DELETE(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const id = parseSnowflake(event.params.id, "achievement_id");
        const deleted = await deleteAchievement(id);
        if (!deleted) {
            throw new ApiError(404, "not_found", `Achievement ${id.toString()} does not exist.`);
        }

        return jsonOk({ deleted: true });
    });
}
