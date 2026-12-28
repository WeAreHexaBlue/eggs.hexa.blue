import { error } from "@sveltejs/kit";

import { MAX_PG_BIGINT } from "$lib/server/api/http";
import { getGuildBoostSummary } from "$lib/server/services/boosts";
import { listEggs, redactEggForViewer } from "$lib/server/services/eggs";
import { getPublicServerShowcase } from "$lib/server/services/servers";
import { resolveWebGuildSummaries, resolveWebUserProfiles } from "$lib/server/web-profiles";
import { normalizeEggSort } from "$lib/web-app";

const PAGE_SIZE = 24;

export async function load({ params, url, parent }) {
    if (!/^\d{1,19}$/.test(params.id)) {
        error(404, "Server not found");
    }

    const guildId = BigInt(params.id);
    if (guildId <= 0n || guildId > MAX_PG_BIGINT) {
        error(404, "Server not found");
    }

    const server = await getPublicServerShowcase(guildId);
    if (!server) {
        error(404, "Server not found");
    }

    const { viewerDiscordId, viewerIsGlobalMod, showExplicit } = await parent();
    const viewerUserId = viewerDiscordId ? BigInt(viewerDiscordId) : null;

    const sort = normalizeEggSort(url.searchParams.get("sort"));
    const pageRaw = Number(url.searchParams.get("page") ?? "1");
    let pageNum =
        Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.min(Math.trunc(pageRaw), 1_000_000) : 1;

    const fetchPage = (targetPage: number) =>
        listEggs({
            mode: "all",
            originId: guildId,
            isNsfw: showExplicit,
            includeSecret: false,
            sort,
            limit: PAGE_SIZE,
            offset: (targetPage - 1) * PAGE_SIZE,
            viewerUserId
        });

    const [guildSummaries, highlightsRes, initialPage, boost] = await Promise.all([
        resolveWebGuildSummaries([guildId]),
        listEggs({
            mode: "all",
            originId: guildId,
            eggboardOnly: true,
            isNsfw: showExplicit,
            includeSecret: false,
            sort: "top_voted",
            limit: 6,
            offset: 0,
            viewerUserId
        }),
        fetchPage(pageNum),
        getGuildBoostSummary(guildId, { viewerUserId, viewerIsGlobalMod })
    ]);

    let eggsPage = initialPage;
    const totalPages = Math.max(1, Math.ceil(eggsPage.total / PAGE_SIZE));
    if (pageNum > totalPages && eggsPage.total > 0) {
        pageNum = totalPages;
        eggsPage = await fetchPage(pageNum);
    }

    const creatorIds = [
        ...highlightsRes.eggs.map((item) => item.creator_id),
        ...eggsPage.eggs.map((item) => item.creator_id),
        ...boost.public_booster_ids
    ];
    const resolvedProfiles = await resolveWebUserProfiles(creatorIds, {
        viewerUserId,
        isGlobalMod: viewerIsGlobalMod
    });

    const eggCreatorProfiles: Record<string, (typeof resolvedProfiles)[string]> = {};
    for (const item of [...highlightsRes.eggs, ...eggsPage.eggs]) {
        if (item.creator_id && resolvedProfiles[item.creator_id]) {
            eggCreatorProfiles[String(item.id)] = resolvedProfiles[item.creator_id];
        }
    }

    const boosterProfiles: Record<string, (typeof resolvedProfiles)[string]> = {};
    for (const uid of boost.public_booster_ids) {
        if (resolvedProfiles[uid]) {
            boosterProfiles[uid] = resolvedProfiles[uid];
        }
    }

    const redact = (item: (typeof eggsPage.eggs)[number]) =>
        redactEggForViewer(item, { viewerUserId, isGlobalMod: viewerIsGlobalMod });

    return {
        server,
        boost,
        summary: guildSummaries[server.id] ?? {
            id: server.id,
            name: `Server #${server.id.slice(-4)}`,
            iconUrl: null
        },
        highlights: highlightsRes.eggs.map(redact),
        eggs: eggsPage.eggs.map(redact),
        eggCreatorProfiles,
        boosterProfiles,
        total: eggsPage.total,
        page: pageNum,
        totalPages,
        sort
    };
}
