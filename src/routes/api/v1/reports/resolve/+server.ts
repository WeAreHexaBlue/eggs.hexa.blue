import { requireAuth, resolveActor, resolveActingUserId } from "$lib/server/api/auth";
import {
    ApiError,
    handleApi,
    jsonOk,
    parseJsonBody,
    parseOptionalSnowflake,
    parsePositiveInt,
    parseRating
} from "$lib/server/api/http";
import { isGlobalMod } from "$lib/server/discord";
import { validateBotLanguageCode } from "$lib/server/language-validation";
import { resolveReports, type ReportAction } from "$lib/server/services/reports";

const VALID_ACTIONS = new Set<ReportAction>(["ignore", "rating", "lang", "delete", "delete_ban"]);

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireAuth(actor);

        const body = await parseJsonBody<Record<string, unknown>>(event.request);
        const actorId = resolveActingUserId(actor, body.actor_id, "actor_id");

        if (!(await isGlobalMod(actorId))) {
            throw new ApiError(403, "forbidden", "Global Egg Moderator permissions required.");
        }

        const action = String(body.action ?? "") as ReportAction;
        if (!VALID_ACTIONS.has(action)) {
            throw new ApiError(400, "invalid_action", "Unknown report resolution action.");
        }

        const reportId = parseOptionalSnowflake(body.report_id, "report_id");
        const eggId =
            body.egg_id !== undefined && body.egg_id !== null
                ? parsePositiveInt(body.egg_id, "egg_id")
                : null;
        const rating = action === "rating" ? parseRating(body.rating) : undefined;
        let lang: string | undefined;
        if (action === "lang") {
            const rawLang = typeof body.lang === "string" ? body.lang.trim() : "";
            if (!rawLang) {
                throw new ApiError(400, "bad_lang", "A valid language code is required.");
            }
            lang = await validateBotLanguageCode(rawLang);
        }

        const result = await resolveReports({ reportId, eggId, action, rating, lang });
        return jsonOk(result);
    });
}
