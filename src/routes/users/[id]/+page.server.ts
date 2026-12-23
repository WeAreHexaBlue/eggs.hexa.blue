import { error } from "@sveltejs/kit";

import { MAX_PG_BIGINT } from "$lib/server/api/http";
import { listUserShowcaseEggs } from "$lib/server/services/carton";
import { listEggs, redactEggForViewer } from "$lib/server/services/eggs";
import { getUserStats } from "$lib/server/services/users";
import { isUserSupporter } from "$lib/server/supporter";
import { resolveWebUserProfiles } from "$lib/server/web-profiles";

const PAGE_SIZE = 24;

export async function load({ params, url, parent }) {
    if (!/^[1-9]\d{0,18}$/.test(params.id)) {
        error(404, "User not found");
    }

    const targetId = BigInt(params.id);
    if (targetId <= 0n || targetId > MAX_PG_BIGINT) {
        error(404, "User not found");
    }

    const { viewerDiscordId, viewerIsGlobalMod, showExplicit } = await parent();
    const viewerUserId = viewerDiscordId ? BigInt(viewerDiscordId) : null;
    const isSelf = viewerDiscordId === params.id;
    const canViewPrivate = isSelf || viewerIsGlobalMod;

    const statsRes = await getUserStats(targetId, { includeSecretHighlights: canViewPrivate });
    if (!statsRes.exists || !statsRes.user) {
        error(404, "User not found");
    }

    if (!statsRes.user.public && !canViewPrivate) {
        error(404, "User not found");
    }

    const pageRaw = Number(url.searchParams.get("page") ?? "1");
    let pageNum =
        Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.min(Math.trunc(pageRaw), 1_000_000) : 1;

    const fetchCreated = (targetPage: number) =>
        listEggs({
            mode: "created",
            userId: targetId,
            isNsfw: showExplicit,
            includeSecret: canViewPrivate,
            limit: PAGE_SIZE,
            offset: (targetPage - 1) * PAGE_SIZE,
            viewerUserId
        });

    const ownerIsSupporter = await isUserSupporter(targetId);

    const [profiles, initialCreatedEggs, showcase] = await Promise.all([
        resolveWebUserProfiles([targetId], {
            viewerUserId,
            isGlobalMod: viewerIsGlobalMod
        }),
        fetchCreated(pageNum),
        listUserShowcaseEggs(targetId, {
            ownerIsSupporter,
            viewerUserId,
            viewerIsGlobalMod,
            showExplicit
        })
    ]);
    let createdEggs = initialCreatedEggs;

    const totalPages = Math.max(1, Math.ceil(createdEggs.total / PAGE_SIZE));
    if (pageNum > totalPages && createdEggs.total > 0) {
        pageNum = totalPages;
        createdEggs = await fetchCreated(pageNum);
    }

    return {
        targetId: params.id,
        isSelf: canViewPrivate,
        profile: profiles[params.id] ?? null,
        stats: statsRes.stats,
        showcase,
        secretEggIds: statsRes.secretHighlightIds,
        eggs: createdEggs.eggs.map((item) =>
            redactEggForViewer(item, { viewerUserId, isGlobalMod: viewerIsGlobalMod })
        ),
        total: createdEggs.total,
        page: pageNum,
        totalPages
    };
}
