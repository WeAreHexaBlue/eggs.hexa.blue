import { error } from "@sveltejs/kit";

import { hasGuildManagePermission, isGlobalMod } from "$lib/server/discord";
import { getHydratedEggById, hasUserCollectedEgg } from "$lib/server/services/eggs";
import {
    listLanguagesSafe,
    resolveWebGuildSummaries,
    resolveWebUserProfiles,
    type WebGuildSummary,
    type WebUserProfile
} from "$lib/server/web-profiles";

export async function load({ params, parent }) {
    if (!/^\d{1,9}$/.test(params.id)) {
        error(404, "Egg not found");
    }

    const eggId = Number(params.id);
    if (!Number.isSafeInteger(eggId) || eggId <= 0) {
        error(404, "Egg not found");
    }

    const { viewerDiscordId } = await parent();
    const viewerUserId = viewerDiscordId ? BigInt(viewerDiscordId) : null;

    const egg = await getHydratedEggById(eggId, { viewerUserId });
    if (!egg) {
        error(404, "Egg not found");
    }

    let canManage = false;
    let isCollector = false;

    if (viewerUserId !== null) {
        const isCreator = egg.creator_id === viewerUserId.toString();
        const [originMod, globalMod, collected] = await Promise.all([
            egg.origin_id ? hasGuildManagePermission(viewerUserId, BigInt(egg.origin_id)) : false,
            isGlobalMod(viewerUserId),
            hasUserCollectedEgg(viewerUserId, eggId)
        ]);
        canManage = isCreator || originMod || globalMod;
        isCollector = collected;
    }

    if (
        (egg.pending_scan || egg.secret) &&
        !canManage &&
        !(egg.secret && !egg.pending_scan && isCollector)
    ) {
        error(404, "Egg not found");
    }

    const [creatorProfiles, originGuilds, languages] = await Promise.all([
        egg.creator_id
            ? resolveWebUserProfiles([egg.creator_id], { viewerUserId })
            : Promise.resolve<Record<string, WebUserProfile>>({}),
        egg.origin_id
            ? resolveWebGuildSummaries([egg.origin_id])
            : Promise.resolve<Record<string, WebGuildSummary>>({}),
        canManage ? listLanguagesSafe() : Promise.resolve([])
    ]);

    return {
        egg,
        creatorProfile: egg.creator_id ? (creatorProfiles[egg.creator_id] ?? null) : null,
        originGuild: egg.origin_id ? (originGuilds[egg.origin_id] ?? null) : null,
        canManage,
        languages
    };
}
