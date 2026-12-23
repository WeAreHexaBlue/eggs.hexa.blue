import { requireBot, resolveActor } from "$lib/server/api/auth";
import { handleApi, jsonOk } from "$lib/server/api/http";
import { resumePendingScans } from "$lib/server/scan";

export async function POST(event) {
    return handleApi(async () => {
        const actor = await resolveActor(event);
        requireBot(actor);

        if (event.url.searchParams.get("wait") === "true") {
            const res = await resumePendingScans();
            return jsonOk({ ok: true, ...res });
        }

        void resumePendingScans().catch((err) => {
            console.error("[scans] resumePendingScans failed:", err);
        });
        return jsonOk({ ok: true, started: true }, 202);
    });
}
