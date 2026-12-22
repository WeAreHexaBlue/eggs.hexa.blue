<script lang="ts">
    import { onMount } from "svelte";
    import { afterNavigate, goto, invalidate } from "$app/navigation";
    import { resolve } from "$app/paths";
    import { page } from "$app/state";
    import { SvelteURLSearchParams } from "svelte/reactivity";
    import { startAutoRefresh, type AutoRefreshHandle } from "$lib/auto-refresh";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import type { ServerDirectorySort } from "$lib/server/servers";
    import PageHead from "$lib/components/page-head.svelte";

    let { data } = $props();

    let searchQuery = $state("");
    let selectedLang = $state("");
    let selectedSort = $state<ServerDirectorySort>("eggs");

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let inFlightNav = $state(0);
    let lastServerKey = "";

    $effect(() => {
        const key = `${data.q}|${data.lang}|${data.sort}`;
        if (key === lastServerKey) return;
        lastServerKey = key;

        if (inFlightNav === 0) {
            selectedLang = data.lang;
            selectedSort = data.sort;
        }

        if (data.q === searchQuery.trim() || (debounceTimer === null && inFlightNav === 0)) {
            searchQuery = data.q;
        }
    });

    $effect(() => {
        return () => {
            if (debounceTimer) {
                clearTimeout(debounceTimer);
                debounceTimer = null;
            }
        };
    });

    let refresher: AutoRefreshHandle | null = null;

    onMount(() => {
        refresher = startAutoRefresh({
            intervalMs: 30_000,
            minVisibilityGapMs: 15_000,
            shouldPause: () =>
                inFlightNav > 0 || debounceTimer !== null || searchQuery.trim() !== data.q,
            refresh: () => invalidate("app:servers")
        });
        return () => {
            refresher?.stop();
            refresher = null;
        };
    });

    afterNavigate(() => {
        refresher?.reset();
    });

    const hasActiveFilters = $derived(
        Boolean(searchQuery.trim() || selectedLang || selectedSort !== "eggs")
    );

    function buildFilterHref(nextPage = 1): string {
        const params = new SvelteURLSearchParams();
        const qTrimmed = searchQuery.trim();
        if (qTrimmed) params.set("q", qTrimmed);
        if (selectedLang) params.set("lang", selectedLang);
        if (selectedSort !== "eggs") params.set("sort", selectedSort);
        if (nextPage > 1) params.set("page", String(nextPage));
        const qs = params.toString();
        return localizedHref(qs ? `/servers?${qs}` : "/servers");
    }

    function pageHref(nextPage: number): string {
        const params = new SvelteURLSearchParams();
        if (data.q) params.set("q", data.q);
        if (data.lang) params.set("lang", data.lang);
        if (data.sort !== "eggs") params.set("sort", data.sort);
        if (nextPage > 1) params.set("page", String(nextPage));
        const qs = params.toString();
        return localizedHref(qs ? `/servers?${qs}` : "/servers");
    }

    async function applyFilters(opts: { replaceState?: boolean } = {}) {
        if (debounceTimer) {
            clearTimeout(debounceTimer);
            debounceTimer = null;
        }
        const target = resolve(buildFilterHref(1) as "/");
        if (target === `${page.url.pathname}${page.url.search}`) return;

        inFlightNav += 1;
        try {
            await goto(target, {
                keepFocus: true,
                noScroll: true,
                replaceState: opts.replaceState ?? true
            });
        } finally {
            inFlightNav = Math.max(0, inFlightNav - 1);
        }
    }

    function handleSearchInput() {
        if (debounceTimer) {
            clearTimeout(debounceTimer);
            debounceTimer = null;
        }
        if (searchQuery.trim() === "") {
            void applyFilters({ replaceState: true });
            return;
        }
        debounceTimer = setTimeout(() => {
            debounceTimer = null;
            void applyFilters({ replaceState: true });
        }, 150);
    }

    function clearFilters() {
        if (debounceTimer) {
            clearTimeout(debounceTimer);
            debounceTimer = null;
        }
        searchQuery = "";
        selectedLang = "";
        selectedSort = "eggs";
        void goto(resolve(localizedHref("/servers") as "/"), { noScroll: true });
    }

    function guildName(id: string): string {
        return data.guildSummaries[id]?.name ?? `Server #${id.slice(-4)}`;
    }
</script>

<svelte:head>
    <title>{m["servers.page_title"]()}</title>
</svelte:head>

<PageHead title={m["servers.page_title"]()} description={m["servers.subtitle"]()} />

<main class="shell">
    <header class="page-head">
        <h1>🌐 {m["servers.title"]()}</h1>
        <p class="sub">{m["servers.subtitle"]()}</p>
    </header>

    <form
        method="GET"
        action={resolve(localizedHref("/servers") as "/")}
        class="filter-bar"
        onsubmit={(e) => {
            e.preventDefault();
            void applyFilters({ replaceState: true });
        }}
    >
        <input
            type="search"
            name="q"
            bind:value={searchQuery}
            oninput={handleSearchInput}
            placeholder={m["servers.search_placeholder"]()}
            maxlength="80"
            class="field search-field"
        />
        <select
            name="lang"
            bind:value={selectedLang}
            onchange={() => applyFilters({ replaceState: true })}
            class="field"
        >
            <option value="">{m["servers.all_langs"]()}</option>
            {#each data.languages as lang (lang.code)}
                <option value={lang.code}>{lang.name}</option>
            {/each}
        </select>
        <select
            name="sort"
            bind:value={selectedSort}
            onchange={() => applyFilters({ replaceState: true })}
            class="field"
        >
            <option value="eggs">{m["servers.sort.eggs"]()}</option>
            <option value="collections">{m["servers.sort.collections"]()}</option>
            <option value="votes">{m["servers.sort.votes"]()}</option>
            <option value="newest">{m["servers.sort.newest"]()}</option>
        </select>
        <button type="submit" class="btn-primary">{m["servers.apply"]()}</button>
        {#if hasActiveFilters}
            <button type="button" class="btn-muted" onclick={clearFilters}>
                {m["eggs.search.clear"]()}
            </button>
        {/if}
    </form>

    {#if data.servers.length === 0}
        <div class="empty-box">
            <p>{m["servers.empty"]()}</p>
        </div>
    {:else}
        <section class="servers-grid" class:loading={inFlightNav > 0}>
            {#each data.servers as server (server.id)}
                {@const summary = data.guildSummaries[server.id]}
                <article class="server-card">
                    <header class="card-head">
                        <a
                            href={resolve(localizedHref(`/servers/${server.id}`) as "/")}
                            class="identity"
                        >
                            {#if summary?.iconUrl}
                                <img
                                    src={summary.iconUrl}
                                    alt=""
                                    class="icon"
                                    referrerpolicy="no-referrer"
                                />
                            {:else}
                                <span class="icon-fallback" aria-hidden="true">
                                    {guildName(server.id).slice(0, 1).toUpperCase()}
                                </span>
                            {/if}
                            <span class="name">{guildName(server.id)}</span>
                        </a>
                        <span class="lang-pill">{server.lang.toUpperCase()}</span>
                    </header>

                    {#if (server.boost_count ?? 0) > 0}
                        <span class="boost-pill">
                            💎 {(server.boost_count ?? 0) >= 2
                                ? m["servers.boost_tier_2"]({ count: String(server.boost_count) })
                                : m["servers.boost_supported"]()}
                        </span>
                    {/if}

                    {#if server.description}
                        <p class="desc">{server.description}</p>
                    {:else}
                        <p class="desc muted">{m["servers.no_description"]()}</p>
                    {/if}

                    <div class="chips">
                        <span class="chip" title={m["servers.stats.eggs"]()}>
                            🥚 {server.egg_count}
                        </span>
                        <span class="chip" title={m["servers.stats.collections"]()}>
                            🧺 {server.collections_count}
                        </span>
                        <span class="chip" title={m["servers.stats.votes"]()}>
                            ▲ {server.total_vote_score}
                        </span>
                        {#if server.eggboard_count > 0}
                            <span class="chip" title={m["servers.stats.eggboard"]()}>
                                🍳 {server.eggboard_count}
                            </span>
                        {/if}
                    </div>

                    <footer class="card-foot">
                        <a
                            href={resolve(localizedHref(`/servers/${server.id}`) as "/")}
                            class="btn-muted"
                        >
                            {m["servers.view_server"]()}
                        </a>
                        <a
                            href={resolve(localizedHref(`/servers/${server.id}/join`) as "/")}
                            target="_blank"
                            rel="noopener noreferrer"
                            data-sveltekit-reload
                            class="btn-primary"
                        >
                            {m["servers.join_server"]()} ↗
                        </a>
                    </footer>
                </article>
            {/each}
        </section>

        {#if data.totalPages > 1}
            <nav class="pagination" aria-label="Pagination">
                {#if data.page > 1}
                    <a href={resolve(pageHref(data.page - 1) as "/")} class="btn-muted">
                        ← {m["app.common.previous"]()}
                    </a>
                {/if}
                <span class="page-info">
                    {m["app.common.page_of"]({
                        page: String(data.page),
                        total: String(data.totalPages)
                    })}
                </span>
                {#if data.page < data.totalPages}
                    <a href={resolve(pageHref(data.page + 1) as "/")} class="btn-muted">
                        {m["app.common.next"]()} →
                    </a>
                {/if}
            </nav>
        {/if}
    {/if}
</main>

<style lang="postcss">
    @reference "../../base.css";

    .shell {
        @apply mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 pb-16 text-center sm:text-left;
    }

    .page-head h1 {
        @apply text-3xl font-extrabold text-white sm:text-4xl;
    }

    .sub {
        @apply mt-1 text-sm text-gray-300 sm:text-base;
    }

    .filter-bar {
        @apply flex flex-col gap-2 rounded-2xl border border-white/10 bg-mist-800/90 p-3 shadow-lg sm:flex-row sm:flex-wrap sm:items-center;
    }

    .field {
        @apply rounded-xl border border-white/10 bg-mist-950 px-3 py-2 text-sm text-white focus:border-blurple focus:ring-1 focus:ring-blurple focus:outline-none;
    }

    .search-field {
        @apply min-w-0 flex-1;
    }

    .servers-grid {
        @apply grid grid-cols-1 gap-4 transition-opacity duration-150 md:grid-cols-2 xl:grid-cols-3;

        &.loading {
            @apply opacity-65;
        }
    }

    .server-card {
        @apply flex flex-col gap-3 rounded-2xl border border-white/10 bg-mist-800/95 p-5 shadow-lg transition hover:border-blurple-light/45;
    }

    .card-head {
        @apply flex items-start justify-between gap-2;
    }

    .identity {
        @apply flex min-w-0 items-center gap-3 text-left hover:underline;
    }

    .icon,
    .icon-fallback {
        @apply size-11 shrink-0 rounded-xl border border-white/15 object-cover;
    }

    .icon-fallback {
        @apply flex items-center justify-center bg-blurple/40 text-lg font-extrabold text-white;
    }

    .name {
        @apply truncate text-base font-extrabold text-white;
    }

    .lang-pill {
        @apply shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-bold text-gray-200;
    }

    .boost-pill {
        @apply w-fit rounded-full border border-sky-400/45 bg-sky-400/15 px-2.5 py-0.5 text-[11px] font-bold text-sky-200;
    }

    .desc {
        @apply line-clamp-3 flex-1 text-left text-sm text-gray-200;

        &.muted {
            @apply text-gray-400 italic;
        }
    }

    .chips {
        @apply flex flex-wrap gap-2;
    }

    .chip {
        @apply rounded-lg bg-black/30 px-2 py-1 text-xs font-semibold text-gray-200;
    }

    .card-foot {
        @apply mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3;
    }

    .empty-box {
        @apply rounded-2xl border border-white/10 bg-mist-800/70 p-10 text-center text-gray-300;
    }

    .pagination {
        @apply flex items-center justify-center gap-4 pt-2;
    }

    .page-info {
        @apply text-sm font-semibold text-gray-300;
    }

    .btn-primary {
        @apply cursor-pointer rounded-xl bg-blurple px-3.5 py-2 text-xs font-bold text-white hover:bg-blurple-dark sm:text-sm;
    }

    .btn-muted {
        @apply cursor-pointer rounded-xl bg-mist-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-mist-600 sm:text-sm;
    }
</style>
