<script lang="ts">
    import { afterNavigate, goto, invalidateAll } from "$app/navigation";
    import { resolve } from "$app/paths";
    import { page } from "$app/state";
    import type { Snapshot } from "./$types";
    import { readApiError } from "$lib/api-error";
    import { signInWithDiscord } from "$lib/auth-client";
    import {
        isPlainPrimaryClick,
        resolveReferrerTarget,
        resolveReturnTarget,
        type BackNavSnapshot
    } from "$lib/back-nav";
    import { stripEggMarkdown } from "$lib/egg-markdown";
    import { localizedHref, ratingLabel } from "$lib/i18n";
    import {
        escapeDiscordMarkdown,
        extractEggEmbedMedia,
        truncateDiscordMarkdown
    } from "$lib/page-head";
    import { m } from "$lib/paraglide/messages";
    import type { SerializedChallenge } from "$lib/server/services/challenges";
    import {
        DEFAULT_EMBED_ACCENT_COLOR,
        formatCountdown,
        isBattleEffectivelyOpen,
        SHOWDOWN_EMBED_ACCENT_COLOR
    } from "$lib/web-app";
    import EggCard from "$lib/components/egg-card.svelte";
    import ExplicitGateModal from "$lib/components/explicit-gate-modal.svelte";
    import PageHead from "$lib/components/page-head.svelte";
    import SupporterBadge from "$lib/components/supporter-badge.svelte";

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
    let rematchEggA = $state("");
    let rematchDuration = $state(10);
    let creatingRematch = $state(false);
    let createdRematch = $state<SerializedChallenge | null>(null);
    let copiedRematch = $state(false);
    let actionError = $state<string | null>(null);

    $effect(() => {
        void battle.id;
        rematchOpen = false;
        createdRematch = null;
        copiedRematch = false;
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

    function challengeUrl(code: string): string {
        return new URL(resolve(localizedHref(`/battles/challenge/${code}`) as "/"), page.url.origin)
            .href;
    }

    async function copyRematchUrl(code: string) {
        try {
            await navigator.clipboard.writeText(challengeUrl(code));
            copiedRematch = true;
            setTimeout(() => {
                copiedRematch = false;
            }, 2000);
        } catch {
            actionError = "Could not copy invite link.";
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

    async function createRematchChallenge(e: Event) {
        e.preventDefault();
        if (creatingRematch) return;
        creatingRematch = true;
        actionError = null;
        try {
            const res = await fetch("/api/v1/battles/challenges", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    egg_a_id: rematchEggA ? Number(rematchEggA) : null,
                    duration_minutes: Number(rematchDuration) || 10,
                    is_nsfw: data.showExplicit
                })
            });
            if (!res.ok) {
                const err = await readApiError(res, "Could not create challenge invite.");
                actionError = err.message;
                return;
            }
            const body = (await res.json()) as { challenge?: SerializedChallenge };
            if (!body.challenge) {
                actionError = "Could not create challenge invite.";
                return;
            }
            createdRematch = body.challenge;
        } catch {
            actionError = "Could not create challenge invite.";
        } finally {
            creatingRematch = false;
        }
    }

    function redactedLabel(reason: string | null | undefined): string {
        if (reason === "secret") return m["app.common.secret_hidden"]();
        if (reason === "pending_scan") return m["app.common.pending_scan"]();
        if (reason === "explicit") return m["explicit.badge"]();
        return m["app.common.deleted_egg"]();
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

    function handleBackClick(e: MouseEvent) {
        if (canHistoryBack && isPlainPrimaryClick(e)) {
            e.preventDefault();
            window.history.back();
        }
    }

    const battleEmbedTitle = $derived(
        hideMeta
            ? m["battles.embed.detail_heading"]({ id: battle.id })
            : isShowdown
              ? m["battles.embed.showdown_heading"]({ id: battle.id })
              : isChallenge
                ? m["battles.embed.challenge_detail_heading"]({ id: battle.id })
                : m["battles.embed.detail_heading"]({ id: battle.id })
    );
    const battleEmbedAccent = $derived(
        hideMeta
            ? DEFAULT_EMBED_ACCENT_COLOR
            : isShowdown
              ? SHOWDOWN_EMBED_ACCENT_COLOR
              : DEFAULT_EMBED_ACCENT_COLOR
    );
    const battleEmbedDescription = $derived.by(() => {
        if (hideMeta) return m["battles.embed.protected_description"]();
        const lines: string[] = [
            m["battles.embed.matchup"]({
                eggA: String(battle.egg_a_id ?? "?"),
                eggB: String(battle.egg_b_id ?? "?"),
                votesA: String(battle.votes_a),
                votesB: String(battle.votes_b)
            })
        ];
        if (isChallenge && data.profiles["user_a"] && data.profiles["user_b"]) {
            lines.push(
                `**${escapeDiscordMarkdown(data.profiles["user_a"].displayName)}** vs **${escapeDiscordMarkdown(data.profiles["user_b"].displayName)}**`
            );
        }
        if (battle.egg_a?.text) {
            lines.push(
                `**#${battle.egg_a.id}:** ${truncateDiscordMarkdown(battle.egg_a.text.replace(/\s+/g, " "), 70)}`
            );
        }
        if (battle.egg_b?.text) {
            lines.push(
                `**#${battle.egg_b.id}:** ${truncateDiscordMarkdown(battle.egg_b.text.replace(/\s+/g, " "), 70)}`
            );
        }
        const statusParts: string[] = [];
        const endMs = Date.parse(battle.ends_at);
        if (battle.status === "OPEN" && Number.isFinite(endMs)) {
            statusParts.push(
                m["battles.embed.status_live"]({ time: `<t:${Math.floor(endMs / 1000)}:R>` })
            );
        } else if (battle.winner_id !== null) {
            statusParts.push(m["battles.embed.status_winner"]({ id: String(battle.winner_id) }));
        } else {
            statusParts.push(m["battles.embed.status_tie"]());
        }
        if (!isShowdown && data.originGuild?.name) {
            statusParts.push(escapeDiscordMarkdown(data.originGuild.name));
        }
        lines.push(`-# ${statusParts.join(" · ")}`);
        return lines.join("\n");
    });
    const battleEmbedImages = $derived(
        hideMeta
            ? []
            : [
                  ...(battle.egg_a
                      ? extractEggEmbedMedia(battle.egg_a, `Egg #${battle.egg_a.id}`).images
                      : []),
                  ...(battle.egg_b
                      ? extractEggEmbedMedia(battle.egg_b, `Egg #${battle.egg_b.id}`).images
                      : [])
              ]
    );
    const battleEmbedPrimaryButton = $derived({
        label: hideMeta
            ? m["battles.embed.open_battle"]()
            : battle.status === "OPEN"
              ? m["battles.embed.vote_now"]()
              : m["battles.embed.view_results"](),
        url: resolve(localizedHref(`/battles/${battle.id}`) as "/")
    });
    const battleEmbedButtons = $derived(
        hideMeta
            ? [{ label: m["battles.title"](), url: resolve(localizedHref("/battles") as "/") }]
            : [
                  ...(battle.egg_a
                      ? [
                            {
                                label: `Egg #${battle.egg_a.id}`,
                                url: resolve(localizedHref(`/eggs/${battle.egg_a.id}`) as "/")
                            }
                        ]
                      : []),
                  ...(battle.egg_b
                      ? [
                            {
                                label: `Egg #${battle.egg_b.id}`,
                                url: resolve(localizedHref(`/eggs/${battle.egg_b.id}`) as "/")
                            }
                        ]
                      : []),
                  { label: m["battles.title"](), url: resolve(localizedHref("/battles") as "/") }
              ]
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
    embedTitle={battleEmbedTitle}
    description={battleEmbedDescription}
    accentColor={battleEmbedAccent}
    images={battleEmbedImages}
    primaryButton={battleEmbedPrimaryButton}
    buttons={battleEmbedButtons}
/>

<ExplicitGateModal open={explicitModalOpen} onClose={() => (explicitModalOpen = false)} />

<main class="shell">
    <div class="crumbs">
        <a href={resolve(backHref as "/")} class="back-link" onclick={handleBackClick}>
            ← {m["back"]()}
        </a>
    </div>

    {#if blockedByExplicit}
        <section class="gate-card">
            <h2>{m["explicit.gate_title"]()}</h2>
            <p>{m["explicit.gate_desc"]()}</p>
            <button type="button" class="btn-danger" onclick={() => (explicitModalOpen = true)}>
                {m["explicit.enable_btn"]()}
            </button>
        </section>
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
            <section class="winner-banner">
                {#if battle.winner_id !== null}
                    <strong>
                        {m["battles.detail.winner_egg"]({
                            id: String(battle.winner_id)
                        })}
                    </strong>
                    {#if data.profiles["winner"]}
                        <span class="muted inline-flex items-center gap-1">
                            — {m["battles.detail.winner_user"]()}:
                            {data.profiles["winner"].displayName}
                            {#if data.profiles["winner"].isSupporter}
                                <SupporterBadge />
                            {/if}
                        </span>
                    {/if}
                {:else}
                    <strong>{m["battles.detail.winner_tie"]()}</strong>
                {/if}

                <div class="winner-actions">
                    {#if battle.stolen_at}
                        <span class="stolen-pill">
                            {data.isWinner
                                ? m["battles.detail.steal_done"]()
                                : m["battles.detail.stolen_badge"]()}
                        </span>
                    {:else if battle.stealable_egg_id !== null && !battle.winner_already_collected && data.isWinner}
                        <button
                            type="button"
                            class="btn-steal"
                            disabled={stealing}
                            onclick={stealEgg}
                        >
                            {m["battles.detail.steal_btn"]()}
                        </button>
                    {/if}
                    {#if data.viewerDiscordId && isChallenge && data.isParticipant}
                        <button
                            type="button"
                            class="btn-primary"
                            onclick={() => (rematchOpen = !rematchOpen)}
                        >
                            {m["battles.detail.rematch_challenge"]()}
                        </button>
                    {:else if data.viewerDiscordId && !isChallenge}
                        <button
                            type="button"
                            class="btn-primary"
                            disabled={startingNew || rematchingSame}
                            onclick={() => startFollowupBattle(false)}
                        >
                            {m["battles.detail.new_battle"]()}
                        </button>
                        {#if !fighterAMissing && !fighterBMissing && battle.egg_a_id && battle.egg_b_id && !hasSecretEgg}
                            <button
                                type="button"
                                class="btn-muted"
                                disabled={startingNew || rematchingSame}
                                onclick={() => startFollowupBattle(true)}
                            >
                                {m["battles.detail.rematch_same"]()}
                            </button>
                        {/if}
                    {/if}
                </div>
            </section>

            {#if rematchOpen && isChallenge && data.isParticipant}
                <form class="rematch-card" onsubmit={createRematchChallenge}>
                    <div class="rematch-grid">
                        <label class="field-label sm:col-span-2">
                            <span>{m["battles.create_challenge.pick_egg"]()}</span>
                            <select bind:value={rematchEggA} class="field-input w-full min-w-0">
                                <option value="">
                                    {m["battles.create_challenge.random_egg"]()}
                                </option>
                                {#each data.rematchPoolEggs as item (item.id)}
                                    <option value={String(item.id)}>
                                        #{item.id} — {(item.text
                                            ? stripEggMarkdown(item.text, {
                                                  utcTimestamps: true
                                              }).slice(0, 60)
                                            : "") || m["app.common.media_egg"]()} ({ratingLabel(
                                            item.rating
                                        )})
                                    </option>
                                {/each}
                            </select>
                        </label>
                        <label class="field-label">
                            <span>{m["battles.start_public.duration"]()}</span>
                            <input
                                type="number"
                                min="1"
                                max="1440"
                                bind:value={rematchDuration}
                                class="field-input"
                            />
                        </label>
                    </div>
                    {#if createdRematch}
                        <div class="invite-ready">
                            <span class="font-bold text-emerald-300">
                                {m["battles.create_challenge.ready"]()}
                            </span>
                            <code class="invite-url">{challengeUrl(createdRematch.code)}</code>
                            <div class="flex flex-wrap justify-center gap-2 sm:justify-start">
                                <button
                                    type="button"
                                    class="btn-muted"
                                    onclick={() => copyRematchUrl(createdRematch!.code)}
                                >
                                    {copiedRematch
                                        ? m["app.common.copied"]()
                                        : m["app.common.copy_link"]()}
                                </button>
                                <a
                                    href={resolve(
                                        localizedHref(
                                            `/battles/challenge/${createdRematch.code}`
                                        ) as "/"
                                    )}
                                    class="btn-primary"
                                >
                                    {m["battles.create_challenge.open_invite"]()} →
                                </a>
                            </div>
                        </div>
                    {/if}
                    <div class="flex flex-wrap justify-center gap-2 sm:justify-end">
                        <button
                            type="button"
                            class="btn-muted"
                            onclick={() => (rematchOpen = false)}
                        >
                            {m["app.common.cancel"]()}
                        </button>
                        <button type="submit" class="btn-primary" disabled={creatingRematch}>
                            {creatingRematch
                                ? m["app.common.loading"]()
                                : m["battles.create_challenge.submit"]()}
                        </button>
                    </div>
                </form>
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
            <div class="contender">
                <div class="contender-head">
                    <h2>{m["battles.detail.fighter_a"]()}</h2>
                    {#if data.profiles["user_a"]}
                        <span class="challenger">
                            {data.profiles["user_a"].displayName}
                            {#if data.profiles["user_a"].isSupporter}
                                <SupporterBadge />
                            {/if}
                        </span>
                    {/if}
                </div>
                {#if battle.egg_a}
                    <EggCard
                        egg={battle.egg_a}
                        creatorProfile={data.profiles["creator_a"] ?? null}
                        canVote={Boolean(data.viewerDiscordId)}
                        compact={false}
                    />
                {:else}
                    <div class="redacted-box">{redactedLabel(battle.egg_a_redacted)}</div>
                {/if}
                {#if isEffectivelyOpen && !fighterAMissing && !fighterBMissing}
                    {#if data.viewerDiscordId}
                        <button
                            type="button"
                            class="vote-choice"
                            class:selected={battle.my_vote === 0}
                            disabled={voting}
                            onclick={() => vote(0)}
                        >
                            {battle.my_vote === 0 ? "✓ " : ""}{m["battles.detail.vote_a"]()}
                            ({battle.votes_a})
                        </button>
                    {:else}
                        <button type="button" class="btn-muted" onclick={signInHere}>
                            {m["app.common.sign_in_cta"]()}
                        </button>
                    {/if}
                {/if}
            </div>

            <div class="contender">
                <div class="contender-head">
                    <h2>{m["battles.detail.fighter_b"]()}</h2>
                    {#if data.profiles["user_b"]}
                        <span class="challenger">
                            {data.profiles["user_b"].displayName}
                            {#if data.profiles["user_b"].isSupporter}
                                <SupporterBadge />
                            {/if}
                        </span>
                    {/if}
                </div>
                {#if battle.egg_b}
                    <EggCard
                        egg={battle.egg_b}
                        creatorProfile={data.profiles["creator_b"] ?? null}
                        canVote={Boolean(data.viewerDiscordId)}
                        compact={false}
                    />
                {:else}
                    <div class="redacted-box">{redactedLabel(battle.egg_b_redacted)}</div>
                {/if}
                {#if isEffectivelyOpen && !fighterAMissing && !fighterBMissing}
                    {#if data.viewerDiscordId}
                        <button
                            type="button"
                            class="vote-choice b"
                            class:selected={battle.my_vote === 1}
                            disabled={voting}
                            onclick={() => vote(1)}
                        >
                            {battle.my_vote === 1 ? "✓ " : ""}{m["battles.detail.vote_b"]()}
                            ({battle.votes_b})
                        </button>
                    {:else}
                        <button type="button" class="btn-muted" onclick={signInHere}>
                            {m["app.common.sign_in_cta"]()}
                        </button>
                    {/if}
                {/if}
            </div>
        </div>
    {/if}
</main>

<style lang="postcss">
    @reference "../../../base.css";

    .shell {
        @apply mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 pb-16 text-left;
    }

    .crumbs {
        @apply text-left;
    }

    .back-link {
        @apply text-sm font-semibold text-gray-300 hover:text-white hover:underline;
    }

    .gate-card {
        @apply grid justify-items-start gap-3 rounded-2xl border border-red-400/40 bg-mist-800 p-6 text-left;

        h2 {
            @apply text-xl font-bold text-white;
        }
        p {
            @apply text-sm text-gray-300;
        }
    }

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

    .winner-banner {
        @apply flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-yellow-400/40 bg-yellow-500/15 p-4 text-left text-white;
    }

    .finalizing-banner {
        @apply flex items-center rounded-2xl border border-white/15 bg-mist-800/80 px-4 py-3 text-sm font-semibold text-gray-200;
    }

    .muted {
        @apply text-sm text-gray-200;
    }

    .stolen-pill {
        @apply rounded-full bg-purple-500/25 px-3 py-1 text-xs font-bold text-purple-200;
    }

    .btn-steal {
        @apply cursor-pointer rounded-xl bg-purple-600 px-4 py-2 text-sm font-bold text-white hover:bg-purple-500 disabled:opacity-60;
    }

    .winner-actions {
        @apply flex flex-wrap items-center gap-2;
    }

    .btn-primary {
        @apply cursor-pointer rounded-xl bg-blurple px-4 py-2 text-sm font-bold text-white hover:bg-blurple-dark disabled:opacity-60;
    }

    .rematch-card {
        @apply grid gap-3 rounded-2xl border border-white/15 bg-mist-800/95 p-5 shadow-xl;
    }

    .rematch-grid {
        @apply grid gap-3 sm:grid-cols-3;
    }

    .field-label {
        @apply grid gap-1 text-left text-xs font-semibold text-gray-300;
    }

    .field-input {
        @apply rounded-xl border border-white/15 bg-black/45 px-3 py-2 text-sm text-white focus:border-blurple-light focus:outline-none;
    }

    .invite-ready {
        @apply grid justify-items-center gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/10 p-3 text-sm sm:justify-items-stretch;
    }

    .invite-url {
        @apply max-w-full overflow-x-auto rounded-lg bg-black/45 px-2.5 py-1.5 text-xs text-gray-200;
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

    .contender {
        @apply flex flex-col gap-3;
    }

    .contender-head {
        @apply flex flex-wrap items-center justify-between gap-2;

        h2 {
            @apply text-lg font-extrabold text-white;
        }
    }

    .challenger {
        @apply inline-flex items-center gap-1 rounded-full bg-blurple/25 px-3 py-0.5 text-xs font-bold text-blurple-light;
    }

    .vote-choice {
        @apply cursor-pointer rounded-xl border border-blurple-light/40 bg-blurple px-4 py-3 text-sm font-extrabold text-white transition hover:bg-blurple-dark disabled:opacity-60;

        &.b {
            @apply border-rose-400/40 bg-rose-600 hover:bg-rose-500;
        }

        &.selected {
            @apply ring-2 ring-white;
        }
    }

    .btn-muted {
        @apply cursor-pointer rounded-xl bg-mist-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-mist-600;
    }

    .btn-danger {
        @apply cursor-pointer rounded-xl bg-red-600 px-4 py-2 text-sm font-bold text-white hover:bg-red-500;
    }

    .error-msg {
        @apply text-sm font-semibold text-red-300;
    }

    .redacted-box {
        @apply flex min-h-40 items-center justify-center rounded-2xl border border-white/10 bg-mist-800/80 p-6 text-center text-sm font-semibold text-gray-300;
    }
</style>
