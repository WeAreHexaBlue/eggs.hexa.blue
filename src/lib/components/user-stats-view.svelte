<script lang="ts">
    import { resolve } from "$app/paths";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import type { ComputedAchievement } from "$lib/server/achievements";

    export interface UserStatsData {
        total_eggs: number;
        collected: number;
        collected_secret: number;
        collected_rank: number | null;
        daily_streak?: number;
        daily_best_streak?: number;
        achievements?: ComputedAchievement[];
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
        showLockedAchievements?: boolean;
        secretEggIds?: number[];
    }

    let {
        stats,
        showSecretLinks = false,
        showLockedAchievements = false,
        secretEggIds = []
    }: Props = $props();

    const secretSet = $derived(new Set(secretEggIds));
    const collectionPct = $derived(
        stats.total_eggs > 0
            ? Math.min(100, Math.round((stats.collected / stats.total_eggs) * 100))
            : 0
    );
    const unlockedAchievements = $derived((stats.achievements ?? []).filter((a) => a.unlocked));
    const displayedAchievements = $derived(
        showLockedAchievements ? (stats.achievements ?? []) : unlockedAchievements
    );

    const BUILTIN_ACHIEVEMENT_LABELS: Partial<Record<string, () => string>> = {
        first_egg: () => m["stats.achievements.items.first_egg"](),
        prolific_creator: () => m["stats.achievements.items.prolific_creator"](),
        collector_10: () => m["stats.achievements.items.collector_10"](),
        collector_25: () => m["stats.achievements.items.collector_25"](),
        collector_50: () => m["stats.achievements.items.collector_50"](),
        collector_100: () => m["stats.achievements.items.collector_100"](),
        secret_hunter: () => m["stats.achievements.items.secret_hunter"](),
        heist_master: () => m["stats.achievements.items.heist_master"](),
        eggboard_legend: () => m["stats.achievements.items.eggboard_legend"](),
        polyglot: () => m["stats.achievements.items.polyglot"](),
        champion: () => m["stats.achievements.items.champion"](),
        streak_7: () => m["stats.achievements.items.streak_7"](),
        streak_30: () => m["stats.achievements.items.streak_30"]()
    };

    function achievementLabel(badge: ComputedAchievement): string {
        return BUILTIN_ACHIEVEMENT_LABELS[badge.key]?.() ?? badge.name;
    }

    function canLinkEgg(id: number): boolean {
        return showSecretLinks || !secretSet.has(id);
    }
</script>

<div class="stats-grid">
    <section class="stat-card">
        <h3>{m["stats.collection"]()}</h3>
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
                    {stats.daily_streak ?? 0}d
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
        <h3>{m["stats.creations"]()}</h3>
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
                {#if canLinkEgg(stats.top_collected.id)}
                    <div class="stat-row-link">
                        <dt>{m["stats.top_collected"]()}</dt>
                        <dd>
                            <a
                                href={resolve(
                                    localizedHref(`/eggs/${stats.top_collected.id}`) as "/"
                                )}
                                class="stat-row-anchor"
                            >
                                #{stats.top_collected.id} ({stats.top_collected.count})
                                <span class="chevron" aria-hidden="true">›</span>
                            </a>
                        </dd>
                    </div>
                {:else}
                    <div>
                        <dt>{m["stats.top_collected"]()}</dt>
                        <dd>#{stats.top_collected.id} ({stats.top_collected.count})</dd>
                    </div>
                {/if}
            {/if}
            {#if stats.top_voted}
                {#if canLinkEgg(stats.top_voted.id)}
                    <div class="stat-row-link">
                        <dt>{m["stats.top_voted"]()}</dt>
                        <dd>
                            <a
                                href={resolve(localizedHref(`/eggs/${stats.top_voted.id}`) as "/")}
                                class="stat-row-anchor"
                            >
                                #{stats.top_voted.id} (+{stats.top_voted.score})
                                <span class="chevron" aria-hidden="true">›</span>
                            </a>
                        </dd>
                    </div>
                {:else}
                    <div>
                        <dt>{m["stats.top_voted"]()}</dt>
                        <dd>#{stats.top_voted.id} (+{stats.top_voted.score})</dd>
                    </div>
                {/if}
            {/if}
            {#if stats.top_winner}
                {#if canLinkEgg(stats.top_winner.id)}
                    <div class="stat-row-link">
                        <dt>{m["stats.top_winner"]()}</dt>
                        <dd>
                            <a
                                href={resolve(localizedHref(`/eggs/${stats.top_winner.id}`) as "/")}
                                class="stat-row-anchor"
                            >
                                #{stats.top_winner.id} ({stats.top_winner.count}W)
                                <span class="chevron" aria-hidden="true">›</span>
                            </a>
                        </dd>
                    </div>
                {:else}
                    <div>
                        <dt>{m["stats.top_winner"]()}</dt>
                        <dd>#{stats.top_winner.id} ({stats.top_winner.count}W)</dd>
                    </div>
                {/if}
            {/if}
        </dl>
    </section>

    <section class="stat-card">
        <h3>{m["stats.battles"]()}</h3>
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

{#if displayedAchievements.length > 0}
    <section class="achievements-card">
        <h3>
            {m["stats.achievements.title"]()}
            <span class="muted">
                ({unlockedAchievements.length} / {stats.achievements?.length ?? 0})
            </span>
        </h3>
        <div class="badges-grid">
            {#each displayedAchievements as badge (badge.id)}
                <div
                    class="ach-pill"
                    class:locked={!badge.unlocked}
                    title={badge.description ?? undefined}
                >
                    <span class="ach-emoji" aria-hidden="true">{badge.emoji}</span>
                    <span class="ach-label">{achievementLabel(badge)}</span>
                    {#if !badge.unlocked}
                        <span class="ach-progress"
                            >{badge.progress}/{badge.target}{badge.metric === "collected_pct"
                                ? "%"
                                : ""}</span
                        >
                    {/if}
                </div>
            {/each}
        </div>
    </section>
{/if}

<style lang="postcss">
    @reference "../../base.css";

    .stats-grid {
        @apply grid grid-cols-1 gap-4 lg:grid-cols-3;
    }

    .achievements-card {
        @apply grid gap-3 rounded-2xl border border-white/10 bg-mist-800/90 p-5 shadow-lg;

        h3 {
            @apply text-base font-extrabold text-white;
        }
    }

    .badges-grid {
        @apply flex flex-wrap gap-2;
    }

    .ach-pill {
        @apply inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-400/15 px-3 py-1 text-xs font-bold text-amber-100;

        &.locked {
            @apply border-white/10 bg-black/30 text-gray-400;
        }
    }

    .ach-progress {
        @apply text-xs font-medium text-gray-400;
    }

    .stat-card {
        @apply flex flex-col gap-3 rounded-2xl border border-white/10 bg-mist-800/90 p-5 text-left shadow-lg;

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
        @apply grid gap-1 text-left text-sm;

        div {
            @apply flex items-center justify-between gap-2 border-b border-white/5 pb-1 last:border-b-0 last:pb-0;
        }

        .stat-row-link {
            @apply relative -mx-2 rounded-lg px-2 py-1 transition hover:bg-white/5;

            &:has(.stat-row-anchor:focus-visible) {
                @apply ring-2 ring-white;
            }
        }

        .stat-row-anchor {
            @apply inline-flex items-center gap-1 font-semibold text-gray-100 focus-visible:outline-none;

            &::after {
                content: "";
                position: absolute;
                inset: 0;
            }
        }

        dt {
            @apply text-gray-400;
        }

        dd {
            @apply inline-flex items-center gap-1 font-semibold text-gray-100;
        }
    }

    .chevron {
        @apply text-gray-400;
    }
</style>
