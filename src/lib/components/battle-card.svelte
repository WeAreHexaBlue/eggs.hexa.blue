<script lang="ts">
    import { resolve } from "$app/paths";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import type { SerializedBattle } from "$lib/server/services/battles";
    import type { WebGuildSummary, WebUserProfile } from "$lib/server/web-profiles";
    import { formatCountdown, isBattleEffectivelyOpen } from "$lib/web-app";
    import EggMarkdown from "$lib/components/egg-markdown.svelte";
    import SupporterBadge from "$lib/components/supporter-badge.svelte";

    interface Props {
        battle: SerializedBattle;
        profiles?: Record<string, WebUserProfile>;
        guilds?: Record<string, WebGuildSummary>;
    }

    let { battle, profiles = {}, guilds = {} }: Props = $props();

    const userAProfile = $derived(
        profiles[`battle:${battle.id}:a`] ??
            (battle.user_a_id ? profiles[battle.user_a_id] : null) ??
            null
    );
    const userBProfile = $derived(
        profiles[`battle:${battle.id}:b`] ??
            (battle.user_b_id ? profiles[battle.user_b_id] : null) ??
            null
    );
    const userALabel = $derived(userAProfile?.displayName ?? m["app.common.private_user"]());
    const userBLabel = $derived(userBProfile?.displayName ?? m["app.common.private_user"]());
    const showUserA = $derived(Boolean(battle.user_a_id || profiles[`battle:${battle.id}:a`]));
    const showUserB = $derived(Boolean(battle.user_b_id || profiles[`battle:${battle.id}:b`]));

    let nowMs = $state(Date.now());

    $effect(() => {
        if (battle.status !== "OPEN") return;
        const endMs = new Date(battle.ends_at).getTime();
        const initialNow = Date.now();
        nowMs = initialNow;
        if (!Number.isFinite(endMs) || initialNow >= endMs) return;
        const timer = setInterval(() => {
            const now = Date.now();
            nowMs = now;
            if (now >= endMs) {
                clearInterval(timer);
            }
        }, 1000);
        return () => clearInterval(timer);
    });

    const countdown = $derived(formatCountdown(battle.ends_at, nowMs));
    const isEffectivelyOpen = $derived(
        isBattleEffectivelyOpen(battle.status, battle.ends_at, nowMs)
    );
    const isChallenge = $derived(showUserA && showUserB);
    const isShowdown = $derived(Boolean(battle.showdown_date));
    const totalVotes = $derived(battle.votes_a + battle.votes_b);
    const pctA = $derived(totalVotes > 0 ? Math.round((battle.votes_a / totalVotes) * 100) : 50);
    const guildName = $derived(
        battle.guild_id
            ? (guilds[battle.guild_id]?.name ?? `Server #${battle.guild_id.slice(-4)}`)
            : m["app.common.web"]()
    );
</script>

<a href={resolve(localizedHref(`/battles/${battle.id}`) as "/")} class="battle-card">
    <div class="top-row">
        <div class="badges">
            <span class="status-pill" class:open={isEffectivelyOpen}>
                {isEffectivelyOpen ? m["battles.status.open"]() : m["battles.status.finished"]()}
            </span>
            {#if isShowdown}
                <span class="showdown-pill">🌐 {m["battles.type.showdown"]()}</span>
            {:else}
                <span class="meta-pill">
                    {isChallenge
                        ? `⚔️ ${m["battles.type.challenge"]()}`
                        : `🎲 ${m["battles.type.public"]()}`}
                </span>
                <span class="meta-pill">{guildName}</span>
            {/if}
            {#if battle.stolen_at}
                <span class="stolen-pill">🏴 {m["battles.detail.stolen_badge"]()}</span>
            {/if}
        </div>
        <span class="timer">
            {#if isEffectivelyOpen}
                ⏳ {countdown.label}
            {:else}
                🏁 {m["battles.countdown.ended"]()}
            {/if}
        </span>
    </div>

    <div class="matchup">
        <div
            class="fighter"
            class:winner={battle.winner_id !== null && battle.winner_id === battle.egg_a_id}
        >
            <div class="fighter-head">
                <span class="fighter-id">
                    Egg #{battle.egg_a_id ?? "?"}
                    {#if battle.winner_id !== null && battle.winner_id === battle.egg_a_id}
                        🏆
                    {/if}
                </span>
                <span class="votes">{battle.votes_a}</span>
            </div>
            {#if showUserA}
                <p class="challenger">
                    <span class="truncate">{userALabel}</span>
                    {#if userAProfile?.isSupporter}
                        <SupporterBadge />
                    {/if}
                </p>
            {/if}
            <p class="snippet">
                {#if battle.egg_a_redacted === "secret"}
                    ⭐ {m["app.common.secret_hidden"]()}
                {:else if battle.egg_a_redacted === "pending_scan"}
                    🛡️ {m["app.common.pending_scan"]()}
                {:else if battle.egg_a_redacted === "explicit"}
                    🌶️ {m["explicit.badge"]()}
                {:else if !battle.egg_a}
                    {m["app.common.deleted_egg"]()}
                {:else if battle.egg_a.text}
                    <EggMarkdown text={battle.egg_a.text} inlineOnly interactive={false} />
                {:else}
                    {m["app.common.media_egg"]()}
                {/if}
            </p>
        </div>

        <span class="vs">VS</span>

        <div
            class="fighter"
            class:winner={battle.winner_id !== null && battle.winner_id === battle.egg_b_id}
        >
            <div class="fighter-head">
                <span class="fighter-id">
                    Egg #{battle.egg_b_id ?? "?"}
                    {#if battle.winner_id !== null && battle.winner_id === battle.egg_b_id}
                        🏆
                    {/if}
                </span>
                <span class="votes">{battle.votes_b}</span>
            </div>
            {#if showUserB}
                <p class="challenger">
                    <span class="truncate">{userBLabel}</span>
                    {#if userBProfile?.isSupporter}
                        <SupporterBadge />
                    {/if}
                </p>
            {/if}
            <p class="snippet">
                {#if battle.egg_b_redacted === "secret"}
                    ⭐ {m["app.common.secret_hidden"]()}
                {:else if battle.egg_b_redacted === "pending_scan"}
                    🛡️ {m["app.common.pending_scan"]()}
                {:else if battle.egg_b_redacted === "explicit"}
                    🌶️ {m["explicit.badge"]()}
                {:else if !battle.egg_b}
                    {m["app.common.deleted_egg"]()}
                {:else if battle.egg_b.text}
                    <EggMarkdown text={battle.egg_b.text} inlineOnly interactive={false} />
                {:else}
                    {m["app.common.media_egg"]()}
                {/if}
            </p>
        </div>
    </div>

    <div class="bar-track" aria-hidden="true">
        <div class="bar-fill" style:width={`${pctA}%`}></div>
    </div>
</a>

<style lang="postcss">
    @reference "../../base.css";

    .battle-card {
        @apply flex flex-col gap-3 rounded-2xl border border-white/10 bg-mist-800/90 p-4 text-left shadow-lg transition hover:border-blurple-light/60;
    }

    .top-row {
        @apply flex flex-col items-center gap-2 sm:flex-row sm:flex-wrap sm:justify-between;
    }

    .badges {
        @apply flex flex-wrap items-center justify-center gap-1.5 sm:justify-start;
    }

    .status-pill {
        @apply rounded-full bg-gray-500/25 px-2.5 py-0.5 text-xs font-bold text-gray-200;

        &.open {
            @apply bg-emerald-500/25 text-emerald-300;
        }
    }

    .meta-pill {
        @apply rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-semibold text-gray-300;
    }

    .showdown-pill {
        @apply rounded-full border border-amber-400/40 bg-amber-400/15 px-2.5 py-0.5 text-xs font-bold text-amber-200;
    }

    .stolen-pill {
        @apply rounded-full bg-purple-500/25 px-2.5 py-0.5 text-xs font-semibold text-purple-200;
    }

    .timer {
        @apply font-mono text-xs font-bold text-gray-200;
    }

    .matchup {
        @apply grid grid-cols-[1fr_auto_1fr] items-stretch gap-2 sm:gap-3;
    }

    .fighter {
        @apply flex min-w-0 flex-col gap-1 rounded-xl border border-white/10 bg-black/30 p-3;

        &.winner {
            @apply border-yellow-400/50 bg-yellow-500/10;
        }
    }

    .fighter-head {
        @apply flex items-center justify-between gap-2;
    }

    .fighter-id {
        @apply text-sm font-extrabold text-white;
    }

    .votes {
        @apply rounded-md bg-white/10 px-1.5 py-0.5 font-mono text-xs font-bold text-white;
    }

    .challenger {
        @apply inline-flex min-w-0 items-center gap-1 text-xs font-semibold text-blurple-light;
    }

    .snippet {
        @apply line-clamp-2 text-xs text-gray-300;
    }

    .vs {
        @apply self-center text-xs font-black tracking-wider text-gray-400;
    }

    .bar-track {
        @apply h-2 w-full overflow-hidden rounded-full bg-rose-500/50;
    }

    .bar-fill {
        @apply h-full bg-blurple transition-all duration-300;
    }
</style>
