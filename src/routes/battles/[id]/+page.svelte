<script lang="ts">
    import { afterNavigate, goto, invalidateAll } from "$app/navigation";
    import { resolve } from "$app/paths";
    import { page } from "$app/state";
    import type { Snapshot } from "./$types";
    import { readApiError } from "$lib/api-error";
    import { signInWithDiscord } from "$lib/auth-client";
    import {
        resolveReferrerTarget,
        resolveReturnTarget,
        type BackNavSnapshot
    } from "$lib/back-nav";
    import { buildBattleHeadProps } from "$lib/battle-head";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import { formatCountdown, isBattleEffectivelyOpen } from "$lib/web-app";
    import BackLink from "$lib/components/back-link.svelte";
    import BattleResultBanner from "$lib/components/battles/battle-result-banner.svelte";
    import ChallengeForm from "$lib/components/battles/challenge-form.svelte";
    import ContenderCard from "$lib/components/battles/contender-card.svelte";
    import ExplicitGateCard from "$lib/components/explicit-gate-card.svelte";
    import ExplicitGateModal from "$lib/components/explicit-gate-modal.svelte";
    import PageHead from "$lib/components/page-head.svelte";

    let { data } = $props();

    const battle = $derived(data.battle);
    const hasExplicitEgg = $derived(
        data.blockedByExplicit ||
            battle.egg_a?.rating === "EXPLICIT" ||
            battle.egg_b?.rating === "EXPLICIT" ||
            battle.egg_a_redacted === "explicit" ||
            battle.egg_b_redacted === "explicit"
    );
    const hasSecretEgg = $derived(
        Boolean(
            battle.egg_a?.secret ||
            battle.egg_b?.secret ||
            battle.egg_a_redacted === "secret" ||
            battle.egg_b_redacted === "secret"
        )
    );
    const hideMeta = $derived(
        hasExplicitEgg ||
            hasSecretEgg ||
            battle.egg_a_redacted === "pending_scan" ||
            battle.egg_b_redacted === "pending_scan"
    );
    const blockedByExplicit = $derived(data.blockedByExplicit);
    const isChallenge = $derived(data.isChallenge);
    const isShowdown = $derived(Boolean(battle.showdown_date));
    const fighterAMissing = $derived(!battle.egg_a && !battle.egg_a_redacted);
    const fighterBMissing = $derived(!battle.egg_b && !battle.egg_b_redacted);

    let explicitModalOpen = $state(false);
    let nowMs = $state(Date.now());
    let voting = $state(false);
    let stealing = $state(false);
    let startingNew = $state(false);
    let rematchingSame = $state(false);
    let rematchOpen = $state(false);
    let actionError = $state<string | null>(null);

    $effect(() => {
        void battle.id;
        rematchOpen = false;
        actionError = null;
    });

    const isEffectivelyOpen = $derived(
        isBattleEffectivelyOpen(battle.status, battle.ends_at, nowMs)
    );
    const isWebBattle = $derived(!battle.guild_id && !battle.message_id);

    $effect(() => {
        void battle.id;
        if (battle.status !== "OPEN") {
            return;
        }
        const endMs = new Date(battle.ends_at).getTime();
        const retryDelayMs = isWebBattle ? 2000 : 5000;
        const maxRetries = isWebBattle ? 8 : 16;
        let cancelled = false;
        let inFlight = false;
        let retryCount = 0;
        let lastReloadAt = 0;

        function tick() {
            const now = Date.now();
            nowMs = now;
            if (
                Number.isFinite(endMs) &&
                now > endMs + 400 &&
                !inFlight &&
                retryCount < maxRetries &&
                (lastReloadAt === 0 || now - lastReloadAt >= retryDelayMs)
            ) {
                inFlight = true;
                lastReloadAt = now;
                retryCount += 1;
                void invalidateAll().finally(() => {
                    if (!cancelled) inFlight = false;
                });
            }
        }

        tick();
        const timer = setInterval(tick, 1000);
        return () => {
            cancelled = true;
            clearInterval(timer);
        };
    });

    const countdown = $derived(formatCountdown(battle.ends_at, nowMs));
    const totalVotes = $derived(battle.votes_a + battle.votes_b);
    const pctA = $derived(totalVotes > 0 ? Math.round((battle.votes_a / totalVotes) * 100) : 50);

    async function vote(choice: 0 | 1) {
        if (!data.viewerDiscordId || voting || !isEffectivelyOpen) return;
        voting = true;
        actionError = null;
        try {
            const res = await fetch(`/api/v1/battles/${battle.id}/vote`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ choice })
            });
            if (!res.ok) {
                const err = await readApiError(res, "Could not cast vote.");
                actionError = err.message;
                if (res.status === 409) {
                    nowMs = Date.now();
                    void invalidateAll();
                }
                return;
            }
            await invalidateAll();
        } catch {
            actionError = "Could not cast vote.";
        } finally {
            voting = false;
        }
    }

    async function stealEgg() {
        if (stealing) return;
        stealing = true;
        actionError = null;
        try {
            const res = await fetch(`/api/v1/battles/${battle.id}/steal`, { method: "POST" });
            if (!res.ok) {
                const err = await readApiError(res, "Could not claim stolen Egg.");
                actionError = err.message;
                return;
            }
            await invalidateAll();
        } catch {
            actionError = "Could not claim stolen Egg.";
        } finally {
            stealing = false;
        }
    }

    async function startFollowupBattle(sameEggs: boolean) {
        if (startingNew || rematchingSame) return;
        if (sameEggs) rematchingSame = true;
        else startingNew = true;
        actionError = null;
        try {
            const payload: Record<string, unknown> = {
                is_nsfw: data.showExplicit && hasExplicitEgg
            };
            if (sameEggs) {
                payload.egg_a_id = battle.egg_a_id;
                payload.egg_b_id = battle.egg_b_id;
            }
            const res = await fetch("/api/v1/battles", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });
            if (!res.ok) {
                const err = await readApiError(res, "Could not start battle.");
                actionError = err.message;
                return;
            }
            const body = (await res.json()) as { battle?: { id: string } };
            if (!body.battle) {
                actionError = "Could not start battle.";
                return;
            }
            await goto(resolve(localizedHref(`/battles/${body.battle.id}`) as "/"));
        } catch {
            actionError = "Could not start battle.";
        } finally {
            startingNew = false;
            rematchingSame = false;
        }
    }

    async function signInHere() {
        await signInWithDiscord(`${page.url.pathname}${page.url.search}`);
    }

    let returnTarget = $state<string | null>(null);
    let canHistoryBack = $state(false);
    const backHref = $derived(returnTarget ?? localizedHref("/battles"));

    export const snapshot: Snapshot<BackNavSnapshot> = {
        capture: () => ({ href: returnTarget, canHistoryBack }),
        restore: (value) => {
            returnTarget = value.href;
            canHistoryBack = value.canHistoryBack;
        }
    };

    afterNavigate((nav) => {
        const target = resolveReturnTarget({
            type: nav.type,
            fromUrl: nav.from?.url ?? null,
            toUrl: nav.to?.url ?? null
        });
        if (target) {
            returnTarget = target;
            canHistoryBack = true;
        } else if (
            nav.type === "enter" &&
            returnTarget === null &&
            nav.to?.url &&
            typeof document !== "undefined"
        ) {
            const refTarget = resolveReferrerTarget(document.referrer, nav.to.url);
            if (refTarget) {
                returnTarget = refTarget;
                canHistoryBack = false;
            }
        }
    });

    const headProps = $derived(
        buildBattleHeadProps({
            battle,
            hideMeta,
            isShowdown,
            isChallenge,
            originGuildName: data.originGuild?.name ?? null,
            userAProfile: data.profiles["user_a"] ?? null,
            userBProfile: data.profiles["user_b"] ?? null
        })
    );
</script>

<svelte:head>
    <title>{m["battles.detail.title"]({ id: battle.id })}</title>
    {#if hideMeta}
        <meta name="robots" content="noindex, nofollow" />
    {/if}
</svelte:head>

<PageHead
    title={m["battles.detail.title"]({ id: battle.id })}
    embedTitle={headProps.embedTitle}
    description={headProps.description}
    accentColor={headProps.accentColor}
    images={headProps.images}
    primaryButton={headProps.primaryButton}
    buttons={headProps.buttons}
/>

<ExplicitGateModal open={explicitModalOpen} onClose={() => (explicitModalOpen = false)} />

<main class="shell">
    <BackLink href={backHref} {canHistoryBack} />

    {#if blockedByExplicit}
        <ExplicitGateCard onEnable={() => (explicitModalOpen = true)} />
    {:else}
        <section class="arena-head">
            <div class="badges">
                <h1>Battle #{battle.id}</h1>
                {#if isShowdown}
                    <span class="showdown-pill">{m["battles.type.showdown"]()}</span>
                {:else}
                    {#if isChallenge}
                        <span class="meta-pill">{m["battles.type.challenge"]()}</span>
                    {/if}
                    <span class="guild-meta">
                        {data.originGuild ? data.originGuild.name : m["app.common.web"]()}
                    </span>
                {/if}
            </div>

            <div class="timer-box">
                {#if isEffectivelyOpen}
                    <span class="live-dot" aria-hidden="true"></span>
                    <span>{m["battles.countdown.ends_in"]()}</span>
                    <strong>{countdown.label}</strong>
                {:else}
                    <strong>{m["battles.countdown.ended"]()}</strong>
                {/if}
            </div>
        </section>

        {#if battle.status === "FINISHED"}
            <BattleResultBanner
                {battle}
                winnerProfile={data.profiles["winner"] ?? null}
                viewerDiscordId={data.viewerDiscordId}
                isWinner={data.isWinner}
                {isChallenge}
                isParticipant={data.isParticipant}
                {hasSecretEgg}
                {fighterAMissing}
                {fighterBMissing}
                {stealing}
                {startingNew}
                {rematchingSame}
                onSteal={stealEgg}
                onToggleRematch={() => (rematchOpen = !rematchOpen)}
                onStartFollowup={startFollowupBattle}
            />

            {#if rematchOpen && isChallenge && data.isParticipant}
                <ChallengeForm
                    poolEggs={data.rematchPoolEggs}
                    showExplicit={data.showExplicit}
                    showHeading={false}
                    onClose={() => (rematchOpen = false)}
                />
            {/if}
        {:else if !isEffectivelyOpen}
            <section class="finalizing-banner" role="status" aria-live="polite">
                <span>{m["battles.detail.finalizing"]()}</span>
            </section>
        {/if}

        <div class="score-bar">
            <div class="score-labels">
                <span>Egg #{battle.egg_a_id ?? "?"}: {battle.votes_a}</span>
                <span>Egg #{battle.egg_b_id ?? "?"}: {battle.votes_b}</span>
            </div>
            <div class="bar-track" aria-hidden="true">
                <div class="bar-fill" style:width={`${pctA}%`}></div>
            </div>
        </div>

        {#if actionError}
            <p class="error-msg" role="alert">{actionError}</p>
        {/if}

        <div class="arena-grid">
            <ContenderCard
                heading={m["battles.detail.fighter_a"]()}
                challengerProfile={data.profiles["user_a"] ?? null}
                egg={battle.egg_a}
                redactedReason={battle.egg_a_redacted}
                creatorProfile={data.profiles["creator_a"] ?? null}
                viewerDiscordId={data.viewerDiscordId}
                showVoteButton={isEffectivelyOpen && !fighterAMissing && !fighterBMissing}
                voteLabel={m["battles.detail.vote_a"]()}
                votes={battle.votes_a}
                selected={battle.my_vote === 0}
                {voting}
                variant="a"
                onVote={() => vote(0)}
                onSignIn={signInHere}
            />

            <ContenderCard
                heading={m["battles.detail.fighter_b"]()}
                challengerProfile={data.profiles["user_b"] ?? null}
                egg={battle.egg_b}
                redactedReason={battle.egg_b_redacted}
                creatorProfile={data.profiles["creator_b"] ?? null}
                viewerDiscordId={data.viewerDiscordId}
                showVoteButton={isEffectivelyOpen && !fighterAMissing && !fighterBMissing}
                voteLabel={m["battles.detail.vote_b"]()}
                votes={battle.votes_b}
                selected={battle.my_vote === 1}
                {voting}
                variant="b"
                onVote={() => vote(1)}
                onSignIn={signInHere}
            />
        </div>
    {/if}
</main>

<style lang="postcss">
    @reference "../../../base.css";

    .arena-head {
        @apply flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-mist-800/90 p-5;

        h1 {
            @apply text-2xl font-extrabold text-white sm:text-3xl;
        }
    }

    .badges {
        @apply flex flex-wrap items-center gap-2;
    }

    .meta-pill {
        @apply rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-gray-200;
    }

    .guild-meta {
        @apply text-xs font-medium text-gray-400;
    }

    .showdown-pill {
        @apply rounded-full border border-amber-400/40 bg-amber-400/15 px-3 py-1 text-xs font-bold text-amber-200;
    }

    .timer-box {
        @apply flex items-center gap-2 rounded-xl bg-black/40 px-4 py-2 font-mono text-sm text-gray-200;
    }

    .live-dot {
        @apply size-2 rounded-full bg-emerald-400;
    }

    .finalizing-banner {
        @apply flex items-center rounded-2xl border border-white/15 bg-mist-800/80 px-4 py-3 text-sm font-semibold text-gray-200;
    }

    .score-bar {
        @apply grid gap-1.5 rounded-xl border border-white/10 bg-mist-800/80 p-3;
    }

    .score-labels {
        @apply flex items-center justify-between text-xs font-bold text-gray-200;
    }

    .bar-track {
        @apply h-3 w-full overflow-hidden rounded-full bg-rose-500/60;
    }

    .bar-fill {
        @apply h-full bg-blurple transition-all duration-300;
    }

    .arena-grid {
        @apply grid grid-cols-1 gap-5 lg:grid-cols-2;
    }
</style>
