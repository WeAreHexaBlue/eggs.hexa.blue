import { requireBot, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseJsonBody } from "$lib/server/api/http";
import type { AchievementLocalizationPatch } from "$lib/server/achievements";
import { createAchievement, listAchievements } from "$lib/server/services/dev";

export async function GET(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const achievements = await listAchievements();
        return jsonOk({ achievements });
    });
}

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const body = await parseJsonBody<Record<string, unknown>>(event.request);
        const rawThreshold =
            typeof body.threshold === "number"
                ? body.threshold
                : typeof body.threshold === "string" && /^-?\d+$/.test(body.threshold.trim())
                  ? Number(body.threshold.trim())
                  : Number.NaN;
        const rawSortOrder =
            typeof body.sort_order === "number"
                ? body.sort_order
                : typeof body.sort_order === "string" && /^-?\d+$/.test(body.sort_order.trim())
                  ? Number(body.sort_order.trim())
                  : null;

        let localizations: AchievementLocalizationPatch | undefined;
        if (body.localizations !== undefined) {
            if (
                !body.localizations ||
                typeof body.localizations !== "object" ||
                Array.isArray(body.localizations)
            ) {
                throw new ApiError(400, "invalid_localization", "localizations must be an object.");
            }
            localizations = body.localizations as AchievementLocalizationPatch;
        }

        const achievement = await createAchievement({
            key: typeof body.key === "string" ? body.key : null,
            name: typeof body.name === "string" ? body.name : "",
            emoji: typeof body.emoji === "string" ? body.emoji : "",
            description: typeof body.description === "string" ? body.description : null,
            localizations,
            metric: typeof body.metric === "string" ? body.metric : "",
            threshold: rawThreshold,
            sort_order: rawSortOrder
        });

        return jsonOk({ achievement }, 201);
    });
}
