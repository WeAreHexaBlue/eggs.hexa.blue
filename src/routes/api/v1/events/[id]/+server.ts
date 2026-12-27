import { requireBot, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseJsonBody, parseSnowflake } from "$lib/server/api/http";
import type { EntityLocalizationPatch } from "$lib/server/achievements";
import { deleteEvent, updateEvent } from "$lib/server/services/events";

export async function PATCH(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const id = parseSnowflake(event.params.id, "event_id");
        const body = await parseJsonBody<Record<string, unknown>>(event.request);

        const patch: Parameters<typeof updateEvent>[1] = {};
        if (body.name !== undefined) {
            patch.name = typeof body.name === "string" ? body.name : "";
        }
        if (body.emoji !== undefined) {
            patch.emoji = typeof body.emoji === "string" ? body.emoji : "";
        }
        if (body.tag !== undefined) {
            patch.tag = typeof body.tag === "string" ? body.tag : "";
        }
        if (body.accent_color !== undefined) {
            patch.accent_color =
                body.accent_color === null
                    ? null
                    : typeof body.accent_color === "string"
                      ? body.accent_color
                      : "";
        }
        if (body.description !== undefined) {
            patch.description =
                body.description === null
                    ? null
                    : typeof body.description === "string"
                      ? body.description
                      : "";
        }
        if (body.starts_at !== undefined) {
            patch.starts_at =
                body.starts_at === null
                    ? null
                    : typeof body.starts_at === "string"
                      ? body.starts_at
                      : "";
        }
        if (body.ends_at !== undefined) {
            patch.ends_at =
                body.ends_at === null
                    ? null
                    : typeof body.ends_at === "string"
                      ? body.ends_at
                      : "";
        }
        if (body.window !== undefined) {
            patch.window =
                body.window === null
                    ? null
                    : typeof body.window === "string"
                      ? body.window
                      : "";
        }
        if (body.localizations !== undefined) {
            if (
                !body.localizations ||
                typeof body.localizations !== "object" ||
                Array.isArray(body.localizations)
            ) {
                throw new ApiError(400, "invalid_localization", "localizations must be an object.");
            }
            patch.localizations = body.localizations as EntityLocalizationPatch;
        }

        const updated = await updateEvent(id, patch);
        if (!updated) {
            throw new ApiError(404, "not_found", `Event ${id.toString()} does not exist.`);
        }

        return jsonOk({ event: updated });
    });
}

export async function DELETE(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const id = parseSnowflake(event.params.id, "event_id");
        const deleted = await deleteEvent(id);
        if (!deleted) {
            throw new ApiError(404, "not_found", `Event ${id.toString()} does not exist.`);
        }

        return jsonOk({ deleted: true });
    });
}
