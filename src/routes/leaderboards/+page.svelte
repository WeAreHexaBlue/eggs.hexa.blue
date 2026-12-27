<script lang="ts">
    import { resolve } from "$app/paths";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import { escapeDiscordMarkdown } from "$lib/page-head";
    import { DISCORD_DISCOVERY_URL } from "$lib/web-app";
    import banner from "$lib/assets/banner.png";
    import LeaderboardPodium from "$lib/components/leaderboards/leaderboard-podium.svelte";
    import LeaderboardTable from "$lib/components/leaderboards/leaderboard-table.svelte";
    import {
        categoryLabel,
        catHref,
        LEADERBOARD_CATEGORIES,
        medal
    } from "$lib/components/leaderboards/shared";
    import PageHead from "$lib/components/page-head.svelte";
    import TabBar from "$lib/components/tab-bar.svelte";

    let { data } = $props();

    const entries = $derived(data.leaderboard.entries);
    const podium = $derived(entries.slice(0, 3));
    const restEntries = $derived(entries.slice(3));
    const tabItems = $derived(
        LEADERBOARD_CATEGORIES.map((cat) => ({
            key: cat,
            label: categoryLabel(cat),
            href: catHref(cat)
        }))
    );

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

<main class="shell max-w-5xl">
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
            <LeaderboardPodium
                category={data.category}
                entries={podium}
                isEggCategory={data.isEggCategory}
                isServerCategory={data.isServerCategory}
                profiles={data.profiles}
                guildSummaries={data.guildSummaries}
                eggPreviews={data.eggPreviews}
            />
        {/if}

        {#if restEntries.length > 0}
            <LeaderboardTable
                category={data.category}
                entries={restEntries}
                isEggCategory={data.isEggCategory}
                isServerCategory={data.isServerCategory}
                profiles={data.profiles}
                guildSummaries={data.guildSummaries}
                eggPreviews={data.eggPreviews}
            />
        {/if}
    {/if}
</main>

<style lang="postcss">
    @reference "../../base.css";

    .self-banner {
        @apply flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blurple-light/40 bg-blurple/15 px-5 py-3;
    }
</style>
