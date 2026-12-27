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
    import { localizedHref, ratingLabel } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import { stripEggMarkdown } from "$lib/egg-markdown";
    import {
        escapeDiscordMarkdown,
        extractEggEmbedMedia,
        truncateDiscordMarkdown
    } from "$lib/page-head";
    import { formatCountdown } from "$lib/web-app";
    import EggCard from "$lib/components/egg-card.svelte";
    import ExplicitGateModal from "$lib/components/explicit-gate-modal.svelte";
    import PageHead from "$lib/components/page-head.svelte";
    import SupporterBadge from "$lib/components/supporter-badge.svelte";

    let { data } = $props();

    const ch = $derived(data.challenge);
    const isChallenger = $derived(data.isChallenger);
    const hideMeta = $derived(
        Boolean(
            data.blockedByExplicit ||
            ch.egg_a?.secret ||
            ch.egg_a?.rating === "EXPLICIT" ||
            ch.egg_a_redacted === "secret" ||
            ch.egg_a_redacted === "explicit" ||
            ch.egg_a_redacted === "pending_scan"
        )
    );
    const blockedByExplicit = $derived(data.blockedByExplicit);

    let explicitModalOpen = $state(false);
    let selectedEggB = $state("");
    let accepting = $state(false);
    let cancelling = $state(false);
    let copied = $state(false);
    let errorMsg = $state<string | null>(null);
    let nowMs = $state(Date.now());

    $effect(() => {
        void ch.code;
        selectedEggB = "";
        errorMsg = null;
        copied = false;
    });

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

    $effect(() => {
        if (ch.status !== "OPEN") return;
        const expiresMs = new Date(ch.expires_at).getTime();
        nowMs = Date.now();
        if (!Number.isFinite(expiresMs) || nowMs >= expiresMs) return;
        const timer = setInterval(() => {
            nowMs = Date.now();
            if (nowMs >= expiresMs) {
                clearInterval(timer);
            }
        }, 1000);
        return () => clearInterval(timer);
    });

    const expiryCountdown = $derived(formatCountdown(ch.expires_at, nowMs));

    async function copyInviteUrl() {
        try {
            await navigator.clipboard.writeText(page.url.href);
            copied = true;
            setTimeout(() => {
                copied = false;
            }, 2000);
        } catch {
            errorMsg = "Could not copy invite link.";
        }
    }

    async function cancelChallenge() {
        if (cancelling) return;
        cancelling = true;
        errorMsg = null;
        try {
            const res = await fetch(`/api/v1/battles/challenges/${ch.code}`, { method: "DELETE" });
            if (!res.ok) {
                const err = await readApiError(res, "Could not cancel challenge.");
                errorMsg = err.message;
                return;
            }
            await invalidateAll();
        } catch {
            errorMsg = "Could not cancel challenge.";
        } finally {
            cancelling = false;
        }
    }

    async function acceptChallenge(e: Event) {
        e.preventDefault();
        if (accepting) return;
        accepting = true;
        errorMsg = null;
        try {
            const res = await fetch(`/api/v1/battles/challenges/${ch.code}/accept`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    egg_b_id: selectedEggB ? Number(selectedEggB) : null,
                    is_nsfw: data.showExplicit
                })
            });
            if (!res.ok) {
                const err = await readApiError(res, "Could not accept challenge.");
                errorMsg = err.message;
                return;
            }
            const body = (await res.json()) as { battle?: { id: string } };
            if (!body.battle) {
                errorMsg = "Could not accept challenge.";
                return;
            }
            await goto(resolve(localizedHref(`/battles/${body.battle.id}`) as "/"));
        } catch {
            errorMsg = "Could not accept challenge.";
        } finally {
            accepting = false;
        }
    }

    function challengeStatusLabel(status: string): string {
        if (status === "ACCEPTED") return m["battles.challenge_status.accepted"]();
        if (status === "CANCELLED") return m["battles.challenge_status.cancelled"]();
        if (status === "EXPIRED") return m["battles.challenge_status.expired"]();
        return m["battles.challenge_status.open"]();
    }

    async function signInHere() {
        await signInWithDiscord(`${page.url.pathname}${page.url.search}`);
    }

    const effectiveChallengeStatus = $derived(
        ch.status === "OPEN" && expiryCountdown.ended ? "EXPIRED" : ch.status
    );
    const challengeEmbedDescription = $derived.by(() => {
        if (hideMeta) {
            return m["battles.embed.challenge_protected"]({
                minutes: String(ch.duration_minutes)
            });
        }
        const challengerName = `${escapeDiscordMarkdown(
            data.profiles["challenger"]?.displayName ?? m["app.common.private_user"]()
        )}${data.profiles["challenger"]?.isSupporter ? " 💎" : ""}`;
        const params = { name: challengerName, minutes: String(ch.duration_minutes) };
        const lines: string[] = [
            effectiveChallengeStatus === "ACCEPTED"
                ? m["battles.embed.challenge_accepted"](params)
                : effectiveChallengeStatus === "CANCELLED"
                  ? m["battles.embed.challenge_cancelled"](params)
                  : effectiveChallengeStatus === "EXPIRED"
                    ? m["battles.embed.challenge_expired"](params)
                    : m["battles.embed.challenge_open"](params)
        ];
        if (ch.egg_a?.text) {
            lines.push(
                `-# Egg #${ch.egg_a.id}: ${truncateDiscordMarkdown(ch.egg_a.text.replace(/\s+/g, " "), 120)}`
            );
        }
        const expiresMs = Date.parse(ch.expires_at);
        if (effectiveChallengeStatus === "OPEN" && Number.isFinite(expiresMs)) {
            lines.push(
                `-# ${m["battles.challenge.expires_in"]()} <t:${Math.floor(expiresMs / 1000)}:R>`
            );
        }
        return lines.join("\n");
    });
    const challengeEmbedMedia = $derived(
        hideMeta || !ch.egg_a
            ? { images: [] }
            : extractEggEmbedMedia(ch.egg_a, `Egg #${ch.egg_a.id}`)
    );
    const challengePrimaryButton = $derived(
        effectiveChallengeStatus === "ACCEPTED" && ch.battle_id
            ? {
                  label: m["battles.challenges.view_battle"](),
                  url: resolve(localizedHref(`/battles/${ch.battle_id}`) as "/")
              }
            : effectiveChallengeStatus === "OPEN" || hideMeta
              ? {
                    label: m["battles.embed.accept_challenge"](),
                    url: resolve(localizedHref(`/battles/challenge/${ch.code}`) as "/")
                }
              : {
                    label: m["battles.embed.open_battles"](),
                    url: resolve(localizedHref("/battles") as "/")
                }
    );
    const challengeButtons = $derived(
        hideMeta
            ? [{ label: m["battles.title"](), url: resolve(localizedHref("/battles") as "/") }]
            : [
                  ...(ch.egg_a
                      ? [
                            {
                                label: `Egg #${ch.egg_a.id}`,
                                url: resolve(localizedHref(`/eggs/${ch.egg_a.id}`) as "/")
                            }
                        ]
                      : []),
                  { label: m["battles.title"](), url: resolve(localizedHref("/battles") as "/") }
              ]
    );
</script>

<svelte:head>
    <title>{m["battles.challenge.title"]()}</title>
    {#if hideMeta}
        <meta name="robots" content="noindex, nofollow" />
    {/if}
</svelte:head>

<PageHead
    title={m["battles.challenge.title"]()}
    embedTitle={m["battles.embed.challenge_heading"]()}
    description={challengeEmbedDescription}
    images={challengeEmbedMedia.images}
    image={challengeEmbedMedia.image}
    primaryButton={challengePrimaryButton}
    buttons={challengeButtons}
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
        <section class="invite-card">
            <header class="invite-head">
                <div>
                    <h1>{m["battles.challenge.title"]()}</h1>
                    <p class="sub">
                        {m["battles.challenge.invited_by"]()}:
                        <strong class="inline-flex items-center gap-1">
                            {data.profiles["challenger"]?.displayName ??
                                m["app.common.private_user"]()}
                            {#if data.profiles["challenger"]?.isSupporter}
                                <SupporterBadge />
                            {/if}
                        </strong>
                        · {ch.duration_minutes}m
                    </p>
                </div>

                {#if ch.status === "OPEN" && !expiryCountdown.ended}
                    <div class="timer-pill">
                        {m["battles.challenge.expires_in"]()}
                        {expiryCountdown.label}
                    </div>
                {:else}
                    <div class="status-pill">
                        {challengeStatusLabel(
                            ch.status === "OPEN" && expiryCountdown.ended ? "EXPIRED" : ch.status
                        )}
                    </div>
                {/if}
            </header>

            {#if ch.egg_a}
                <EggCard
                    egg={ch.egg_a}
                    creatorProfile={data.profiles["creator_a"] ?? null}
                    canVote={Boolean(data.viewerDiscordId)}
                    compact={false}
                />
            {/if}

            {#if errorMsg}
                <p class="error-msg" role="alert">{errorMsg}</p>
            {/if}

            {#if ch.status === "ACCEPTED" && ch.battle_id}
                <div class="status-box success">
                    <p>{m["battles.challenge.status_accepted_notice"]()}</p>
                    <a
                        href={resolve(localizedHref(`/battles/${ch.battle_id}`) as "/")}
                        class="btn-primary"
                    >
                        {m["battles.challenges.view_battle"]()} →
                    </a>
                </div>
            {:else if ch.status === "CANCELLED"}
                <div class="status-box">
                    <p>{m["battles.challenge.status_cancelled_notice"]()}</p>
                </div>
            {:else if ch.status === "EXPIRED" || expiryCountdown.ended}
                <div class="status-box">
                    <p>{m["battles.challenge.status_expired_notice"]()}</p>
                </div>
            {:else if isChallenger}
                <div class="status-box">
                    <p>{m["battles.challenge.own_notice"]()}</p>
                    <div class="flex flex-wrap justify-center gap-2 sm:justify-end">
                        <button type="button" class="btn-muted" onclick={copyInviteUrl}>
                            {copied ? m["app.common.copied"]() : m["app.common.copy_link"]()}
                        </button>
                        <button
                            type="button"
                            class="btn-danger"
                            disabled={cancelling}
                            onclick={cancelChallenge}
                        >
                            {m["battles.challenges.cancel_btn"]()}
                        </button>
                    </div>
                </div>
            {:else if !data.viewerDiscordId}
                <div class="status-box">
                    <button type="button" class="btn-primary" onclick={signInHere}>
                        {m["battles.challenge.signin_accept"]()}
                    </button>
                </div>
            {:else}
                <form class="accept-form" onsubmit={acceptChallenge}>
                    <label class="field-label">
                        <span>{m["battles.challenge.choose_egg"]()}</span>
                        <select bind:value={selectedEggB} class="field-input w-full min-w-0">
                            <option value="">{m["battles.create_challenge.random_egg"]()}</option>
                            {#each data.poolEggs as item (item.id)}
                                <option value={String(item.id)}>
                                    #{item.id} — {(item.text
                                        ? stripEggMarkdown(item.text, { utcTimestamps: true }).slice(
                                              0,
                                              60
                                          )
                                        : "") || m["app.common.media_egg"]()} ({ratingLabel(
                                        item.rating
                                    )})
                                </option>
                            {/each}
                        </select>
                    </label>
                    <button type="submit" class="btn-primary" disabled={accepting}>
                        {accepting
                            ? m["app.common.loading"]()
                            : m["battles.challenge.accept_btn"]()}
                    </button>
                </form>
            {/if}
        </section>
    {/if}
</main>

<style lang="postcss">
    @reference "../../../../base.css";

    .shell {
        @apply mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 pb-16 text-left;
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

    .invite-card {
        @apply grid gap-5 rounded-2xl border border-white/10 bg-mist-800/95 p-6 shadow-xl;
    }

    .invite-head {
        @apply flex flex-wrap items-center justify-between gap-3;

        h1 {
            @apply text-2xl font-extrabold text-white;
        }
    }

    .sub {
        @apply mt-1 text-sm text-gray-300;
    }

    .timer-pill {
        @apply rounded-xl bg-black/40 px-3 py-1.5 font-mono text-xs font-bold text-emerald-300;
    }

    .status-pill {
        @apply rounded-full bg-white/10 px-3 py-1 text-xs font-bold text-gray-200;
    }

    .status-box {
        @apply flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/30 p-4 text-left text-sm text-gray-200;

        &.success {
            @apply border-emerald-400/35 bg-emerald-500/15 text-emerald-100;
        }
    }

    .accept-form {
        @apply grid gap-3 rounded-xl border border-blurple-light/30 bg-black/30 p-4 text-left;
    }

    .field-label {
        @apply grid gap-1 text-xs font-semibold text-gray-300;
    }

    .field-input {
        @apply rounded-xl border border-white/15 bg-black/45 px-3 py-2 text-sm text-white focus:border-blurple-light focus:outline-none;
    }

    .btn-primary {
        @apply cursor-pointer rounded-xl bg-blurple px-4 py-2.5 text-sm font-bold text-white hover:bg-blurple-dark disabled:opacity-60;
    }

    .btn-muted {
        @apply cursor-pointer rounded-xl bg-mist-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-mist-600;
    }

    .btn-danger {
        @apply cursor-pointer rounded-xl bg-red-600 px-3.5 py-2 text-sm font-bold text-white hover:bg-red-500;
    }

    .error-msg {
        @apply text-sm font-semibold text-red-300;
    }
</style>
