import { requireBot, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk, parseSnowflake } from "$lib/server/api/http";
import { deletePresence } from "$lib/server/services/dev";

export async function DELETE(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const id = parseSnowflake(event.params.id, "presence_id");
        const deleted = await deletePresence(id);
        if (!deleted) {
            throw new ApiError(404, "not_found", `Presence ${id.toString()} does not exist.`);
        }

        return jsonOk({ deleted: true });
    });
}
