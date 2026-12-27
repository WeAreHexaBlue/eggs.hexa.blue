<script lang="ts">
    import { resolve } from "$app/paths";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import type { LeaderboardCategory } from "$lib/server/services/leaderboards";
    import EggMarkdown from "$lib/components/egg-markdown.svelte";
    import PageHead from "$lib/components/page-head.svelte";
    import SupporterBadge from "$lib/components/supporter-badge.svelte";
    import TabBar from "$lib/components/tab-bar.svelte";
    import banner from "$lib/assets/banner.png";
    import { escapeDiscordMarkdown } from "$lib/page-head";
    import { DISCORD_DISCOVERY_URL } from "$lib/web-app";

    let { data } = $props();

    const CATEGORIES: LeaderboardCategory[] = [
        "collections",
        "creations",
        "votes",
        "battles",
        "battlers",
        "server_creations",
        "server_collections",
        "servers"
    ];

    function categoryLabel(cat: LeaderboardCategory): string {
        if (cat === "creations") return m["leaderboards.categories.creations"]();
        if (cat === "votes") return m["leaderboards.categories.votes"]();
        if (cat === "battles") return m["leaderboards.categories.battles"]();
        if (cat === "battlers") return m["leaderboards.categories.battlers"]();
        if (cat === "server_creations") return m["leaderboards.categories.server_creations"]();
        if (cat === "server_collections") return m["leaderboards.categories.server_collections"]();
        if (cat === "servers") return m["leaderboards.categories.servers"]();
        return m["leaderboards.categories.collections"]();
    }

    function catHref(cat: LeaderboardCategory): string {
        return localizedHref(
            cat === "collections" ? "/leaderboards" : `/leaderboards?category=${cat}`
        );
    }

    function medal(rank: number): string {
        if (rank === 1) return "🥇";
        if (rank === 2) return "🥈";
        if (rank === 3) return "🥉";
        return `#${rank}`;
    }

    const entries = $derived(data.leaderboard.entries);
    const podium = $derived(entries.slice(0, 3));
    const restEntries = $derived(entries.slice(3));
    const tabItems = $derived(
        CATEGORIES.map((cat) => ({
            key: cat,
            label: categoryLabel(cat),
            href: catHref(cat)
        }))
    );

    function entryHref(
        entry: (typeof entries)[number],
        profile: (typeof data.profiles)[string] | null,
        preview: (typeof data.eggPreviews)[string] | null
    ): string | null {
        if (data.isServerCategory) return localizedHref(`/servers/${entry.id}`);
        if (data.isEggCategory) {
            return preview?.linkable ? localizedHref(`/eggs/${entry.id}`) : null;
        }
        return profile?.linkable && entry.id ? localizedHref(`/users/${entry.id}`) : null;
    }

    function autoWrapPodium(node: HTMLElement, key: string) {
        let currentKey = key;
        let lastWidth = -1;
        let destroyed = false;

        function measure(force = false) {
            if (destroyed || typeof window === "undefined") return;
            if (window.innerWidth >= 640) {
                node.removeAttribute("data-wrapped");
                node.removeAttribute("data-measuring");
                lastWidth = -1;
                return;
            }

            const width = node.clientWidth;
            if (!force && width === lastWidth) return;
            lastWidth = width;

            node.removeAttribute("data-wrapped");
            node.setAttribute("data-measuring", "true");
            const overflows = node.scrollWidth > node.clientWidth + 1;
            node.removeAttribute("data-measuring");
            if (overflows) {
                node.setAttribute("data-wrapped", "true");
            }
        }

        measure(true);

        const ro =
            typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => measure()) : null;
        ro?.observe(node);

        const onResize = () => measure(true);
        window.addEventListener("resize", onResize);

        void document.fonts?.ready.then(() => {
            if (!destroyed) measure(true);
        });

        return {
            update(nextKey: string) {
                if (nextKey === currentKey) return;
                currentKey = nextKey;
                lastWidth = -1;
                measure(true);
            },
            destroy() {
                destroyed = true;
                ro?.disconnect();
                window.removeEventListener("resize", onResize);
            }
        };
    }

    function podiumEntryLabel(entry: (typeof entries)[number], idx: number): string {
        if (data.isServerCategory) {
            return escapeDiscordMarkdown(
                data.guildSummaries[entry.id]?.name ?? `Server #${entry.id.slice(-4)}`
            );
        }
        if (data.isEggCategory) {
            const preview = data.eggPreviews[entry.id];
            return preview?.secret
                ? `${m["leaderboards.secret_egg"]()} #${entry.id}`
                : `Egg #${entry.id}`;
        }
        const profile = data.profiles[`row:${idx}`];
        return escapeDiscordMarkdown(profile?.displayName ?? m["app.common.private_user"]());
    }

    const lbPageTitle = $derived(
        data.category === "collections"
            ? `${m["leaderboards.title"]()} - Server Eggs`
            : m["leaderboards.embed.category_title"]({ category: categoryLabel(data.category) })
    );
    const lbEmbedTitle = $derived(`${m["leaderboards.title"]()} · ${categoryLabel(data.category)}`);
    const lbEmbedDescription = $derived(
        podium.length > 0
            ? `${m["leaderboards.embed.description"]()}\n-# ${podium
                  .map(
                      (entry, idx) =>
                          `${medal(entry.rank)} ${podiumEntryLabel(entry, idx)} (${entry.count})`
                  )
                  .join(" · ")}`
            : m["leaderboards.embed.description"]()
    );
</script>

<svelte:head>
    <title>{lbPageTitle}</title>
</svelte:head>

<PageHead
    title={lbPageTitle}
    embedTitle={lbEmbedTitle}
    description={lbEmbedDescription}
    images={[banner]}
    primaryButton={{
        label: m["leaderboards.embed.view_leaderboards"](),
        url: resolve(catHref(data.category) as "/")
    }}
    buttons={[
        { label: m["home.embed.explore"](), url: resolve(localizedHref("/eggs") as "/") },
        { label: m["nav.battles"](), url: resolve(localizedHref("/battles") as "/") },
        { label: m["nav.servers"](), url: resolve(localizedHref("/servers") as "/") },
        { label: m["home.embed.add"](), url: DISCORD_DISCOVERY_URL }
    ]}
/>

<main class="shell">
    <header class="page-head">
        <h1>{m["leaderboards.title"]()}</h1>
    </header>

    <TabBar items={tabItems} activeKey={data.category} ariaLabel="Leaderboard categories" />

    {#if data.leaderboard.self}
        {@const selfEntry = data.leaderboard.self}
        <section class="self-banner">
            <span class="font-bold text-blurple-light">{m["leaderboards.your_rank"]()}</span>
            <span class="text-lg font-extrabold text-white">#{selfEntry.rank}</span>
            <span class="font-mono text-sm font-bold text-gray-200">{selfEntry.count}</span>
        </section>
    {/if}

    {#if entries.length === 0}
        <div class="empty-box">
            <p>{m["leaderboards.empty"]()}</p>
        </div>
    {:else}
        {#if podium.length > 0}
            {#snippet podiumBody(
                entry: (typeof entries)[number],
                idx: number,
                profile: (typeof data.profiles)[string] | null,
                guildSummary: (typeof data.guildSummaries)[string] | null,
                preview: (typeof data.eggPreviews)[string] | null
            )}
                <div
                    class="podium-main"
                    use:autoWrapPodium={`${data.category}:${idx}:${entry.id}:${entry.count}`}
                >
                    <span class="medal">{medal(entry.rank)}</span>
                    <div class="podium-identity">
                        {#if data.isServerCategory}
                            <span class="user-row">
                                {#if guildSummary?.iconUrl}
                                    <img
                                        src={guildSummary.iconUrl}
                                        width="32"
                                        height="32"
                                        alt=""
                                        class="avatar"
                                        referrerpolicy="no-referrer"
                                    />
                                {/if}
                                <span class="entry-title">
                                    {guildSummary?.name ?? `Server #${entry.id.slice(-4)}`}
                                </span>
                                {#if (entry.boost_count ?? 0) > 0}
                                    <span
                                        class="text-xs font-bold text-sky-300"
                                        title={m["servers.boost_supported"]()}
                                    >
                                        💎{(entry.boost_count ?? 0) >= 2
                                            ? ` ×${entry.boost_count}`
                                            : ""}
                                    </span>
                                {/if}
                            </span>
                        {:else if data.isEggCategory}
                            <span class="entry-title">
                                {#if preview?.linkable}
                                    Egg #{entry.id}
                                {:else if preview?.secret}
                                    {m["leaderboards.secret_egg"]()} #{entry.id}
                                {:else}
                                    Egg #{entry.id}
                                {/if}
                            </span>
                        {:else if profile?.linkable && entry.id}
                            <span class="user-row">
                                {#if profile.avatarUrl}
                                    <img
                                        src={profile.avatarUrl}
                                        width="32"
                                        height="32"
                                        alt=""
                                        class="avatar"
                                        referrerpolicy="no-referrer"
                                    />
                                {/if}
                                <span class="entry-title">{profile.displayName}</span>
                                {#if profile.isSupporter}
                                    <SupporterBadge />
                                {/if}
                            </span>
                        {:else}
                            <span class="entry-title">
                                {profile?.displayName ?? m["app.common.private_user"]()}
                            </span>
                        {/if}
                    </div>
                    <span class="podium-score">{entry.count}</span>
                </div>
                {#if data.isEggCategory && preview?.snippet}
                    <p class="snippet">
                        <EggMarkdown text={preview.snippet} inlineOnly interactive={false} />
                    </p>
                {/if}
            {/snippet}

            <section class="podium">
                {#each podium as entry, idx (`${idx}:${entry.id}`)}
                    {@const profile =
                        data.isEggCategory || data.isServerCategory
                            ? null
                            : (data.profiles[`row:${idx}`] ?? null)}
                    {@const guildSummary = data.isServerCategory
                        ? (data.guildSummaries[entry.id] ?? null)
                        : null}
                    {@const preview = data.isEggCategory
                        ? (data.eggPreviews[entry.id] ?? null)
                        : null}
                    {@const href = entryHref(entry, profile, preview)}
                    {#if href}
                        <a
                            href={resolve(href as "/")}
                            class={`podium-card clickable rank-${entry.rank}`}
                        >
                            {@render podiumBody(entry, idx, profile, guildSummary, preview)}
                        </a>
                    {:else}
                        <div class={`podium-card rank-${entry.rank}`}>
                            {@render podiumBody(entry, idx, profile, guildSummary, preview)}
                        </div>
                    {/if}
                {/each}
            </section>
        {/if}

        {#if restEntries.length > 0}
            <section class="lb-wrap">
                <div class="lb-header" aria-hidden="true">
                    <span class="rank-col">{m["leaderboards.rank"]()}</span>
                    <span>
                        {data.isServerCategory
                            ? m["leaderboards.server"]()
                            : data.isEggCategory
                              ? m["leaderboards.egg"]()
                              : m["leaderboards.player"]()}
                    </span>
                    <span class="score-col">{m["leaderboards.score"]()}</span>
                    <span class="chevron-col"></span>
                </div>
                <ol class="lb-list">
                    {#each restEntries as entry, sliceIdx (`${sliceIdx + 3}:${entry.id}`)}
                        {@const rowIdx = sliceIdx + 3}
                        {@const profile = data.profiles[`row:${rowIdx}`] ?? null}
                        {@const guildSummary = data.isServerCategory
                            ? (data.guildSummaries[entry.id] ?? null)
                            : null}
                        {@const preview = data.isEggCategory
                            ? (data.eggPreviews[entry.id] ?? null)
                            : null}
                        {@const href = entryHref(entry, profile, preview)}
                        {#snippet rowBody()}
                            <span class="rank-col">{medal(entry.rank)}</span>
                            <div class="min-w-0">
                                {#if data.isServerCategory}
                                    <div class="flex flex-col gap-0.5">
                                        <span class="user-row-left">
                                            {#if guildSummary?.iconUrl}
                                                <img
                                                    src={guildSummary.iconUrl}
                                                    width="24"
                                                    height="24"
                                                    alt=""
                                                    class="avatar-sm"
                                                    referrerpolicy="no-referrer"
                                                />
                                            {/if}
                                            <span class="truncate font-bold text-white">
                                                {guildSummary?.name ??
                                                    `Server #${entry.id.slice(-4)}`}
                                            </span>
                                            {#if (entry.boost_count ?? 0) > 0}
                                                <span
                                                    class="text-xs font-bold text-sky-300"
                                                    title={m["servers.boost_supported"]()}
                                                >
                                                    💎{(entry.boost_count ?? 0) >= 2
                                                        ? ` ×${entry.boost_count}`
                                                        : ""}
                                                </span>
                                            {/if}
                                        </span>
                                        {#if data.category === "servers" && entry.egg_count !== undefined}
                                            <span class="text-xs text-gray-400">
                                                {m["leaderboards.eggs_sub"]({
                                                    count: entry.egg_count
                                                })}
                                            </span>
                                        {/if}
                                    </div>
                                {:else if data.isEggCategory}
                                    <div class="flex min-w-0 flex-col">
                                        {#if preview?.linkable}
                                            <span class="truncate font-bold text-white">
                                                Egg #{entry.id}
                                                {#if preview.snippet}
                                                    <span class="ml-2 font-normal text-gray-300">
                                                        <EggMarkdown
                                                            text={preview.snippet}
                                                            inlineOnly
                                                            interactive={false}
                                                        />
                                                    </span>
                                                {/if}
                                            </span>
                                        {:else}
                                            <span class="font-bold text-gray-200">
                                                {#if preview?.secret}
                                                    {m["leaderboards.secret_egg"]()} #{entry.id}
                                                {:else}
                                                    Egg #{entry.id}
                                                {/if}
                                            </span>
                                        {/if}
                                        {#if profile}
                                            <span
                                                class="inline-flex items-center gap-1 text-xs text-gray-400"
                                            >
                                                {profile.displayName}
                                                {#if profile.isSupporter}
                                                    <SupporterBadge />
                                                {/if}
                                            </span>
                                        {/if}
                                    </div>
                                {:else if profile?.linkable && entry.id}
                                    <span class="user-row-left">
                                        {#if profile.avatarUrl}
                                            <img
                                                src={profile.avatarUrl}
                                                width="24"
                                                height="24"
                                                alt=""
                                                class="avatar-sm"
                                                referrerpolicy="no-referrer"
                                            />
                                        {/if}
                                        <span class="truncate font-bold text-white"
                                            >{profile.displayName}</span
                                        >
                                        {#if profile.isSupporter}
                                            <SupporterBadge />
                                        {/if}
                                    </span>
                                {:else}
                                    <span class="font-semibold text-gray-300">
                                        {profile?.displayName ?? m["app.common.private_user"]()}
                                    </span>
                                {/if}
                            </div>
                            <span class="score-col">{entry.count}</span>
                            <span class="chevron-col" aria-hidden="true">
                                {#if href}›{/if}
                            </span>
                        {/snippet}
                        <li class="lb-item">
                            {#if href}
                                <a href={resolve(href as "/")} class="lb-row clickable">
                                    {@render rowBody()}
                                </a>
                            {:else}
                                <div class="lb-row">
                                    {@render rowBody()}
                                </div>
                            {/if}
                        </li>
                    {/each}
                </ol>
            </section>
        {/if}
    {/if}
</main>

<style lang="postcss">
    @reference "../../base.css";

    .shell {
        @apply mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 pb-16 text-left;
    }

    .page-head h1 {
        @apply text-3xl font-extrabold text-white sm:text-4xl;
    }

    .self-banner {
        @apply flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blurple-light/40 bg-blurple/15 px-5 py-3;
    }

    .podium {
        @apply grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4;
    }

    .podium-card {
        @apply flex flex-col items-center gap-2 rounded-2xl border border-white/10 bg-mist-800/95 p-4 text-center shadow-lg transition sm:p-5;

        &.clickable {
            @apply cursor-pointer hover:border-blurple-light/60;
        }

        &.rank-1 {
            @apply border-yellow-400/50 bg-yellow-500/10;
        }

        &.rank-2 {
            @apply border-gray-300/40 bg-white/5;
        }

        &.rank-3 {
            @apply border-amber-600/40 bg-amber-600/10;
        }
    }

    .podium-main {
        @apply flex w-full flex-wrap items-center justify-center gap-x-2.5 gap-y-1.5 sm:flex-col sm:gap-2;

        &:global([data-measuring="true"]) {
            @apply flex-nowrap;

            .podium-identity {
                @apply w-auto shrink-0 whitespace-nowrap;
            }

            .entry-title {
                @apply whitespace-nowrap;
            }
        }
    }

    .podium-identity {
        @apply flex min-w-0 items-center justify-center gap-2;
    }

    .medal {
        @apply shrink-0 text-2xl;
    }

    .entry-title {
        @apply text-lg font-extrabold break-words text-white;
    }

    .snippet {
        @apply line-clamp-2 text-xs text-gray-300;
    }

    .podium-score {
        @apply shrink-0 font-mono text-sm font-extrabold text-gray-200 sm:mt-auto;
    }

    .user-row {
        @apply inline-flex min-w-0 items-center justify-center gap-2;
    }

    .user-row-left {
        @apply inline-flex min-w-0 items-center gap-2;
    }

    .avatar {
        @apply size-8 shrink-0 rounded-full object-cover;
    }

    @media (width < 40rem) {
        .podium-main:global([data-wrapped="true"]) {
            @apply flex-wrap justify-center gap-x-3 gap-y-2;

            .podium-identity {
                @apply order-1 w-full justify-center;
            }

            .medal {
                @apply order-2;
            }

            .podium-score {
                @apply order-3;
            }
        }
    }

    .avatar-sm {
        @apply size-6 shrink-0 rounded-full object-cover;
    }

    .lb-wrap {
        @apply overflow-hidden rounded-2xl border border-white/10 bg-mist-800/90 shadow-lg;
    }

    .lb-header {
        @apply grid grid-cols-[3.5rem_1fr_auto_1rem] items-center gap-3 border-b border-white/10 px-4 py-2.5 text-xs font-bold tracking-wide text-gray-400 uppercase;
    }

    .lb-list {
        @apply m-0 list-none p-0;
    }

    .lb-item {
        @apply list-none border-b border-white/5 last:border-b-0;
    }

    .lb-row {
        @apply grid grid-cols-[3.5rem_1fr_auto_1rem] items-center gap-3 px-4 py-3 text-left text-sm;

        &.clickable {
            @apply cursor-pointer transition hover:bg-white/5;
        }
    }

    .rank-col {
        @apply font-mono font-bold text-gray-200;
    }

    .score-col {
        @apply text-right font-mono font-extrabold text-white;
    }

    .chevron-col {
        @apply text-right text-gray-400;
    }

    .empty-box {
        @apply rounded-2xl border border-white/10 bg-mist-800/70 p-10 text-center text-gray-300;
    }
</style>
