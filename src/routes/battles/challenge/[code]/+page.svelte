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
    import { useCopyLink } from "$lib/copy-link.svelte";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import {
        escapeDiscordMarkdown,
        extractEggEmbedMedia,
        truncateDiscordMarkdown
    } from "$lib/page-head";
    import { formatCountdown } from "$lib/web-app";
    import BackLink from "$lib/components/back-link.svelte";
    import EggCard from "$lib/components/egg-card.svelte";
    import EggPoolSelect from "$lib/components/egg-pool-select.svelte";
    import ExplicitGateCard from "$lib/components/explicit-gate-card.svelte";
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
    let errorMsg = $state<string | null>(null);
    let nowMs = $state(Date.now());
    const copyState = useCopyLink();

    $effect(() => {
        void ch.code;
        selectedEggB = "";
        errorMsg = null;
        copyState.reset();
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
                `-# **Egg #${ch.egg_a.id}**: ${truncateDiscordMarkdown(ch.egg_a.text.replace(/\s+/g, " "), 120)}`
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

<main class="shell max-w-3xl">
    <BackLink href={backHref} {canHistoryBack} />

    {#if blockedByExplicit}
        <ExplicitGateCard onEnable={() => (explicitModalOpen = true)} />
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
                        {challengeStatusLabel(effectiveChallengeStatus)}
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

            {#if errorMsg || copyState.error}
                <p class="error-msg" role="alert">{errorMsg ?? copyState.error}</p>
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
                        <button
                            type="button"
                            class="btn-muted"
                            onclick={() =>
                                copyState.copy(
                                    page.url.href,
                                    ch.code,
                                    "Could not copy invite link."
                                )}
                        >
                            {copyState.copiedKey === ch.code
                                ? m["app.common.copied"]()
                                : m["app.common.copy_link"]()}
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
                    <EggPoolSelect
                        eggs={data.poolEggs}
                        bind:value={selectedEggB}
                        label={m["battles.challenge.choose_egg"]()}
                        cssClass="field-label"
                    />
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
</style>
