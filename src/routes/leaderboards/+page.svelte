<script lang="ts">
    import { resolve } from "$app/paths";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import type { LeaderboardCategory } from "$lib/server/services/leaderboards";
    import EggMarkdown from "$lib/components/egg-markdown.svelte";
    import PageHead from "$lib/components/page-head.svelte";
    import SupporterBadge from "$lib/components/supporter-badge.svelte";

    let { data } = $props();

    const CATEGORIES: LeaderboardCategory[] = [
        "collections",
        "creations",
        "votes",
        "battles",
        "battlers",
        "servers"
    ];

    function categoryLabel(cat: LeaderboardCategory): string {
        if (cat === "creations") return m["leaderboards.categories.creations"]();
        if (cat === "votes") return m["leaderboards.categories.votes"]();
        if (cat === "battles") return m["leaderboards.categories.battles"]();
        if (cat === "battlers") return m["leaderboards.categories.battlers"]();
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
</script>

<svelte:head>
    <title>{m["leaderboards.title"]()} - Server Eggs</title>
</svelte:head>

<PageHead
    title={`${m["leaderboards.title"]()} - Server Eggs`}
    description={m["leaderboards.subtitle"]()}
/>

<main class="shell">
    <header class="page-head">
        <h1>🏆 {m["leaderboards.title"]()}</h1>
        <p class="sub">{m["leaderboards.subtitle"]()}</p>
    </header>

    <nav class="tabs" aria-label="Leaderboard categories">
        {#each CATEGORIES as cat (cat)}
            <a href={resolve(catHref(cat) as "/")} class:active={data.category === cat}>
                {categoryLabel(cat)}
            </a>
        {/each}
    </nav>

    {#if data.leaderboard.self}
        {@const selfEntry = data.leaderboard.self}
        <section class="self-banner">
            <span class="font-bold text-blurple-light">{m["leaderboards.your_rank"]()}</span>
            <span class="text-lg font-extrabold text-white">#{selfEntry.rank}</span>
            <span class="rounded-full bg-white/10 px-3 py-0.5 text-sm font-bold text-gray-100">
                {selfEntry.count}
            </span>
        </section>
    {/if}

    {#if entries.length === 0}
        <div class="empty-box">
            <p>{m["leaderboards.empty"]()}</p>
        </div>
    {:else}
        {#if podium.length > 0}
            <section class="podium">
                {#each podium as entry, idx (`${idx}:${entry.id}`)}
                    {@const profile =
                        data.isEggCategory || data.isServerCategory
                            ? null
                            : data.profiles[`row:${idx}`]}
                    {@const guildSummary = data.isServerCategory
                        ? data.guildSummaries[entry.id]
                        : null}
                    {@const preview = data.isEggCategory ? data.eggPreviews[entry.id] : null}
                    <div class={`podium-card rank-${entry.rank}`}>
                        <div
                            class="podium-main"
                            use:autoWrapPodium={`${data.category}:${idx}:${entry.id}:${entry.count}`}
                        >
                            <span class="medal">{medal(entry.rank)}</span>
                            <div class="podium-identity">
                                {#if data.isServerCategory}
                                    <a
                                        href={resolve(localizedHref(`/servers/${entry.id}`) as "/")}
                                        class="user-row hover:underline"
                                    >
                                        {#if guildSummary?.iconUrl}
                                            <img
                                                src={guildSummary.iconUrl}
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
                                    </a>
                                {:else if data.isEggCategory}
                                    {#if preview?.linkable}
                                        <a
                                            href={resolve(
                                                localizedHref(`/eggs/${entry.id}`) as "/"
                                            )}
                                            class="entry-title hover:underline"
                                        >
                                            Egg #{entry.id}
                                        </a>
                                    {:else}
                                        <span class="entry-title">
                                            {#if preview?.secret}
                                                ⭐ {m["leaderboards.secret_egg"]()} #{entry.id}
                                            {:else}
                                                🌶️ Egg #{entry.id}
                                            {/if}
                                        </span>
                                    {/if}
                                {:else if profile?.linkable && entry.id}
                                    <a
                                        href={resolve(localizedHref(`/users/${entry.id}`) as "/")}
                                        class="user-row hover:underline"
                                    >
                                        {#if profile.avatarUrl}
                                            <img
                                                src={profile.avatarUrl}
                                                alt=""
                                                class="avatar"
                                                referrerpolicy="no-referrer"
                                            />
                                        {/if}
                                        <span class="entry-title">{profile.displayName}</span>
                                        {#if profile.isSupporter}
                                            <SupporterBadge />
                                        {/if}
                                    </a>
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
                                <EggMarkdown
                                    text={preview.snippet}
                                    inlineOnly
                                    interactive={false}
                                />
                            </p>
                        {/if}
                    </div>
                {/each}
            </section>
        {/if}

        <section class="table-wrap">
            <table class="lb-table">
                <thead>
                    <tr>
                        <th>{m["leaderboards.rank"]()}</th>
                        <th>
                            {data.isServerCategory
                                ? m["leaderboards.server"]()
                                : data.isEggCategory
                                  ? m["leaderboards.egg"]()
                                  : m["leaderboards.player"]()}
                        </th>
                        <th class="text-right">{m["leaderboards.score"]()}</th>
                    </tr>
                </thead>
                <tbody>
                    {#each entries as entry, idx (`${idx}:${entry.id}`)}
                        {@const profile = data.profiles[`row:${idx}`] ?? null}
                        {@const guildSummary = data.isServerCategory
                            ? (data.guildSummaries[entry.id] ?? null)
                            : null}
                        {@const preview = data.isEggCategory ? data.eggPreviews[entry.id] : null}
                        <tr>
                            <td class="rank-cell">{medal(entry.rank)}</td>
                            <td>
                                {#if data.isServerCategory}
                                    <div class="flex flex-col gap-0.5">
                                        <a
                                            href={resolve(
                                                localizedHref(`/servers/${entry.id}`) as "/"
                                            )}
                                            class="user-row hover:underline"
                                        >
                                            {#if guildSummary?.iconUrl}
                                                <img
                                                    src={guildSummary.iconUrl}
                                                    alt=""
                                                    class="avatar-sm"
                                                    referrerpolicy="no-referrer"
                                                />
                                            {/if}
                                            <span class="font-bold text-white">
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
                                        </a>
                                        {#if entry.collections_count !== undefined}
                                            <span class="text-xs text-gray-400">
                                                🥚 {entry.collections_count}
                                                {m["app.common.collections"]()}
                                            </span>
                                        {/if}
                                    </div>
                                {:else if data.isEggCategory}
                                    <div class="flex flex-col">
                                        {#if preview?.linkable}
                                            <a
                                                href={resolve(
                                                    localizedHref(`/eggs/${entry.id}`) as "/"
                                                )}
                                                class="font-bold text-white hover:text-blurple-light hover:underline"
                                            >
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
                                            </a>
                                        {:else}
                                            <span class="font-bold text-gray-200">
                                                {#if preview?.secret}
                                                    ⭐ {m["leaderboards.secret_egg"]()} #{entry.id}
                                                {:else}
                                                    🌶️ Egg #{entry.id}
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
                                    <a
                                        href={resolve(localizedHref(`/users/${entry.id}`) as "/")}
                                        class="user-row hover:underline"
                                    >
                                        {#if profile.avatarUrl}
                                            <img
                                                src={profile.avatarUrl}
                                                alt=""
                                                class="avatar-sm"
                                                referrerpolicy="no-referrer"
                                            />
                                        {/if}
                                        <span class="font-bold text-white"
                                            >{profile.displayName}</span
                                        >
                                        {#if profile.isSupporter}
                                            <SupporterBadge />
                                        {/if}
                                    </a>
                                {:else}
                                    <span class="font-semibold text-gray-300">
                                        {profile?.displayName ?? m["app.common.private_user"]()}
                                    </span>
                                {/if}
                            </td>
                            <td class="score-cell">{entry.count}</td>
                        </tr>
                    {/each}
                </tbody>
            </table>
        </section>
    {/if}
</main>

<style lang="postcss">
    @reference "../../base.css";

    .shell {
        @apply mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 pb-16 text-center sm:text-left;
    }

    .page-head h1 {
        @apply text-3xl font-extrabold text-white sm:text-4xl;
    }

    .sub {
        @apply mt-1 text-sm text-gray-300 sm:text-base;
    }

    .tabs {
        @apply flex flex-wrap justify-center gap-2 border-b border-white/10 pb-2 sm:justify-start;

        a {
            @apply rounded-xl px-4 py-2 text-sm font-bold text-gray-300 transition hover:bg-mist-800 hover:text-white;

            &.active {
                @apply bg-blurple text-white;
            }
        }
    }

    .self-banner {
        @apply flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-blurple-light/40 bg-blurple/15 px-5 py-3 sm:justify-between;
    }

    .podium {
        @apply grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4;
    }

    .podium-card {
        @apply flex flex-col items-center gap-2 rounded-2xl border border-white/10 bg-mist-800/95 p-4 text-center shadow-lg sm:p-5;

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
        @apply shrink-0 rounded-full bg-black/40 px-3 py-1 font-mono text-sm font-extrabold text-white sm:mt-auto;
    }

    .user-row {
        @apply inline-flex min-w-0 items-center justify-center gap-2;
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
        @apply size-6 rounded-full object-cover;
    }

    .table-wrap {
        @apply overflow-x-auto rounded-2xl border border-white/10 bg-mist-800/90 shadow-lg;
    }

    .lb-table {
        @apply w-full border-collapse text-sm;

        th,
        td {
            @apply border-b border-white/5 px-4 py-3 text-left;
        }

        th {
            @apply text-xs font-bold tracking-wide text-gray-400 uppercase;
        }

        tbody tr:last-child td {
            @apply border-b-0;
        }

        tbody tr:hover {
            @apply bg-white/5;
        }
    }

    .rank-cell {
        @apply w-16 font-mono font-bold text-gray-200;
    }

    .score-cell {
        @apply text-right font-mono font-extrabold text-white;
    }

    .empty-box {
        @apply rounded-2xl border border-white/10 bg-mist-800/70 p-10 text-center text-gray-300;
    }
</style>
