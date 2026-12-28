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
    }

    let {
        category,
        entries,
        isEggCategory,
        isServerCategory,
        profiles,
        guildSummaries,
        eggPreviews
    }: Props = $props();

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

{#snippet podiumBody(
    entry: LeaderboardEntry,
    idx: number,
    profile: WebUserProfile | null,
    guildSummary: WebGuildSummary | null,
    preview: LeaderboardEggPreview | null
)}
    <div class="podium-main" use:autoWrapPodium={`${category}:${idx}:${entry.id}:${entry.count}`}>
        <span class="medal">{medal(entry.rank)}</span>
        <div class="podium-identity">
            {#if isServerCategory}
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
                            💎{(entry.boost_count ?? 0) >= 2 ? ` ×${entry.boost_count}` : ""}
                        </span>
                    {/if}
                </span>
            {:else if isEggCategory}
                <span class="entry-title">
                    {#if preview?.secret && !preview.linkable}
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
    {#if isEggCategory && preview?.snippet}
        <p class="snippet">
            <EggMarkdown text={preview.snippet} inlineOnly interactive={false} />
        </p>
    {/if}
{/snippet}

<section class="podium">
    {#each entries as entry, idx (`${idx}:${entry.id}`)}
        {@const profile =
            isEggCategory || isServerCategory ? null : (profiles[`row:${idx}`] ?? null)}
        {@const guildSummary = isServerCategory ? (guildSummaries[entry.id] ?? null) : null}
        {@const preview = isEggCategory ? (eggPreviews[entry.id] ?? null) : null}
        {@const href = entryHref(entry, { isServerCategory, isEggCategory, profile, preview })}
        {#if href}
            <a href={resolve(href as "/")} class={`podium-card clickable rank-${entry.rank}`}>
                {@render podiumBody(entry, idx, profile, guildSummary, preview)}
            </a>
        {:else}
            <div class={`podium-card rank-${entry.rank}`}>
                {@render podiumBody(entry, idx, profile, guildSummary, preview)}
            </div>
        {/if}
    {/each}
</section>

<style lang="postcss">
    @reference "../../../base.css";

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
</style>
