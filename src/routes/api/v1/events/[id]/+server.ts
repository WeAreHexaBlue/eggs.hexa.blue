import { requireBot, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseSnowflake } from "$lib/server/api/http";
import { deleteEvent } from "$lib/server/services/events";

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
