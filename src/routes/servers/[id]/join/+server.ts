import { error } from "@sveltejs/kit";

import { MAX_PG_BIGINT } from "$lib/server/api/http";
import { resolveAndCountGuildJoin } from "$lib/server/services/servers";

export async function GET(event) {
    const rawId = event.params.id;
    if (!/^\d{1,19}$/.test(rawId)) {
        error(404, "Server invite not found");
    }

    const guildId = BigInt(rawId);
    if (guildId <= 0n || guildId > MAX_PG_BIGINT) {
        error(404, "Server invite not found");
    }

    let ip: string;
    try {
        ip = event.getClientAddress();
    } catch {
        ip = "anon";
    }

    const invite = await resolveAndCountGuildJoin(guildId, {
        ip,
        userAgent: event.request.headers.get("user-agent")
    });

    if (!invite) {
        error(404, "Server invite not found");
    }

    return new Response(null, {
        status: 302,
        headers: {
            Location: invite,
            "Cache-Control": "no-store"
        }
    });
}
