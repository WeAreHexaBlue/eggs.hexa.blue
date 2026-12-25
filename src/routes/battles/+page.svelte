<script lang="ts">
    import { onMount } from "svelte";
    import { afterNavigate, goto, invalidate, invalidateAll } from "$app/navigation";
    import { resolve } from "$app/paths";
    import { page } from "$app/state";
    import { readApiError } from "$lib/api-error";
    import { authClient } from "$lib/auth-client";
    import { hasPlayingVideo, startAutoRefresh, type AutoRefreshHandle } from "$lib/auto-refresh";
    import { localizedHref, ratingLabel } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import type { SerializedChallenge } from "$lib/server/services/challenges";
    import { stripEggMarkdown } from "$lib/egg-markdown";
    import { DISCORD_DISCOVERY_URL, setExplicitCookie } from "$lib/web-app";
    import banner from "$lib/assets/banner.png";
    import BattleCard from "$lib/components/battle-card.svelte";
    import EggMarkdown from "$lib/components/egg-markdown.svelte";
    import ExplicitGateModal from "$lib/components/explicit-gate-modal.svelte";
    import PageHead from "$lib/components/page-head.svelte";
    import SupporterBadge from "$lib/components/supporter-badge.svelte";

    let { data } = $props();

    let explicitModalOpen = $state(false);

    // Start public battle state
    let publicOpen = $state(false);
    let eggAInput = $state("");
    let eggBInput = $state("");
    let battleTag = $state("");
    let durationMinutes = $state(10);
    let allowExplicitBattle = $state(false);
    let startingPublic = $state(false);
    let publicError = $state<string | null>(null);

    // Track prefillEggA / prefillTag cleanly if present on navigation
    let appliedPrefill = $state("");
    let appliedPrefillTag = $state("");
    $effect(() => {
        if (data.prefillEggA && data.prefillEggA !== appliedPrefill) {
            appliedPrefill = data.prefillEggA;
            eggAInput = data.prefillEggA;
            publicOpen = true;
        }
        if (data.prefillTag && data.prefillTag !== appliedPrefillTag) {
            appliedPrefillTag = data.prefillTag;
            battleTag = data.prefillTag;
            publicOpen = true;
        }
    });

    // Create challenge invite state
    let challengeOpen = $state(false);
    let challengeEggA = $state("");
    let challengeDuration = $state(10);
    let creatingChallenge = $state(false);
    let cancellingCode = $state<string | null>(null);
    let challengeError = $state<string | null>(null);
    let createdChallenge = $state<SerializedChallenge | null>(null);
    let copiedCode = $state<string | null>(null);

    let refresher: AutoRefreshHandle | null = null;

    onMount(() => {
        refresher = startAutoRefresh({
            intervalMs: 20_000,
            minVisibilityGapMs: 10_000,
            shouldPause: () =>
                explicitModalOpen ||
                publicOpen ||
                challengeOpen ||
                startingPublic ||
                creatingChallenge ||
                Boolean(cancellingCode) ||
                (data.tab === "challenges" && !data.viewerDiscordId) ||
                hasPlayingVideo(),
            refresh: () => invalidate("app:battles")
        });
        return () => {
            refresher?.stop();
            refresher = null;
        };
    });

    afterNavigate(() => {
        refresher?.reset();
    });

    function challengeUrl(code: string): string {
        return new URL(resolve(localizedHref(`/battles/challenge/${code}`) as "/"), page.url.origin)
            .href;
    }

    async function copyInvite(code: string) {
        try {
            await navigator.clipboard.writeText(challengeUrl(code));
            copiedCode = code;
            setTimeout(() => {
                if (copiedCode === code) copiedCode = null;
            }, 2000);
        } catch {
            challengeError = "Could not copy invite link.";
        }
    }

    async function toggleExplicit() {
        if (data.showExplicit) {
            setExplicitCookie(false);
            await invalidateAll();
        } else {
            explicitModalOpen = true;
        }
    }

    async function startPublicBattle(e: Event) {
        e.preventDefault();
        if (startingPublic) return;
        startingPublic = true;
        publicError = null;
        try {
            const rawA = String(eggAInput ?? "").trim();
            const rawB = String(eggBInput ?? "").trim();
            const payload: Record<string, unknown> = {
                duration_minutes: Number(durationMinutes) || 10,
                is_nsfw: data.showExplicit && allowExplicitBattle
            };
            if (rawA) payload.egg_a_id = Number(rawA);
            if (rawB) payload.egg_b_id = Number(rawB);
            if (battleTag.trim()) payload.tag = battleTag.trim();

            const res = await fetch("/api/v1/battles", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });
            if (!res.ok) {
                const err = await readApiError(res, "Could not start battle.");
                publicError = err.message;
                return;
            }
            const body = (await res.json()) as { battle?: { id: string } };
            if (!body.battle) {
                publicError = "Could not start battle.";
                return;
            }
            await goto(resolve(localizedHref(`/battles/${body.battle.id}`) as "/"));
        } catch {
            publicError = "Could not start battle.";
        } finally {
            startingPublic = false;
        }
    }

    async function createChallenge(e: Event) {
        e.preventDefault();
        if (creatingChallenge) return;
        creatingChallenge = true;
        challengeError = null;
        try {
            const res = await fetch("/api/v1/battles/challenges", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    egg_a_id: challengeEggA ? Number(challengeEggA) : null,
                    duration_minutes: Number(challengeDuration) || 10,
                    is_nsfw: data.showExplicit
                })
            });
            if (!res.ok) {
                const err = await readApiError(res, "Could not create challenge invite.");
                challengeError = err.message;
                return;
            }
            const body = (await res.json()) as {
                challenge?: SerializedChallenge;
            };
            if (!body.challenge) {
                challengeError = "Could not create challenge invite.";
                return;
            }
            createdChallenge = body.challenge;
            if (data.tab === "challenges") {
                await invalidateAll();
            }
        } catch {
            challengeError = "Could not create challenge invite.";
        } finally {
            creatingChallenge = false;
        }
    }

    async function cancelChallenge(code: string) {
        if (cancellingCode) return;
        cancellingCode = code;
        challengeError = null;
        try {
            const res = await fetch(`/api/v1/battles/challenges/${code}`, { method: "DELETE" });
            if (!res.ok) {
                const err = await readApiError(res, "Could not cancel challenge invite.");
                challengeError = err.message;
                return;
            }
            await invalidateAll();
        } catch {
            challengeError = "Could not cancel challenge invite.";
        } finally {
            cancellingCode = null;
        }
    }

    async function signInHere() {
        await authClient.signIn.social({
            provider: "discord",
            callbackURL: `${page.url.pathname}${page.url.search}`
        });
    }

    function tabHref(nextTab: "open" | "finished" | "all" | "challenges"): string {
        return localizedHref(nextTab === "open" ? "/battles" : `/battles?tab=${nextTab}`);
    }

    function challengeStatusLabel(status: string): string {
        if (status === "ACCEPTED") return m["battles.challenge_status.accepted"]();
        if (status === "CANCELLED") return m["battles.challenge_status.cancelled"]();
        if (status === "EXPIRED") return m["battles.challenge_status.expired"]();
        return m["battles.challenge_status.open"]();
    }

    const showdownVisible = $derived(
        Boolean(
            data.showdown &&
            !data.showdown.egg_a_redacted &&
            !data.showdown.egg_b_redacted &&
            data.showdown.egg_a?.rating !== "EXPLICIT" &&
            data.showdown.egg_b?.rating !== "EXPLICIT" &&
            !data.showdown.egg_a?.secret &&
            !data.showdown.egg_b?.secret
        )
    );
    const battlesEmbedDescription = $derived(
        showdownVisible && data.showdown
            ? `${m["battles.embed.description"]()}\n-# 🔥 ${m["battles.embed.showdown_line"]({
                  eggA: String(data.showdown.egg_a_id ?? "?"),
                  eggB: String(data.showdown.egg_b_id ?? "?"),
                  votesA: String(data.showdown.votes_a),
                  votesB: String(data.showdown.votes_b)
              })}`
            : m["battles.embed.description"]()
    );
    const battlesEmbedButtons = $derived([
        ...(data.showdown
            ? [
                  {
                      label: m["battles.embed.showdown_button"](),
                      url: resolve(localizedHref(`/battles/${data.showdown.id}`) as "/")
                  }
              ]
            : []),
        { label: m["home.embed.explore"](), url: resolve(localizedHref("/eggs") as "/") },
        { label: m["nav.leaderboards"](), url: resolve(localizedHref("/leaderboards") as "/") },
        { label: m["home.embed.add"](), url: DISCORD_DISCOVERY_URL }
    ]);
</script>

<svelte:head>
    <title>{m["battles.title"]()} - Server Eggs</title>
</svelte:head>

<PageHead
    title={`${m["battles.title"]()} - Server Eggs`}
    embedTitle={m["battles.title"]()}
    description={battlesEmbedDescription}
    images={[banner]}
    primaryButton={{
        label: m["battles.embed.open_battles"](),
        url: resolve(localizedHref("/battles") as "/")
    }}
    buttons={battlesEmbedButtons}
/>

<ExplicitGateModal open={explicitModalOpen} onClose={() => (explicitModalOpen = false)} />

<main class="shell">
    <header class="page-head">
        <h1>{m["battles.title"]()}</h1>

        <div class="head-actions">
            <button
                type="button"
                class="explicit-toggle"
                class:active={data.showExplicit}
                onclick={toggleExplicit}
            >
                {data.showExplicit ? m["explicit.disable_btn"]() : m["explicit.enable_btn"]()}
            </button>
            {#if data.viewerDiscordId}
                <button
                    type="button"
                    class="btn-primary"
                    onclick={() => (publicOpen = !publicOpen)}
                >
                    {m["battles.start_public.title"]()}
                </button>
                <button
                    type="button"
                    class="btn-secondary"
                    onclick={() => (challengeOpen = !challengeOpen)}
                >
                    {m["battles.create_challenge.title"]()}
                </button>
            {:else}
                <button type="button" class="btn-primary" onclick={signInHere}>
                    {m["app.common.sign_in_cta"]()}
                </button>
            {/if}
        </div>
    </header>

    {#if publicOpen && data.viewerDiscordId}
        <form class="action-card" onsubmit={startPublicBattle}>
            <h2>{m["battles.start_public.title"]()}</h2>
            <div class="form-grid">
                <label class="field-label">
                    <span>{m["battles.start_public.egg_a"]()}</span>
                    <input
                        type="number"
                        min="1"
                        bind:value={eggAInput}
                        placeholder={m["battles.start_public.egg_placeholder"]()}
                        class="field-input"
                    />
                </label>
                <label class="field-label">
                    <span>{m["battles.start_public.egg_b"]()}</span>
                    <input
                        type="number"
                        min="1"
                        bind:value={eggBInput}
                        placeholder={m["battles.start_public.egg_placeholder"]()}
                        class="field-input"
                    />
                </label>
                <label class="field-label">
                    <span>{m["battles.start_public.duration"]()}</span>
                    <input
                        type="number"
                        min="1"
                        max="1440"
                        bind:value={durationMinutes}
                        class="field-input"
                    />
                </label>
                <label class="field-label">
                    <span>{m["battles.start_public.tag"]()}</span>
                    <input
                        type="text"
                        bind:value={battleTag}
                        placeholder={m["battles.start_public.tag_placeholder"]()}
                        class="field-input"
                    />
                </label>
            </div>
            {#if data.showExplicit}
                <label class="check-row">
                    <input type="checkbox" bind:checked={allowExplicitBattle} />
                    <span>{m["battles.start_public.allow_explicit"]()}</span>
                </label>
            {/if}
            {#if publicError}
                <p class="error-msg">{publicError}</p>
            {/if}
            <div class="flex flex-wrap justify-end gap-2">
                <button type="button" class="btn-muted" onclick={() => (publicOpen = false)}>
                    {m["app.common.cancel"]()}
                </button>
                <button type="submit" class="btn-primary" disabled={startingPublic}>
                    {startingPublic
                        ? m["app.common.loading"]()
                        : m["battles.start_public.submit"]()}
                </button>
            </div>
        </form>
    {/if}

    {#if challengeOpen && data.viewerDiscordId}
        <form class="action-card" onsubmit={createChallenge}>
            <h2>{m["battles.create_challenge.title"]()}</h2>
            <p class="muted">{m["battles.create_challenge.desc"]()}</p>
            <div class="form-grid">
                <label class="field-label sm:col-span-2">
                    <span>{m["battles.create_challenge.pick_egg"]()}</span>
                    <select bind:value={challengeEggA} class="field-input w-full min-w-0">
                        <option value="">{m["battles.create_challenge.random_egg"]()}</option>
                        {#each data.poolEggs as item (item.id)}
                            <option value={String(item.id)}>
                                #{item.id} — {(item.text
                                    ? stripEggMarkdown(item.text).slice(0, 60)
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
                        bind:value={challengeDuration}
                        class="field-input"
                    />
                </label>
            </div>
            {#if challengeError}
                <p class="error-msg">{challengeError}</p>
            {/if}
            {#if createdChallenge}
                <div class="invite-ready">
                    <span class="font-bold text-emerald-300">
                        {m["battles.create_challenge.ready"]()}
                    </span>
                    <code class="invite-url">{challengeUrl(createdChallenge.code)}</code>
                    <div class="flex flex-wrap justify-center gap-2 sm:justify-start">
                        <button
                            type="button"
                            class="btn-muted"
                            onclick={() => copyInvite(createdChallenge!.code)}
                        >
                            {copiedCode === createdChallenge.code
                                ? m["app.common.copied"]()
                                : m["app.common.copy_link"]()}
                        </button>
                        <a
                            href={resolve(
                                localizedHref(`/battles/challenge/${createdChallenge.code}`) as "/"
                            )}
                            class="btn-primary"
                        >
                            {m["battles.create_challenge.open_invite"]()} →
                        </a>
                    </div>
                </div>
            {/if}
            <div class="flex flex-wrap justify-center gap-2 sm:justify-end">
                <button type="button" class="btn-muted" onclick={() => (challengeOpen = false)}>
                    {m["app.common.cancel"]()}
                </button>
                <button type="submit" class="btn-primary" disabled={creatingChallenge}>
                    {creatingChallenge
                        ? m["app.common.loading"]()
                        : m["battles.create_challenge.submit"]()}
                </button>
            </div>
        </form>
    {/if}

    <nav class="tabs" aria-label="Battle filters">
        <a href={resolve(tabHref("open") as "/")} class:active={data.tab === "open"}>
            {m["battles.tabs.open"]()}
        </a>
        <a href={resolve(tabHref("finished") as "/")} class:active={data.tab === "finished"}>
            {m["battles.tabs.finished"]()}
        </a>
        <a href={resolve(tabHref("all") as "/")} class:active={data.tab === "all"}>
            {m["battles.tabs.all"]()}
        </a>
        <a href={resolve(tabHref("challenges") as "/")} class:active={data.tab === "challenges"}>
            {m["battles.tabs.challenges"]()}
        </a>
    </nav>

    {#if data.showdown}
        <section class="showdown-section">
            <h2 class="showdown-eyebrow">
                {m["battles.showdown.title"]()} · {data.showdown.showdown_date ?? ""} UTC
            </h2>
            <BattleCard battle={data.showdown} />
        </section>
    {/if}

    {#if data.tab === "challenges"}
        {#if !data.viewerDiscordId}
            <div class="empty-box">
                <p>{m["app.common.sign_in_prompt"]()}</p>
                <button type="button" class="btn-primary" onclick={signInHere}>
                    {m["app.common.sign_in_cta"]()}
                </button>
            </div>
        {:else if data.challenges.outgoing.length === 0 && data.challenges.incoming.length === 0}
            <div class="empty-box">
                <p>{m["battles.challenges.empty"]()}</p>
            </div>
        {:else}
            <div class="challenges-stack">
                {#if challengeError}
                    <p class="error-msg">{challengeError}</p>
                {/if}
                {#if data.challenges.outgoing.length > 0}
                    <section class="grid gap-3">
                        <h2 class="text-lg font-bold text-white">
                            {m["battles.challenges.outgoing"]()}
                        </h2>
                        <div class="battles-grid">
                            {#each data.challenges.outgoing as ch (ch.id)}
                                {@const targetHref =
                                    ch.status !== "OPEN" && ch.battle_id
                                        ? `/battles/${ch.battle_id}`
                                        : `/battles/challenge/${ch.code}`}
                                <article class="challenge-item">
                                    <div class="flex items-center justify-between gap-2">
                                        <a
                                            href={resolve(localizedHref(targetHref as "/") as "/")}
                                            class="challenge-primary-link font-bold text-white"
                                        >
                                            Egg #{ch.egg_a_id} ({ch.duration_minutes}m)
                                        </a>
                                        <span class="flex items-center gap-2">
                                            {#if ch.status !== "OPEN"}
                                                <span class="status-tag">
                                                    {challengeStatusLabel(ch.status)}
                                                </span>
                                            {/if}
                                            <span class="text-gray-400" aria-hidden="true">›</span>
                                        </span>
                                    </div>
                                    <p class="truncate text-xs text-gray-300">
                                        {#if ch.egg_a_redacted === "explicit"}
                                            {m["explicit.badge"]()}
                                        {:else if ch.egg_a_redacted === "secret"}
                                            {m["app.common.secret_hidden"]()}
                                        {:else if ch.egg_a_redacted === "pending_scan"}
                                            {m["app.common.pending_scan"]()}
                                        {:else if !ch.egg_a}
                                            {m["app.common.deleted_egg"]()}
                                        {:else if ch.egg_a.text}
                                            <EggMarkdown
                                                text={ch.egg_a.text}
                                                inlineOnly
                                                interactive={false}
                                            />
                                        {:else}
                                            {m["app.common.media_egg"]()}
                                        {/if}
                                    </p>
                                    {#if ch.status === "OPEN"}
                                        <div class="relative z-10 flex flex-wrap gap-2 pt-1">
                                            <button
                                                type="button"
                                                class="btn-muted"
                                                onclick={() => copyInvite(ch.code)}
                                            >
                                                {copiedCode === ch.code
                                                    ? m["app.common.copied"]()
                                                    : m["app.common.copy_link"]()}
                                            </button>
                                            <button
                                                type="button"
                                                class="btn-danger"
                                                disabled={cancellingCode === ch.code}
                                                onclick={() => cancelChallenge(ch.code)}
                                            >
                                                {m["battles.challenges.cancel_btn"]()}
                                            </button>
                                        </div>
                                    {/if}
                                </article>
                            {/each}
                        </div>
                    </section>
                {/if}

                {#if data.challenges.incoming.length > 0}
                    <section class="grid gap-3">
                        <h2 class="text-lg font-bold text-white">
                            {m["battles.challenges.incoming"]()}
                        </h2>
                        <div class="battles-grid">
                            {#each data.challenges.incoming as ch (ch.id)}
                                {@const targetHref = ch.battle_id
                                    ? `/battles/${ch.battle_id}`
                                    : `/battles/challenge/${ch.code}`}
                                <a
                                    href={resolve(localizedHref(targetHref as "/") as "/")}
                                    class="challenge-item clickable"
                                >
                                    <div class="flex items-center justify-between gap-2">
                                        <span
                                            class="inline-flex items-center gap-1 font-bold text-white"
                                        >
                                            vs {data.profiles[`challenge:${ch.code}`]
                                                ?.displayName ?? m["app.common.private_user"]()}
                                            {#if data.profiles[`challenge:${ch.code}`]?.isSupporter}
                                                <SupporterBadge />
                                            {/if}
                                        </span>
                                        <span class="flex items-center gap-2">
                                            {#if ch.status !== "OPEN"}
                                                <span class="status-tag">
                                                    {challengeStatusLabel(ch.status)}
                                                </span>
                                            {/if}
                                            <span class="text-gray-400" aria-hidden="true">›</span>
                                        </span>
                                    </div>
                                </a>
                            {/each}
                        </div>
                    </section>
                {/if}
            </div>
        {/if}
    {:else if data.battles.length === 0}
        <div class="empty-box">
            <p>{m["battles.empty"]()}</p>
        </div>
    {:else}
        <div class="battles-grid">
            {#each data.battles as b (b.id)}
                <BattleCard battle={b} profiles={data.profiles} guilds={data.guilds} />
            {/each}
        </div>
    {/if}
</main>

<style lang="postcss">
    @reference "../../base.css";

    .shell {
        @apply mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 pb-16 text-left;
    }

    .page-head {
        @apply flex flex-wrap items-center justify-between gap-3;

        h1 {
            @apply text-3xl font-extrabold text-white sm:text-4xl;
        }
    }

    .head-actions {
        @apply flex flex-wrap items-center gap-2;
    }

    .showdown-section {
        @apply grid gap-2;
    }

    .showdown-eyebrow {
        @apply text-xs font-bold tracking-wide text-amber-300 uppercase;
    }

    .explicit-toggle {
        @apply cursor-pointer rounded-xl border border-white/15 bg-mist-800 px-3.5 py-2 text-xs font-bold text-gray-200 transition hover:border-red-400/50;

        &.active {
            @apply border-red-400/60 bg-red-500/20 text-red-200;
        }
    }

    .action-card {
        @apply grid gap-3 rounded-2xl border border-white/15 bg-mist-800/95 p-5 shadow-xl;

        h2 {
            @apply text-xl font-extrabold text-white;
        }
    }

    .muted {
        @apply text-sm text-gray-300;
    }

    .form-grid {
        @apply grid gap-3 sm:grid-cols-3;
    }

    .field-label {
        @apply grid gap-1 text-left text-xs font-semibold text-gray-300;
    }

    .field-input {
        @apply rounded-xl border border-white/15 bg-black/45 px-3 py-2 text-sm text-white focus:border-blurple-light focus:outline-none;
    }

    .check-row {
        @apply inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-gray-200;
    }

    .invite-ready {
        @apply grid gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/10 p-3 text-sm;
    }

    .invite-url {
        @apply max-w-full overflow-x-auto rounded-lg bg-black/45 px-2.5 py-1.5 text-xs text-gray-200;
    }

    .tabs {
        @apply flex flex-wrap gap-2 border-b border-white/10 pb-2;

        a {
            @apply rounded-xl px-4 py-2 text-sm font-bold text-gray-300 transition hover:bg-mist-800 hover:text-white;

            &.active {
                @apply bg-blurple text-white;
            }
        }
    }

    .battles-grid {
        @apply grid grid-cols-1 gap-4 lg:grid-cols-2;
    }

    .challenges-stack {
        @apply grid gap-6;
    }

    .challenge-item {
        @apply relative isolate flex flex-col gap-2 rounded-2xl border border-white/10 bg-mist-800/90 p-4 text-left transition hover:border-blurple-light/60;

        &:has(.challenge-primary-link:focus-visible) {
            @apply ring-2 ring-blurple-light;
        }

        &.clickable {
            @apply cursor-pointer;
        }
    }

    .challenge-primary-link {
        @apply focus-visible:outline-none;

        &::after {
            content: "";
            position: absolute;
            inset: 0;
            z-index: 1;
        }
    }

    .status-tag {
        @apply rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-bold text-gray-200;
    }

    .empty-box {
        @apply flex flex-col items-center justify-center gap-3 rounded-2xl border border-white/10 bg-mist-800/70 p-10 text-center text-gray-300;
    }

    .btn-primary {
        @apply cursor-pointer rounded-xl bg-blurple px-4 py-2 text-xs font-bold text-white hover:bg-blurple-dark sm:text-sm;
    }

    .btn-secondary {
        @apply cursor-pointer rounded-xl border border-blurple-light/40 bg-mist-700 px-4 py-2 text-xs font-bold text-white hover:bg-mist-600 sm:text-sm;
    }

    .btn-muted {
        @apply cursor-pointer rounded-xl bg-mist-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-mist-600;
    }

    .btn-danger {
        @apply cursor-pointer rounded-xl bg-red-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-red-500;
    }

    .error-msg {
        @apply text-sm font-semibold text-red-300;
    }
</style>
