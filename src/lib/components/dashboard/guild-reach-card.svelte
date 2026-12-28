<script lang="ts">
    import { resolve } from "$app/paths";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import type { GuildReachStats } from "$lib/server/services/servers";

    interface Props {
        guildId: string;
        reach: GuildReachStats;
    }

    let { guildId, reach }: Props = $props();
</script>

<section class="reach-card">
    <div class="reach-head">
        <h2>{m["dashboard.slug.reach.title"]()}</h2>
        {#if reach.is_public}
            <div class="reach-actions">
                {#if reach.public_rank}
                    <span class="rank-pill">#{reach.public_rank}</span>
                {/if}
                <a href={resolve(localizedHref(`/servers/${guildId}`) as "/")} class="reach-link">
                    {m["dashboard.slug.reach.view_public"]()} ↗
                </a>
            </div>
        {/if}
    </div>
    <div class="reach-grid">
        <div class="reach-stat">
            <span class="reach-label">{m["dashboard.slug.reach.eggs"]()}</span>
            <span class="reach-value">{reach.egg_count}</span>
            <span class="reach-sub">
                {m["dashboard.slug.reach.eggs_sub"]({
                    secret: String(reach.secret_egg_count),
                    eggboard: String(reach.eggboard_count)
                })}
            </span>
        </div>
        <div class="reach-stat">
            <span class="reach-label">{m["dashboard.slug.reach.collections"]()}</span>
            <span class="reach-value">{reach.collections_count}</span>
            <span class="reach-sub">
                {m["dashboard.slug.reach.collectors_sub"]({
                    count: String(reach.unique_collectors)
                })}
            </span>
        </div>
        <div class="reach-stat">
            <span class="reach-label">{m["dashboard.slug.reach.votes"]()}</span>
            <span class="reach-value">{reach.total_vote_score}</span>
        </div>
        <div class="reach-stat">
            <span class="reach-label">{m["dashboard.slug.reach.wins"]()}</span>
            <span class="reach-value">{reach.battle_wins_count}</span>
        </div>
        <div class="reach-stat">
            <span class="reach-label">{m["dashboard.slug.reach.join_clicks"]()}</span>
            <span class="reach-value">{reach.join_clicks}</span>
        </div>
    </div>
    {#if !reach.is_public}
        <p class="hint mt-3">{m["dashboard.slug.reach.private_hint"]()}</p>
    {/if}
</section>

<style lang="postcss">
    @reference "../../../base.css";

    .reach-card {
        @apply my-6 w-[calc(100%-2rem)] max-w-7xl rounded-2xl border border-white/10 bg-mist-800/95 p-6 text-left shadow-lg sm:w-[calc(100%-8rem)] lg:p-8;
    }

    .reach-head {
        @apply mb-4 flex flex-wrap items-center justify-between gap-3;

        h2 {
            @apply text-lg font-extrabold text-white;
        }
    }

    .reach-actions {
        @apply flex flex-wrap items-center gap-2;
    }

    .rank-pill {
        @apply rounded-full border border-blurple-light/40 bg-blurple/20 px-2.5 py-0.5 text-xs font-bold text-blurple-light;
    }

    .reach-link {
        @apply rounded-xl bg-mist-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-mist-600;
    }

    .reach-grid {
        @apply grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5;
    }

    .reach-stat {
        @apply flex flex-col items-start gap-0.5 rounded-xl border border-white/10 bg-mist-950 p-3;
    }

    .reach-label {
        @apply text-[11px] font-semibold text-gray-400;
    }

    .reach-value {
        @apply text-xl font-extrabold text-white;
    }

    .reach-sub {
        @apply text-[11px] text-gray-400;
    }

    .hint {
        @apply text-xs text-mist-400;
    }
</style>
