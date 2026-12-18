import { error } from "@sveltejs/kit";
import { inArray } from "drizzle-orm";

import { db } from "$lib/server/db";
import { egg } from "$lib/server/db/bot-schema";
import { listEggs } from "$lib/server/services/eggs";
import { getUserStats } from "$lib/server/services/users";
import { resolveWebUserProfiles } from "$lib/server/web-profiles";

const PAGE_SIZE = 24;

export async function load({ params, url, parent }) {
    if (!/^\d{1,20}$/.test(params.id)) {
        error(404, "User not found");
    }

    const { viewerDiscordId, showExplicit } = await parent();
    const viewerUserId = viewerDiscordId ? BigInt(viewerDiscordId) : null;
    const targetId = BigInt(params.id);
    const isSelf = viewerDiscordId === params.id;

    const pageRaw = Number(url.searchParams.get("page") ?? "1");
    const pageNum = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.trunc(pageRaw) : 1;
    const offset = (pageNum - 1) * PAGE_SIZE;

    const [statsRes, profiles, createdEggs] = await Promise.all([
        getUserStats(targetId),
        resolveWebUserProfiles([targetId], { viewerUserId }),
        listEggs({
            mode: "created",
            userId: targetId,
            isNsfw: showExplicit,
            includeSecret: false,
            limit: PAGE_SIZE,
            offset,
            viewerUserId
        })
    ]);

    if (!statsRes.exists && createdEggs.total === 0) {
        error(404, "User not found");
    }

    const topIds = [
        statsRes.stats?.top_collected?.id,
        statsRes.stats?.top_voted?.id,
        statsRes.stats?.top_winner?.id
    ].filter((v): v is number => typeof v === "number");

    let secretEggIds: number[] = [];
    if (!isSelf && topIds.length > 0) {
        const rows = await db
            .select({ id: egg.id, secret: egg.secret })
            .from(egg)
            .where(inArray(egg.id, topIds));
        secretEggIds = rows.filter((r) => r.secret).map((r) => r.id);
    }

    const totalPages = Math.max(1, Math.ceil(createdEggs.total / PAGE_SIZE));

    return {
        targetId: params.id,
        isSelf,
        profile: profiles[params.id] ?? null,
        stats: statsRes.stats,
        secretEggIds,
        eggs: createdEggs.eggs,
        total: createdEggs.total,
        page: pageNum,
        totalPages
    };
}
