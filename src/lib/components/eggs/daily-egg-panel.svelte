<script lang="ts">
    import { resolve } from "$app/paths";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import type { DailyStatusPayload } from "$lib/server/services/daily";
    import EggCard from "$lib/components/egg-card.svelte";

    interface Props {
        viewerDiscordId: string | null;
        daily: DailyStatusPayload | null;
        dailyCollapsed: boolean;
        dailyCountdown: { ended: boolean; totalSeconds: number; label: string } | null;
        dailyClaiming: boolean;
        dailyRerolling: boolean;
        dailyNotice: string | null;
        dailyError: string | null;
        onToggleCollapse: () => void;
        onSignIn: () => void;
        onClaim: () => void;
        onReroll: () => void;
    }

    let {
        viewerDiscordId,
        daily,
        dailyCollapsed,
        dailyCountdown,
        dailyClaiming,
        dailyRerolling,
        dailyNotice,
        dailyError,
        onToggleCollapse,
        onSignIn,
        onClaim,
        onReroll
    }: Props = $props();
</script>

<section class="tool-panel" class:collapsed={dailyCollapsed}>
    <div class="daily-header-row">
        <div class="tool-title-block">
            <h2>{m["eggs.daily.title"]()}</h2>
            {#if daily}
                <p class="tool-meta">
                    {m["eggs.daily.streak_pill"]({ streak: String(daily.status.streak) })}
                    {#if daily.status.best_streak > daily.status.streak}
                        · {m["eggs.daily.best_pill"]({ best: String(daily.status.best_streak) })}
                    {/if}
                    {#if daily.status.is_supporter}
                        · {m["eggs.daily.freeze_pill"]({
                            remaining: String(daily.status.freezes_remaining),
                            max: String(daily.status.freezes_max)
                        })}
                    {/if}
                    {#if dailyCollapsed && daily.status.claimed_today}
                        · {m["eggs.daily.claimed_pill"]()}
                        {#if dailyCountdown}
                            · {dailyCountdown.label}
                        {/if}
                    {/if}
                </p>
            {/if}
        </div>
        <button
            type="button"
            class="collapse-btn"
            aria-expanded={!dailyCollapsed}
            aria-controls="daily-egg-body"
            onclick={onToggleCollapse}
        >
            <span>{dailyCollapsed ? m["eggs.daily.expand"]() : m["eggs.daily.collapse"]()}</span>
            <span aria-hidden="true">{dailyCollapsed ? "▸" : "▾"}</span>
        </button>
    </div>

    {#if !dailyCollapsed}
        <div id="daily-egg-body" class="daily-body">
            <p class="tool-desc">
                {#if !viewerDiscordId}
                    {m["eggs.daily.signin_desc"]()}
                {:else if daily?.status.is_supporter}
                    {m["eggs.daily.desc_supporter"]()}
                {:else}
                    {m["eggs.daily.desc"]()}
                {/if}
            </p>

            {#if !viewerDiscordId}
                <div class="tool-controls">
                    <button type="button" class="roll-btn" onclick={onSignIn}>
                        {m["app.common.sign_in_cta"]()}
                    </button>
                </div>
            {:else if daily}
                {#if !daily.status.claimed_today}
                    {#if daily.status.next_claim_is_milestone || daily.status.freezes_needed > 0}
                        <div class="roll-banners">
                            {#if daily.status.next_claim_is_milestone}
                                <span class="pill-secret">
                                    {m["eggs.daily.milestone_pill"]({
                                        streak: String(daily.status.next_claim_streak),
                                        chance: String(
                                            Math.round(daily.status.next_claim_secret_chance * 100)
                                        )
                                    })}
                                </span>
                            {/if}
                            {#if daily.status.freezes_needed > 0}
                                <span class="pill-supporter">
                                    {m["eggs.daily.freeze_needed"]({
                                        count: String(daily.status.freezes_needed)
                                    })}
                                </span>
                            {/if}
                        </div>
                    {/if}
                    <div class="tool-controls">
                        <button
                            type="button"
                            class="roll-btn"
                            disabled={dailyClaiming}
                            onclick={onClaim}
                        >
                            {dailyClaiming
                                ? m["eggs.daily.claiming"]()
                                : m["eggs.daily.claim_btn"]()}
                        </button>
                    </div>
                {:else}
                    <div class="daily-claimed-bar">
                        {#if dailyCountdown}
                            <span class="tool-meta">
                                {m["eggs.daily.reset_in"]({ time: dailyCountdown.label })}
                            </span>
                        {/if}
                        {#if daily.status.can_reroll}
                            <button
                                type="button"
                                class="btn-diamond-sm"
                                disabled={dailyRerolling}
                                onclick={onReroll}
                            >
                                {dailyRerolling
                                    ? m["eggs.daily.rerolling"]()
                                    : m["eggs.daily.reroll_btn"]()}
                            </button>
                        {:else if daily.status.is_supporter && daily.status.rerolled_today}
                            <span class="tool-meta">{m["eggs.daily.rerolled_done"]()}</span>
                        {/if}
                    </div>
                    {#if dailyNotice}
                        <p class="daily-notice" role="status">{dailyNotice}</p>
                    {/if}
                    {#if daily.egg}
                        {#key daily.egg.id}
                            <div class="roll-result">
                                <EggCard
                                    egg={daily.egg}
                                    creatorProfile={daily.creator_profile}
                                    canVote={true}
                                    compact={false}
                                />
                            </div>
                        {/key}
                    {:else if daily.egg_redacted === "explicit" && daily.status.daily_egg_id}
                        <div class="daily-redacted">
                            <span>
                                {m["eggs.daily.explicit_hidden"]({
                                    id: String(daily.status.daily_egg_id)
                                })}
                            </span>
                            <a
                                href={resolve(
                                    localizedHref(`/eggs/${daily.status.daily_egg_id}`) as "/"
                                )}
                                class="jump-link"
                            >
                                {m["eggs.daily.view_egg"]({
                                    id: String(daily.status.daily_egg_id)
                                })} →
                            </a>
                        </div>
                    {/if}
                {/if}
            {/if}

            {#if dailyError}
                <p class="error-msg" role="alert">{dailyError}</p>
            {/if}
        </div>
    {/if}
</section>

<style lang="postcss">
    @reference "../../../base.css";

    .tool-panel {
        @apply flex flex-col gap-3 rounded-2xl border border-white/10 bg-mist-800/95 p-4 shadow-xl sm:p-5;

        &.collapsed {
            @apply justify-center;
        }
    }

    .daily-header-row {
        @apply flex flex-wrap items-start justify-between gap-2;
    }

    .tool-title-block {
        @apply grid gap-0.5;

        h2 {
            @apply text-lg font-extrabold text-white;
        }
    }

    .tool-meta {
        @apply text-xs text-gray-400;
    }

    .tool-desc {
        @apply text-xs leading-relaxed text-gray-300;
    }

    .collapse-btn {
        @apply inline-flex cursor-pointer items-center gap-1 rounded-lg border border-white/10 bg-black/30 px-2.5 py-1 text-xs font-semibold text-gray-200 transition hover:border-white/25 hover:text-white;
    }

    .daily-body {
        @apply flex flex-col gap-3;
    }

    .tool-controls {
        @apply flex flex-wrap items-center gap-2;
    }

    .roll-btn {
        @apply inline-flex cursor-pointer items-center justify-center rounded-xl bg-blurple px-4 py-2 text-sm font-bold text-white transition hover:bg-blurple-dark disabled:cursor-wait disabled:opacity-60;
    }

    .btn-diamond-sm {
        @apply inline-flex cursor-pointer items-center justify-center rounded-xl border border-sky-400/50 bg-sky-500/20 px-3 py-1.5 text-xs font-bold text-sky-200 transition hover:bg-sky-500/30 disabled:cursor-wait disabled:opacity-60;
    }

    .roll-banners {
        @apply flex flex-wrap items-center gap-2;
    }

    .pill-secret {
        @apply rounded-full border border-yellow-400/40 bg-yellow-400/15 px-2.5 py-0.5 text-xs font-bold text-yellow-200;
    }

    .pill-supporter {
        @apply rounded-full border border-sky-400/40 bg-sky-400/15 px-2.5 py-0.5 text-xs font-bold text-sky-200;
    }

    .daily-claimed-bar {
        @apply flex flex-wrap items-center justify-between gap-2;
    }

    .daily-notice {
        @apply rounded-xl border border-sky-400/35 bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-200;
    }

    .roll-result {
        @apply grid gap-2 pt-1;
    }

    .daily-redacted {
        @apply flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-400/35 bg-red-500/10 px-3 py-2 text-xs text-red-200;
    }

    .jump-link {
        @apply font-bold text-blurple-light hover:underline;
    }
</style>
