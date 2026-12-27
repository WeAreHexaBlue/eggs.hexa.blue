import { error } from "@sveltejs/kit";

import { ApiError, getClientIp, parseSnowflake } from "$lib/server/api/http";
import { resolveAndCountGuildJoin } from "$lib/server/services/servers";

export async function GET(event) {
    let guildId: bigint;
    try {
        guildId = parseSnowflake(event.params.id, "guild_id");
    } catch (err) {
        if (err instanceof ApiError) {
            error(404, "Server invite not found");
        }
        throw err;
    }

    const invite = await resolveAndCountGuildJoin(guildId, {
        ip: getClientIp(event, "anon"),
        userAgent: event.request.headers.get("user-agent")
    });

    if (!invite) {
        error(404, "Server invite not found");
    }

    return new Response(null, {
        status: 302,
        headers: {
            Location: invite.trim(),
            "Cache-Control": "no-store"
        }
    });
}
