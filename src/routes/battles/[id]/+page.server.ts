import { error } from "@sveltejs/kit";

import { getBattleById } from "$lib/server/services/battles";
import {
    resolveWebGuildSummaries,
    resolveWebUserProfiles,
    type WebGuildSummary
} from "$lib/server/web-profiles";

export async function load({ params, parent }) {
    if (!/^\d{1,19}$/.test(params.id)) {
        error(404, "Battle not found");
    }

    const { viewerDiscordId } = await parent();
    const viewerUserId = viewerDiscordId ? BigInt(viewerDiscordId) : null;

    const battle = await getBattleById(BigInt(params.id), viewerUserId);
    if (!battle) {
        error(404, "Battle not found");
    }

    const [profiles, guilds] = await Promise.all([
        resolveWebUserProfiles(
            [
                battle.user_a_id,
                battle.user_b_id,
                battle.winner_user_id,
                battle.egg_a?.creator_id ?? null,
                battle.egg_b?.creator_id ?? null
            ],
            { viewerUserId }
        ),
        battle.guild_id
            ? resolveWebGuildSummaries([battle.guild_id])
            : Promise.resolve<Record<string, WebGuildSummary>>({})
    ]);

    return {
        battle,
        profiles,
        originGuild: battle.guild_id ? (guilds[battle.guild_id] ?? null) : null
    };
}
