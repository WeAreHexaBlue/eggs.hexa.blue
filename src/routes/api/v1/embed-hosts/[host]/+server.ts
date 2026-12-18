import { requireBot, resolveActor } from "$lib/server/api/auth";
import { ApiError, handleApi, jsonOk } from "$lib/server/api/http";
import { removeEmbedHost } from "$lib/server/services/dev";

export async function DELETE(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        const raw = decodeURIComponent(event.params.host);
        const removed = await removeEmbedHost(raw);
        if (!removed) {
            throw new ApiError(404, "not_found", `${raw} is not an embeddable host.`);
        }

        return jsonOk({ deleted: true, host: removed });
    });
}
