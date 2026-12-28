<script lang="ts">
    import { resolve } from "$app/paths";
    import { m } from "$lib/paraglide/messages";
    import type { LeaderboardCategory, LeaderboardEntry } from "$lib/server/services/leaderboards";
    import type { WebGuildSummary, WebUserProfile } from "$lib/server/web-profiles";
    import type { LeaderboardEggPreview } from "../../../routes/leaderboards/+page.server";
    import EggMarkdown from "$lib/components/egg-markdown.svelte";
    import SupporterBadge from "$lib/components/supporter-badge.svelte";
    import { entryHref, medal } from "./shared";

    interface Props {
        category: LeaderboardCategory;
        entries: LeaderboardEntry[];
        isEggCategory: boolean;
        isServerCategory: boolean;
        profiles: Record<string, WebUserProfile>;
        guildSummaries: Record<string, WebGuildSummary>;
        eggPreviews: Record<string, LeaderboardEggPreview>;
        startIndex?: number;
    }

    let {
        category,
        entries,
        isEggCategory,
        isServerCategory,
        profiles,
        guildSummaries,
        eggPreviews,
        startIndex = 3
    }: Props = $props();
</script>

<section class="lb-wrap">
    <div class="lb-header" aria-hidden="true">
        <span class="rank-col">{m["leaderboards.rank"]()}</span>
        <span>
            {isServerCategory
                ? m["leaderboards.server"]()
                : isEggCategory
                  ? m["leaderboards.egg"]()
                  : m["leaderboards.player"]()}
        </span>
        <span class="score-col">{m["leaderboards.score"]()}</span>
        <span class="chevron-col"></span>
    </div>
    <ol class="lb-list">
        {#each entries as entry, sliceIdx (`${sliceIdx + startIndex}:${entry.id}`)}
            {@const rowIdx = sliceIdx + startIndex}
            {@const profile = profiles[`row:${rowIdx}`] ?? null}
            {@const guildSummary = isServerCategory ? (guildSummaries[entry.id] ?? null) : null}
            {@const preview = isEggCategory ? (eggPreviews[entry.id] ?? null) : null}
            {@const href = entryHref(entry, { isServerCategory, isEggCategory, profile, preview })}
            {#snippet rowBody()}
                <span class="rank-col">{medal(entry.rank)}</span>
                <div class="min-w-0">
                    {#if isServerCategory}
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
                            {#if category === "servers" && entry.egg_count !== undefined}
                                <span class="text-xs text-gray-400">
                                    {m["leaderboards.eggs_sub"]({ count: entry.egg_count })}
                                </span>
                            {/if}
                        </div>
                    {:else if isEggCategory}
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
                                <span class="inline-flex items-center gap-1 text-xs text-gray-400">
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
                            <span class="truncate font-bold text-white">{profile.displayName}</span>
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

<style lang="postcss">
    @reference "../../../base.css";

    .user-row-left {
        @apply inline-flex min-w-0 items-center gap-2;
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
</style>
