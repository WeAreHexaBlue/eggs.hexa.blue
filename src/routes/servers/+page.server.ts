import { error } from "@sveltejs/kit";

import { getClientIp } from "$lib/server/api/http";
import { matchesServerQuery, normalizeServerSort } from "$lib/server/servers";
import { listPublicServers } from "$lib/server/services/servers";
import { listLanguagesSafe, resolveWebGuildSummaries } from "$lib/server/web-profiles";
import { createWindowRateLimiter } from "$lib/server/web-ratelimit";

const PAGE_SIZE = 18;
const serversSearchLimiter = createWindowRateLimiter(20, 30_000);

export async function load(event) {
    const { url, depends } = event;
    depends("app:servers");
    const q = (url.searchParams.get("q") ?? "").trim().slice(0, 80);
    const lang = (url.searchParams.get("lang") ?? "").trim() || null;
    const sort = normalizeServerSort(url.searchParams.get("sort"));
    const pageRaw = Number(url.searchParams.get("page") ?? "1");
    let pageNum =
        Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.min(Math.trunc(pageRaw), 1_000_000) : 1;

    const languagesPromise = listLanguagesSafe();

    if (!q) {
        const initial = await listPublicServers({
            lang,
            sort,
            limit: PAGE_SIZE,
            offset: (pageNum - 1) * PAGE_SIZE
        });
        let result = initial;
        const totalPages = Math.max(1, Math.ceil(result.total / PAGE_SIZE));
        if (pageNum > totalPages && result.total > 0) {
            pageNum = totalPages;
            result = await listPublicServers({
                lang,
                sort,
                limit: PAGE_SIZE,
                offset: (pageNum - 1) * PAGE_SIZE
            });
        }

        const [guildSummaries, languages] = await Promise.all([
            resolveWebGuildSummaries(result.servers.map((s) => s.id)),
            languagesPromise
        ]);

        return {
            servers: result.servers,
            guildSummaries,
            languages,
            total: result.total,
            page: pageNum,
            totalPages,
            q,
            lang: lang ?? "",
            sort
        };
    }

    const rateKey = event.locals.user?.id ?? getClientIp(event);
    const rl = serversSearchLimiter.checkAndConsume(rateKey);
    if (!rl.allowed) {
        error(429, "Please wait a moment before searching servers again.");
    }

    const all = await listPublicServers({ lang, sort, limit: 500, offset: 0 });
    const [allSummaries, languages] = await Promise.all([
        resolveWebGuildSummaries(all.servers.map((s) => s.id)),
        languagesPromise
    ]);

    const filtered = all.servers.filter((server) =>
        matchesServerQuery(q, {
            id: server.id,
            name: allSummaries[server.id]?.name ?? `Server #${server.id.slice(-4)}`,
            description: server.description
        })
    );
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (pageNum > totalPages && total > 0) {
        pageNum = totalPages;
    }
    const pageServers = filtered.slice((pageNum - 1) * PAGE_SIZE, pageNum * PAGE_SIZE);
    const guildSummaries = Object.fromEntries(
        pageServers.filter((s) => allSummaries[s.id]).map((s) => [s.id, allSummaries[s.id]])
    );

    return {
        servers: pageServers,
        guildSummaries,
        languages,
        total,
        page: pageNum,
        totalPages,
        q,
        lang: lang ?? "",
        sort
    };
}
