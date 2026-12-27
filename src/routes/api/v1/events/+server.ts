import { requireBot, resolveActor } from "$lib/server/api/auth";
import { handleApi, jsonOk, parseJsonBody, parseLocalizationPatch } from "$lib/server/api/http";
import { createEvent, getActiveEvents, getCachedEvents } from "$lib/server/services/events";

export async function GET(event) {
    return handleApi(async () => {
        const activeOnly = event.url.searchParams.get("active") === "true";
        const events = activeOnly ? await getActiveEvents() : await getCachedEvents();
        return jsonOk({ events });
    });
}

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const body = await parseJsonBody<Record<string, unknown>>(event.request);
        const localizations = parseLocalizationPatch(body.localizations);

        const created = await createEvent({
            key: typeof body.key === "string" ? body.key : null,
            name: typeof body.name === "string" ? body.name : "",
            emoji: typeof body.emoji === "string" ? body.emoji : "",
            tag: typeof body.tag === "string" ? body.tag : "",
            accent_color: typeof body.accent_color === "string" ? body.accent_color : null,
            description: typeof body.description === "string" ? body.description : null,
            localizations,
            starts_at: typeof body.starts_at === "string" ? body.starts_at : null,
            ends_at: typeof body.ends_at === "string" ? body.ends_at : null,
            window: typeof body.window === "string" ? body.window : null
        });

        return jsonOk({ event: created }, 201);
    });
}
