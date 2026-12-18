<script lang="ts">
    import { resolve } from "$app/paths";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import type { LeaderboardCategory } from "$lib/server/services/leaderboards";
    import PageHead from "$lib/components/page-head.svelte";

    let { data } = $props();

    const CATEGORIES: LeaderboardCategory[] = [
        "collections",
        "creations",
        "votes",
        "battles",
        "battlers"
    ];

    function categoryLabel(cat: LeaderboardCategory): string {
        if (cat === "creations") return m["leaderboards.categories.creations"]();
        if (cat === "votes") return m["leaderboards.categories.votes"]();
        if (cat === "battles") return m["leaderboards.categories.battles"]();
        if (cat === "battlers") return m["leaderboards.categories.battlers"]();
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
                {#each podium as entry (entry.id)}
                    {@const profile = data.isEggCategory ? null : data.profiles[entry.id]}
                    {@const preview = data.isEggCategory ? data.eggPreviews[entry.id] : null}
                    <div class={`podium-card rank-${entry.rank}`}>
                        <span class="medal">{medal(entry.rank)}</span>
                        {#if data.isEggCategory}
                            {#if preview?.linkable}
                                <a
                                    href={resolve(localizedHref(`/eggs/${entry.id}`) as "/")}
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
                            {#if preview?.snippet}
                                <p class="snippet">{preview.snippet}</p>
                            {/if}
                        {:else if profile?.linkable}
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
                            </a>
                        {:else}
                            <span class="entry-title">
                                {profile?.displayName ?? m["app.common.private_user"]()}
                            </span>
                        {/if}
                        <span class="podium-score">{entry.count}</span>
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
                            {data.isEggCategory
                                ? m["leaderboards.egg"]()
                                : m["leaderboards.player"]()}
                        </th>
                        <th class="text-right">{m["leaderboards.score"]()}</th>
                    </tr>
                </thead>
                <tbody>
                    {#each entries as entry (entry.id)}
                        {@const profile = data.isEggCategory
                            ? entry.creator_id
                                ? data.profiles[entry.creator_id]
                                : null
                            : data.profiles[entry.id]}
                        {@const preview = data.isEggCategory ? data.eggPreviews[entry.id] : null}
                        <tr>
                            <td class="rank-cell">{medal(entry.rank)}</td>
                            <td>
                                {#if data.isEggCategory}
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
                                                        {preview.snippet}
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
                                        {#if entry.creator_id}
                                            <span class="text-xs text-gray-400">
                                                {profile?.displayName ??
                                                    m["app.common.private_user"]()}
                                            </span>
                                        {/if}
                                    </div>
                                {:else if profile?.linkable}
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
        @apply mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 pb-16 text-left;
    }

    .page-head h1 {
        @apply text-3xl font-extrabold text-white sm:text-4xl;
    }

    .sub {
        @apply mt-1 text-sm text-gray-300 sm:text-base;
    }

    .tabs {
        @apply flex flex-wrap gap-2 border-b border-white/10 pb-2;

        a {
            @apply rounded-xl px-4 py-2 text-sm font-bold text-gray-300 transition hover:bg-mist-800 hover:text-white;

            &.active {
                @apply bg-blurple text-white;
            }
        }
    }

    .self-banner {
        @apply flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blurple-light/40 bg-blurple/15 px-5 py-3;
    }

    .podium {
        @apply grid grid-cols-1 gap-4 sm:grid-cols-3;
    }

    .podium-card {
        @apply flex flex-col items-start gap-2 rounded-2xl border border-white/10 bg-mist-800/95 p-5 shadow-lg;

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

    .medal {
        @apply text-2xl;
    }

    .entry-title {
        @apply text-lg font-extrabold text-white;
    }

    .snippet {
        @apply line-clamp-2 text-xs text-gray-300;
    }

    .podium-score {
        @apply mt-auto rounded-full bg-black/40 px-3 py-1 font-mono text-sm font-extrabold text-white;
    }

    .user-row {
        @apply inline-flex items-center gap-2;
    }

    .avatar {
        @apply size-8 rounded-full object-cover;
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
