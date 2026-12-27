<script lang="ts">
    import { resolve } from "$app/paths";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import SupporterBadge from "$lib/components/supporter-badge.svelte";

    export interface RankListItem {
        key: string;
        rank: number;
        label: string;
        scoreLabel: string;
        href?: string | null;
        avatarUrl?: string | null;
        isSupporter?: boolean;
        boostCount?: number;
    }

    interface Props {
        title: string;
        emptyText: string;
        items: RankListItem[];
    }

    let { title, emptyText, items }: Props = $props();
</script>

<div class="grid content-start gap-4">
    <h4 class="text-xs font-bold tracking-wide text-gray-400 uppercase">
        {title}
    </h4>
    {#if items.length === 0}
        <p class="text-sm text-gray-400">{emptyText}</p>
    {:else}
        <ol class="creator-list">
            {#each items as entry (entry.key)}
                <li class="list-none">
                    {#if entry.href}
                        <a
                            href={resolve(localizedHref(entry.href as "/") as "/")}
                            class="creator-row clickable"
                        >
                            <span class="rank">#{entry.rank}</span>
                            <span class="creator-identity">
                                {#if entry.avatarUrl}
                                    <img
                                        src={entry.avatarUrl}
                                        width="24"
                                        height="24"
                                        alt=""
                                        class="avatar"
                                        referrerpolicy="no-referrer"
                                    />
                                {/if}
                                <span class="truncate">{entry.label}</span>
                                {#if entry.isSupporter}
                                    <SupporterBadge />
                                {/if}
                                {#if (entry.boostCount ?? 0) > 0}
                                    <span
                                        class="text-xs font-bold text-sky-300"
                                        title={m["servers.boost_supported"]()}
                                    >
                                        💎{(entry.boostCount ?? 0) >= 2
                                            ? ` ×${entry.boostCount}`
                                            : ""}
                                    </span>
                                {/if}
                            </span>
                            <span class="text-xs font-bold text-gray-200">{entry.scoreLabel}</span>
                            <span class="text-gray-400" aria-hidden="true">›</span>
                        </a>
                    {:else}
                        <div class="creator-row">
                            <span class="rank">#{entry.rank}</span>
                            <span class="min-w-0 flex-1 text-sm text-gray-400">{entry.label}</span>
                            <span class="text-xs font-bold text-gray-200">{entry.scoreLabel}</span>
                        </div>
                    {/if}
                </li>
            {/each}
        </ol>
    {/if}
</div>

<style lang="postcss">
    @reference "../../../base.css";

    .creator-list {
        @apply m-0 grid gap-2 p-0;
    }

    .creator-row {
        @apply flex items-center gap-3 rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-sm text-gray-200;

        &.clickable {
            @apply transition hover:border-blurple-light/60 hover:bg-black/35;
        }
    }

    .rank {
        @apply w-8 shrink-0 font-mono text-xs font-extrabold text-blurple-light;
    }

    .creator-identity {
        @apply flex min-w-0 flex-1 items-center gap-2 font-semibold text-white;
    }

    .avatar {
        @apply size-6 shrink-0 rounded-full object-cover;
    }
</style>
