import type { Rating } from "$lib/server/db/bot-schema";
import { getDailyStatusForUser } from "$lib/server/services/daily";
import {
    browseEggs,
    listEggs,
    redactEggForViewer,
    type SerializedEgg
} from "$lib/server/services/eggs";
import { getActiveEvents } from "$lib/server/services/events";
import { formatTagQuery, hasTagQueryTerms, parseTagQuery } from "$lib/server/tags";
import {
    listLanguagesSafe,
    resolveWebUserProfiles,
    type WebUserProfile
} from "$lib/server/web-profiles";
import {
    buildAllowedRatings,
    DAILY_COLLAPSED_COOKIE_NAME,
    normalizeEggSort,
    resolveDailyCollapsed
} from "$lib/web-app";

const PAGE_SIZE = 24;

export async function load({ url, parent, depends, cookies }) {
    depends("app:eggs");
    const { viewerDiscordId, viewerIsGlobalMod, viewerIsSupporter, showExplicit } = await parent();
    const viewerUserId = viewerDiscordId ? BigInt(viewerDiscordId) : null;
    const dailyCollapsed = resolveDailyCollapsed(cookies.get(DAILY_COLLAPSED_COOKIE_NAME));

    const tabParam = url.searchParams.get("tab") ?? "explore";
    const tab: "explore" | "collected" | "created" | "favorites" =
        tabParam === "collected" || tabParam === "created" || tabParam === "favorites"
            ? tabParam
            : "explore";

    const q = url.searchParams.get("q")?.trim() ?? "";
    const rawRating = url.searchParams.get("rating")?.toUpperCase() ?? "";
    const allowedRatings = buildAllowedRatings(showExplicit);
    const rating: Rating | "" = allowedRatings.includes(rawRating as Rating)
        ? (rawRating as Rating)
        : "";
    const lang = url.searchParams.get("lang")?.trim().toLowerCase() ?? "";
    const rawTag = (url.searchParams.get("tag") ?? "").trim().slice(0, 120);
    const tagQuery = parseTagQuery(rawTag);
    const tag = hasTagQueryTerms(tagQuery) ? formatTagQuery(tagQuery) : rawTag;
    const eggboardOnly =
        url.searchParams.get("eggboard") === "1" || url.searchParams.get("eggboard") === "true";
    const secretOnly =
        tab !== "explore" &&
        (url.searchParams.get("secret") === "1" || url.searchParams.get("secret") === "true");
    const sort = normalizeEggSort(url.searchParams.get("sort"));

    const pageRaw = Number(url.searchParams.get("page") ?? "1");
    let pageNum =
        Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.min(Math.trunc(pageRaw), 1_000_000) : 1;

    const [languages, daily, activeEvents] = await Promise.all([
        listLanguagesSafe(),
        viewerUserId
            ? getDailyStatusForUser(viewerUserId, {
                  isSupporter: viewerIsSupporter,
                  showExplicit,
                  viewerIsGlobalMod
              })
            : Promise.resolve(null),
        getActiveEvents()
    ]);

    if ((tab === "collected" || tab === "created" || tab === "favorites") && !viewerUserId) {
        return {
            tab,
            q,
            rating,
            lang,
            tag,
            tagQuery,
            eggboardOnly,
            secretOnly: false,
            sort,
            page: 1,
            pageSize: PAGE_SIZE,
            total: 0,
            totalPages: 1,
            jumpEggId: null as number | null,
            eggs: [] as SerializedEgg[],
            creatorProfiles: {} as Record<string, WebUserProfile>,
            languages,
            daily: null,
            dailyCollapsed,
            activeEvents,
            needsSignIn: true
        };
    }

    const fetchPage = async (targetPage: number) => {
        const offset = (targetPage - 1) * PAGE_SIZE;
        if (tab === "explore") {
            return browseEggs({
                query: q,
                isNsfw: showExplicit,
                rating: rating || null,
                lang: lang || null,
                tag: tag || null,
                eggboardOnly,
                sort,
                limit: PAGE_SIZE,
                offset,
                viewerUserId
            });
        }
        const res = await listEggs({
            mode: tab,
            userId: viewerUserId,
            isNsfw: showExplicit,
            query: q || null,
            rating: rating || null,
            secretOnly,
            includeSecret: true,
            lang: lang || null,
            tag: tag || null,
            eggboardOnly,
            sort,
            limit: PAGE_SIZE,
            offset,
            viewerUserId,
            isGlobalMod: viewerIsGlobalMod
        });
        const idMatch = /^#?(\d+)$/.exec(q);
        let jump: number | null = null;
        if (idMatch) {
            const parsedId = Number(idMatch[1]);
            if (Number.isSafeInteger(parsedId) && res.eggs.some((e) => e.id === parsedId)) {
                jump = parsedId;
            }
        }
        return { ...res, jumpEggId: jump };
    };

    let pageRes = await fetchPage(pageNum);
    const totalPages = Math.max(1, Math.ceil(pageRes.total / PAGE_SIZE));
    if (pageNum > totalPages && pageRes.total > 0) {
        pageNum = totalPages;
        pageRes = await fetchPage(pageNum);
    }

    const resolvedProfiles = await resolveWebUserProfiles(
        pageRes.eggs.map((e) => e.creator_id),
        { viewerUserId, isGlobalMod: viewerIsGlobalMod }
    );

    // Key by Egg ID (never private user ID) and redact creator_id on private Eggs.
    const creatorProfiles: Record<string, WebUserProfile> = {};
    const eggs = pageRes.eggs.map((item) => {
        if (item.creator_id && resolvedProfiles[item.creator_id]) {
            creatorProfiles[String(item.id)] = resolvedProfiles[item.creator_id];
        }
        return redactEggForViewer(item, { viewerUserId, isGlobalMod: viewerIsGlobalMod });
    });

    return {
        tab,
        q,
        rating,
        lang,
        tag,
        tagQuery,
        eggboardOnly,
        secretOnly,
        sort,
        page: pageNum,
        pageSize: PAGE_SIZE,
        total: pageRes.total,
        totalPages,
        jumpEggId: pageRes.jumpEggId,
        eggs,
        creatorProfiles,
        languages,
        daily,
        dailyCollapsed,
        activeEvents,
        needsSignIn: false
    };
}
