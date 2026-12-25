<script lang="ts">
    import { resolve } from "$app/paths";
    import { SvelteURLSearchParams } from "svelte/reactivity";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import EggCard from "$lib/components/egg-card.svelte";
    import PageHead from "$lib/components/page-head.svelte";
    import { escapeDiscordMarkdown, truncateDiscordMarkdown } from "$lib/page-head";
    import { DEFAULT_EMBED_ACCENT_COLOR, SUPPORTER_EMBED_ACCENT_COLOR } from "$lib/web-app";

    let { data } = $props();

    const serverName = $derived(data.summary.name);

    function pageHref(nextPage: number): string {
        const params = new SvelteURLSearchParams();
        if (data.sort !== "newest") params.set("sort", data.sort);
        if (nextPage > 1) params.set("page", String(nextPage));
        const qs = params.toString();
        return localizedHref(
            qs ? `/servers/${data.server.id}?${qs}` : `/servers/${data.server.id}`
        );
    }

    function sortHref(nextSort: string): string {
        const params = new SvelteURLSearchParams();
        if (nextSort !== "newest") params.set("sort", nextSort);
        const qs = params.toString();
        return localizedHref(
            qs ? `/servers/${data.server.id}?${qs}` : `/servers/${data.server.id}`
        );
    }

    const serverEmbedTitle = $derived(
        `${escapeDiscordMarkdown(serverName)}${data.boost.boost_tier >= 1 ? " 💎" : ""}`
    );
    const serverEmbedAccent = $derived(
        data.boost.boost_tier >= 1 ? SUPPORTER_EMBED_ACCENT_COLOR : DEFAULT_EMBED_ACCENT_COLOR
    );
    const serverEmbedDescription = $derived.by(() => {
        const body = data.server.description
            ? truncateDiscordMarkdown(escapeDiscordMarkdown(data.server.description), 260)
            : m["servers.embed.detail_fallback"]();
        const metaParts: string[] = [];
        if (data.server.public_rank) {
            metaParts.push(`#${data.server.public_rank}`);
        }
        if (data.boost.boost_tier >= 2) {
            metaParts.push(
                `💎 ${m["servers.boost_tier_2"]({ count: String(data.boost.boost_count) })}`
            );
        } else if (data.boost.boost_tier >= 1) {
            metaParts.push(`💎 ${m["servers.boost_supported"]()}`);
        }
        metaParts.push(
            m["servers.embed.detail_stats"]({
                eggs: String(data.server.egg_count),
                collections: String(data.server.collections_count),
                votes: String(data.server.total_vote_score)
            })
        );
        return `${body}\n-# ${metaParts.join(" · ")}`;
    });
</script>

<svelte:head>
    <title>{m["servers.detail.page_title"]({ name: serverName })}</title>
</svelte:head>

<PageHead
    title={m["servers.detail.page_title"]({ name: serverName })}
    embedTitle={serverEmbedTitle}
    description={serverEmbedDescription}
    accentColor={serverEmbedAccent}
    thumbnail={data.summary.iconUrl
        ? { url: data.summary.iconUrl, description: serverName }
        : undefined}
    primaryButton={{
        label: m["servers.join_server"](),
        url: resolve(localizedHref(`/servers/${data.server.id}/join`) as "/")
    }}
    buttons={[
        {
            label: m["servers.embed.view_server"](),
            url: resolve(localizedHref(`/servers/${data.server.id}`) as "/")
        },
        {
            label: m["servers.detail.back_to_servers"](),
            url: resolve(localizedHref("/servers") as "/")
        }
    ]}
/>

<main class="shell">
    <div class="crumbs">
        <a href={resolve(localizedHref("/servers") as "/")} class="back-link">
            ← {m["servers.detail.back_to_servers"]()}
        </a>
    </div>

    <header class="server-head" class:boosted={data.boost.boost_tier >= 1}>
        <div class="identity">
            {#if data.summary.iconUrl}
                <img
                    src={data.summary.iconUrl}
                    width="64"
                    height="64"
                    alt=""
                    class="icon"
                    referrerpolicy="no-referrer"
                />
            {:else}
                <span class="icon-fallback" aria-hidden="true">
                    {serverName.slice(0, 1).toUpperCase()}
                </span>
            {/if}
            <div class="min-w-0">
                <div class="name-row">
                    <h1>{serverName}</h1>
                    <span class="lang-meta">{data.server.lang.toUpperCase()}</span>
                    {#if data.server.public_rank}
                        <span class="rank-pill">#{data.server.public_rank}</span>
                    {/if}
                    {#if data.boost.boost_tier >= 1}
                        <span class="boost-pill">
                            💎 {data.boost.boost_tier >= 2
                                ? m["servers.boost_tier_2"]({
                                      count: String(data.boost.boost_count)
                                  })
                                : m["servers.boost_supported"]()}
                        </span>
                    {/if}
                </div>
                {#if data.server.description}
                    <p class="desc">{data.server.description}</p>
                {/if}
                {#if data.boost.boost_count > 0}
                    <p class="boosters-note">
                        💎 {m["servers.detail.boosted_by"]()}
                        {#each data.boost.public_booster_ids as uid, idx (uid)}
                            {@const prof = data.boosterProfiles[uid]}
                            {#if idx > 0}<span>, </span>{/if}
                            {#if prof?.linkable}
                                <a
                                    href={resolve(localizedHref(`/users/${uid}`) as "/")}
                                    class="text-sky-200 hover:underline"
                                >
                                    {prof.displayName}
                                </a>
                            {:else}
                                <span>{prof?.displayName ?? m["app.common.private_user"]()}</span>
                            {/if}
                        {/each}
                        {#if data.boost.private_booster_count > 0}
                            <span
                                >{data.boost.public_booster_ids.length > 0 ? " + " : ""}{m[
                                    "servers.detail.private_boosters"
                                ]({
                                    count: String(data.boost.private_booster_count)
                                })}</span
                            >
                        {/if}
                    </p>
                {/if}
            </div>
        </div>

        <a
            href={resolve(localizedHref(`/servers/${data.server.id}/join`) as "/")}
            target="_blank"
            rel="noopener noreferrer"
            data-sveltekit-reload
            class="btn-primary"
        >
            {m["servers.join_server"]()} ↗
        </a>
    </header>

    <section class="stats-strip">
        <div class="stat-box">
            <span class="stat-label">{m["servers.stats.eggs"]()}</span>
            <span class="stat-value">{data.server.egg_count}</span>
        </div>
        <div class="stat-box">
            <span class="stat-label">{m["servers.stats.collections"]()}</span>
            <span class="stat-value">{data.server.collections_count}</span>
        </div>
        <div class="stat-box">
            <span class="stat-label">{m["servers.stats.votes"]()}</span>
            <span class="stat-value">{data.server.total_vote_score}</span>
        </div>
        <div class="stat-box">
            <span class="stat-label">{m["servers.stats.wins"]()}</span>
            <span class="stat-value">{data.server.battle_wins_count}</span>
        </div>
    </section>

    {#if data.highlights.length > 0}
        <section class="grid gap-4">
            <h2 class="text-2xl font-extrabold text-white">
                {m["servers.detail.eggboard_highlights"]()}
            </h2>
            <div class="eggs-grid">
                {#each data.highlights as item (item.id)}
                    <EggCard
                        egg={item}
                        creatorProfile={data.eggCreatorProfiles[String(item.id)] ?? null}
                        canVote={Boolean(data.viewerDiscordId)}
                    />
                {/each}
            </div>
        </section>
    {/if}

    <section class="grid gap-4">
        <div class="section-head">
            <h2 class="text-2xl font-extrabold text-white">
                {m["servers.detail.public_eggs"]()} ({data.total})
            </h2>
            <nav class="sort-pills" aria-label={m["servers.detail.sort_label"]()}>
                <a href={resolve(sortHref("newest") as "/")} class:active={data.sort === "newest"}>
                    {m["eggs.filters.sort_newest"]()}
                </a>
                <a
                    href={resolve(sortHref("top_voted") as "/")}
                    class:active={data.sort === "top_voted"}
                >
                    {m["eggs.filters.sort_top_voted"]()}
                </a>
                <a
                    href={resolve(sortHref("most_collected") as "/")}
                    class:active={data.sort === "most_collected"}
                >
                    {m["eggs.filters.sort_most_collected"]()}
                </a>
                <a href={resolve(sortHref("oldest") as "/")} class:active={data.sort === "oldest"}>
                    {m["eggs.filters.sort_oldest"]()}
                </a>
            </nav>
        </div>

        {#if data.eggs.length === 0}
            <div class="empty-box">
                <p>{m["servers.detail.no_public_eggs"]()}</p>
            </div>
        {:else}
            <div class="eggs-grid">
                {#each data.eggs as item (item.id)}
                    <EggCard
                        egg={item}
                        creatorProfile={data.eggCreatorProfiles[String(item.id)] ?? null}
                        canVote={Boolean(data.viewerDiscordId)}
                    />
                {/each}
            </div>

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
    </section>
</main>

<style lang="postcss">
    @reference "../../../base.css";

    .shell {
        @apply mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 pb-16 text-left;
    }

    .crumbs {
        @apply flex justify-start;
    }

    .back-link {
        @apply text-sm font-semibold text-gray-300 hover:text-white hover:underline;
    }

    .server-head {
        @apply flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-mist-800/95 p-6 shadow-xl;

        &.boosted {
            @apply border-sky-400/45;
        }

        h1 {
            @apply text-2xl font-extrabold text-white sm:text-3xl;
        }
    }

    .identity {
        @apply flex min-w-0 items-center gap-4;
    }

    .name-row {
        @apply flex flex-wrap items-center gap-2;
    }

    .icon,
    .icon-fallback {
        @apply size-16 shrink-0 rounded-2xl border-2 border-white/25 object-cover;
    }

    .icon-fallback {
        @apply flex items-center justify-center bg-blurple/40 text-2xl font-extrabold text-white;
    }

    .lang-meta {
        @apply font-mono text-xs font-semibold text-gray-400;
    }

    .rank-pill {
        @apply rounded-full border border-blurple-light/40 bg-blurple/20 px-2.5 py-0.5 text-xs font-bold text-blurple-light;
    }

    .boost-pill {
        @apply rounded-full border border-sky-400/45 bg-sky-400/15 px-2.5 py-0.5 text-xs font-bold text-sky-200;
    }

    .boosters-note {
        @apply mt-1.5 text-xs text-gray-300;
    }

    .desc {
        @apply mt-1 max-w-2xl text-sm text-gray-200;
    }

    .stats-strip {
        @apply grid grid-cols-2 gap-3 sm:grid-cols-4;
    }

    .stat-box {
        @apply flex flex-col items-start gap-1 rounded-2xl border border-white/10 bg-mist-800/90 p-4 shadow-lg;
    }

    .stat-label {
        @apply text-xs font-semibold text-gray-400;
    }

    .stat-value {
        @apply text-2xl font-extrabold text-white;
    }

    .section-head {
        @apply flex flex-wrap items-center justify-between gap-3;
    }

    .sort-pills {
        @apply flex flex-wrap justify-center gap-1.5;

        a {
            @apply rounded-xl bg-mist-800 px-3 py-1.5 text-xs font-bold text-gray-300 transition hover:bg-mist-700 hover:text-white;

            &.active {
                @apply bg-blurple text-white;
            }
        }
    }

    .eggs-grid {
        @apply grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3;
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
        @apply shrink-0 cursor-pointer rounded-xl bg-blurple px-4 py-2.5 text-sm font-bold text-white hover:bg-blurple-dark;
    }

    .btn-muted {
        @apply cursor-pointer rounded-xl bg-mist-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-mist-600 sm:text-sm;
    }
</style>
