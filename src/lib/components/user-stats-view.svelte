<script lang="ts">
    import { resolve } from "$app/paths";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";

    export interface UserStatsData {
        total_eggs: number;
        collected: number;
        collected_secret: number;
        collected_rank: number | null;
        daily_streak?: number;
        daily_best_streak?: number;
        created: number;
        created_secret: number;
        times_collected: number;
        total_vote_score: number;
        egg_wins: number;
        created_rank: number | null;
        top_collected: { id: number; count: number } | null;
        top_winner: { id: number; count: number } | null;
        top_voted: { id: number; score: number } | null;
        wins: number;
        losses: number;
        ties: number;
        votes_cast: number;
        egg_votes_cast: number;
        battler_rank: number | null;
    }

    interface Props {
        stats: UserStatsData;
        showSecretLinks?: boolean;
        secretEggIds?: number[];
    }

    let { stats, showSecretLinks = false, secretEggIds = [] }: Props = $props();

    const secretSet = $derived(new Set(secretEggIds));
    const collectionPct = $derived(
        stats.total_eggs > 0
            ? Math.min(100, Math.round((stats.collected / stats.total_eggs) * 100))
            : 0
    );

    function canLinkEgg(id: number): boolean {
        return showSecretLinks || !secretSet.has(id);
    }
</script>

<div class="stats-grid">
    <section class="stat-card">
        <h3>🥚 {m["stats.collection"]()}</h3>
        <div class="big-num">
            {stats.collected} <span class="muted">/ {stats.total_eggs} ({collectionPct}%)</span>
        </div>
        <div class="progress-track" aria-hidden="true">
            <div class="progress-fill" style:width={`${collectionPct}%`}></div>
        </div>
        <dl class="rows">
            <div>
                <dt>{m["stats.collected_secret"]()}</dt>
                <dd>{stats.collected_secret}</dd>
            </div>
            <div>
                <dt>{m["stats.collected_rank"]()}</dt>
                <dd>{stats.collected_rank ? `#${stats.collected_rank}` : m["stats.unranked"]()}</dd>
            </div>
            <div>
                <dt>{m["stats.daily_streak"]()}</dt>
                <dd>
                    🔥 {stats.daily_streak ?? 0}d
                    {#if (stats.daily_best_streak ?? 0) > 0}
                        <span class="muted">
                            ({m["stats.daily_streak_best"]({
                                best: String(stats.daily_best_streak ?? 0)
                            })})
                        </span>
                    {/if}
                </dd>
            </div>
        </dl>
    </section>

    <section class="stat-card">
        <h3>✨ {m["stats.creations"]()}</h3>
        <div class="big-num">{stats.created}</div>
        <dl class="rows">
            <div>
                <dt>{m["stats.created_secret"]()}</dt>
                <dd>{stats.created_secret}</dd>
            </div>
            <div>
                <dt>{m["stats.times_collected"]()}</dt>
                <dd>{stats.times_collected}</dd>
            </div>
            <div>
                <dt>{m["stats.total_vote_score"]()}</dt>
                <dd>{stats.total_vote_score}</dd>
            </div>
            <div>
                <dt>{m["stats.egg_wins"]()}</dt>
                <dd>{stats.egg_wins}</dd>
            </div>
            <div>
                <dt>{m["stats.created_rank"]()}</dt>
                <dd>{stats.created_rank ? `#${stats.created_rank}` : m["stats.unranked"]()}</dd>
            </div>
            {#if stats.top_collected}
                <div>
                    <dt>{m["stats.top_collected"]()}</dt>
                    <dd>
                        {#if canLinkEgg(stats.top_collected.id)}
                            <a
                                href={resolve(
                                    localizedHref(`/eggs/${stats.top_collected.id}`) as "/"
                                )}
                                class="egg-link"
                            >
                                #{stats.top_collected.id}
                            </a>
                        {:else}
                            <span>⭐ #{stats.top_collected.id}</span>
                        {/if}
                        ({stats.top_collected.count})
                    </dd>
                </div>
            {/if}
            {#if stats.top_voted}
                <div>
                    <dt>{m["stats.top_voted"]()}</dt>
                    <dd>
                        {#if canLinkEgg(stats.top_voted.id)}
                            <a
                                href={resolve(localizedHref(`/eggs/${stats.top_voted.id}`) as "/")}
                                class="egg-link"
                            >
                                #{stats.top_voted.id}
                            </a>
                        {:else}
                            <span>⭐ #{stats.top_voted.id}</span>
                        {/if}
                        (+{stats.top_voted.score})
                    </dd>
                </div>
            {/if}
            {#if stats.top_winner}
                <div>
                    <dt>{m["stats.top_winner"]()}</dt>
                    <dd>
                        {#if canLinkEgg(stats.top_winner.id)}
                            <a
                                href={resolve(localizedHref(`/eggs/${stats.top_winner.id}`) as "/")}
                                class="egg-link"
                            >
                                #{stats.top_winner.id}
                            </a>
                        {:else}
                            <span>⭐ #{stats.top_winner.id}</span>
                        {/if}
                        ({stats.top_winner.count}W)
                    </dd>
                </div>
            {/if}
        </dl>
    </section>

    <section class="stat-card">
        <h3>⚔️ {m["stats.battles"]()}</h3>
        <div class="big-num">
            {stats.wins}W <span class="muted">· {stats.losses}L · {stats.ties}T</span>
        </div>
        <dl class="rows">
            <div>
                <dt>{m["stats.battle_votes_cast"]()}</dt>
                <dd>{stats.votes_cast}</dd>
            </div>
            <div>
                <dt>{m["stats.egg_votes_cast"]()}</dt>
                <dd>{stats.egg_votes_cast}</dd>
            </div>
            <div>
                <dt>{m["stats.battler_rank"]()}</dt>
                <dd>{stats.battler_rank ? `#${stats.battler_rank}` : m["stats.unranked"]()}</dd>
            </div>
        </dl>
    </section>
</div>

<style lang="postcss">
    @reference "../../base.css";

    .stats-grid {
        @apply grid grid-cols-1 gap-4 lg:grid-cols-3;
    }

    .stat-card {
        @apply flex flex-col gap-3 rounded-2xl border border-white/10 bg-mist-800/90 p-5 text-center shadow-lg sm:text-left;

        h3 {
            @apply text-lg font-bold text-white;
        }
    }

    .big-num {
        @apply text-2xl font-extrabold text-white;
    }

    .muted {
        @apply text-base font-semibold text-gray-400;
    }

    .progress-track {
        @apply h-2 w-full overflow-hidden rounded-full bg-black/40;
    }

    .progress-fill {
        @apply h-full bg-blurple transition-all duration-300;
    }

    .rows {
        @apply grid gap-1.5 text-left text-sm;

        div {
            @apply flex items-center justify-between gap-2 border-b border-white/5 pb-1 last:border-b-0 last:pb-0;
        }

        dt {
            @apply text-gray-400;
        }

        dd {
            @apply font-semibold text-gray-100;
        }
    }

    .egg-link {
        @apply text-blurple-light hover:underline;
    }
</style>
