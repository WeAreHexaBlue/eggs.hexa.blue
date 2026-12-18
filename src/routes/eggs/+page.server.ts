import type { Rating } from "$lib/server/db/bot-schema";
import { browseEggs, listEggs, type SerializedEgg } from "$lib/server/services/eggs";
import { listLanguagesSafe, resolveWebUserProfiles } from "$lib/server/web-profiles";
import { buildAllowedRatings, normalizeEggSort } from "$lib/web-app";

const PAGE_SIZE = 24;

export async function load({ url, parent }) {
    const { viewerDiscordId, showExplicit } = await parent();
    const viewerUserId = viewerDiscordId ? BigInt(viewerDiscordId) : null;

    const tabParam = url.searchParams.get("tab") ?? "explore";
    const tab: "explore" | "collected" | "created" =
        tabParam === "collected" || tabParam === "created" ? tabParam : "explore";

    const q = url.searchParams.get("q")?.trim() ?? "";
    const rawRating = url.searchParams.get("rating")?.toUpperCase() ?? "";
    const allowedRatings = buildAllowedRatings(showExplicit);
    const rating: Rating | "" = allowedRatings.includes(rawRating as Rating)
        ? (rawRating as Rating)
        : "";
    const lang = url.searchParams.get("lang")?.trim().toLowerCase() ?? "";
    const eggboardOnly =
        url.searchParams.get("eggboard") === "1" || url.searchParams.get("eggboard") === "true";
    const secretOnly =
        tab !== "explore" &&
        (url.searchParams.get("secret") === "1" || url.searchParams.get("secret") === "true");
    const sort = normalizeEggSort(url.searchParams.get("sort"));

    const pageRaw = Number(url.searchParams.get("page") ?? "1");
    const pageNum = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.trunc(pageRaw) : 1;
    const offset = (pageNum - 1) * PAGE_SIZE;

    const languages = await listLanguagesSafe();

    if ((tab === "collected" || tab === "created") && !viewerUserId) {
        return {
            tab,
            q,
            rating,
            lang,
            eggboardOnly,
            secretOnly: false,
            sort,
            page: 1,
            pageSize: PAGE_SIZE,
            total: 0,
            totalPages: 1,
            jumpEggId: null as number | null,
            eggs: [] as SerializedEgg[],
            creatorProfiles: {},
            languages,
            needsSignIn: true
        };
    }

    let eggs: SerializedEgg[];
    let total: number;
    let jumpEggId: number | null = null;

    if (tab === "explore") {
        const res = await browseEggs({
            query: q,
            isNsfw: showExplicit,
            rating: rating || null,
            lang: lang || null,
            eggboardOnly,
            sort,
            limit: PAGE_SIZE,
            offset,
            viewerUserId
        });
        eggs = res.eggs;
        total = res.total;
        jumpEggId = res.jumpEggId;
    } else {
        const res = await listEggs({
            mode: tab,
            userId: viewerUserId,
            isNsfw: showExplicit,
            query: q || null,
            rating: rating || null,
            secretOnly,
            includeSecret: true,
            lang: lang || null,
            eggboardOnly,
            sort,
            limit: PAGE_SIZE,
            offset,
            viewerUserId
        });
        eggs = res.eggs;
        total = res.total;
        const idMatch = /^#?(\d+)$/.exec(q);
        if (idMatch) {
            const parsedId = Number(idMatch[1]);
            if (Number.isSafeInteger(parsedId) && eggs.some((e) => e.id === parsedId)) {
                jumpEggId = parsedId;
            }
        }
    }

    const creatorProfiles = await resolveWebUserProfiles(
        eggs.map((e) => e.creator_id),
        { viewerUserId }
    );

    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

    return {
        tab,
        q,
        rating,
        lang,
        eggboardOnly,
        secretOnly,
        sort,
        page: pageNum,
        pageSize: PAGE_SIZE,
        total,
        totalPages,
        jumpEggId,
        eggs,
        creatorProfiles,
        languages,
        needsSignIn: false
    };
}
