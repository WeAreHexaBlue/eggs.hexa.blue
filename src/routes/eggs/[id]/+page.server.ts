import { error } from "@sveltejs/kit";

import { hasGuildManagePermission } from "$lib/server/discord";
import { getUserEggCartonFlags, type EggCartonFlags } from "$lib/server/services/carton";
import {
    ensureEggEmbedPreview,
    getEggRowById,
    hasUserCollectedEgg,
    hydrateEggs,
    redactEggForViewer
} from "$lib/server/services/eggs";
import type { EventLocalizations } from "$lib/server/events";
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

    const { viewerDiscordId, viewerIsGlobalMod, viewerIsSupporter, showExplicit } = await parent();
    const viewerUserId = viewerDiscordId ? BigInt(viewerDiscordId) : null;

    // Authorize BEFORE fetching embed previews to avoid unauthenticated outbound HTTP calls.
    const rawEgg = await getEggRowById(eggId);
    if (!rawEgg) {
        error(404, "Egg not found");
    }

    let canManage = false;
    let isCollector = false;

    if (viewerUserId !== null) {
        const isCreator = rawEgg.creatorId === viewerUserId;
        const [originMod, collected] = await Promise.all([
            rawEgg.originId ? hasGuildManagePermission(viewerUserId, rawEgg.originId) : false,
            hasUserCollectedEgg(viewerUserId, eggId)
        ]);
        canManage = isCreator || originMod || viewerIsGlobalMod;
        isCollector = collected;
    }

    if (
        (rawEgg.pendingScan || rawEgg.secret) &&
        !canManage &&
        !(rawEgg.secret && !rawEgg.pendingScan && isCollector)
    ) {
        error(404, "Egg not found");
    }

    // Do NOT send full EXPLICIT Egg payload in SSR HTML when 18+ mode is off.
    if (rawEgg.rating === "EXPLICIT" && !showExplicit) {
        return {
            egg: {
                id: rawEgg.id,
                text: null,
                attach_path: null,
                media_filename: null,
                media_url: null,
                attach_hash: null,
                attach_link: null,
                media_credit: null,
                embed_preview: null,
                lang: rawEgg.lang,
                rating: rawEgg.rating,
                secret: rawEgg.secret,
                eggboard: rawEgg.eggboard,
                pending_scan: rawEgg.pendingScan,
                tags: [] as string[],
                event: null,
                creator_id: null,
                creator_public: false,
                origin_id: null,
                origin_description: null,
                origin_invite: null,
                collections_count: 0,
                vote_score: 0,
                battle_wins_count: 0,
                battle_losses_count: 0,
                battle_ties_count: 0,
                created_at: rawEgg.createdAt,
                edited_at: rawEgg.editedAt
            },
            blockedByExplicit: true,
            creatorProfile: null as WebUserProfile | null,
            originGuild: null as WebGuildSummary | null,
            canManage: false,
            carton: null as EggCartonFlags | null,
            eventBadge: null as {
                name: string;
                emoji: string;
                accent_color: string;
                localizations: EventLocalizations;
            } | null,
            languages: []
        };
    }

    const enriched = await ensureEggEmbedPreview(rawEgg);
    const [hydratedEgg] = await hydrateEggs([enriched], viewerUserId);

    const [creatorProfiles, originGuilds, languages, carton] = await Promise.all([
        hydratedEgg.creator_id
            ? resolveWebUserProfiles([hydratedEgg.creator_id], {
                  viewerUserId,
                  isGlobalMod: viewerIsGlobalMod
              })
            : Promise.resolve<Record<string, WebUserProfile>>({}),
        hydratedEgg.origin_id
            ? resolveWebGuildSummaries([hydratedEgg.origin_id])
            : Promise.resolve<Record<string, WebGuildSummary>>({}),
        canManage ? listLanguagesSafe() : Promise.resolve([]),
        viewerUserId !== null
            ? getUserEggCartonFlags(viewerUserId, eggId, {
                  isSupporter: viewerIsSupporter,
                  isCreator: rawEgg.creatorId === viewerUserId,
                  isCollector,
                  isGlobalMod: viewerIsGlobalMod,
                  pendingScan: rawEgg.pendingScan
              })
            : Promise.resolve<EggCartonFlags | null>(null)
    ]);

    const eventBadge = hydratedEgg.event
        ? {
              name: hydratedEgg.event.name,
              emoji: hydratedEgg.event.emoji,
              accent_color: hydratedEgg.event.accent_color,
              localizations: hydratedEgg.event.localizations
          }
        : null;

    const creatorProfile = hydratedEgg.creator_id
        ? (creatorProfiles[hydratedEgg.creator_id] ?? null)
        : null;

    return {
        egg: redactEggForViewer(hydratedEgg, { viewerUserId, isGlobalMod: viewerIsGlobalMod }),
        blockedByExplicit: false,
        creatorProfile,
        originGuild: hydratedEgg.origin_id ? (originGuilds[hydratedEgg.origin_id] ?? null) : null,
        canManage,
        carton,
        eventBadge,
        languages
    };
}
