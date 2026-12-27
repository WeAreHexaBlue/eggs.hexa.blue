<script lang="ts">
    import { resolve } from "$app/paths";
    import { page } from "$app/state";
    import { readApiError } from "$lib/api-error";
    import { useCopyLink } from "$lib/copy-link.svelte";
    import { localizedHref } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import type { SerializedChallenge } from "$lib/server/services/challenges";
    import type { WebUserProfile } from "$lib/server/web-profiles";
    import EggMarkdown from "$lib/components/egg-markdown.svelte";
    import SupporterBadge from "$lib/components/supporter-badge.svelte";

    interface Props {
        outgoing: SerializedChallenge[];
        incoming: SerializedChallenge[];
        profiles: Record<string, WebUserProfile | undefined>;
        viewerDiscordId: string | null;
        onSignIn: () => void;
        onChanged: () => Promise<void>;
        onCancellingChange?: (cancelling: boolean) => void;
    }

    let {
        outgoing,
        incoming,
        profiles,
        viewerDiscordId,
        onSignIn,
        onChanged,
        onCancellingChange
    }: Props = $props();

    let cancellingCode = $state<string | null>(null);
    let challengeError = $state<string | null>(null);
    const copyState = useCopyLink();

    function challengeUrl(code: string): string {
        return new URL(resolve(localizedHref(`/battles/challenge/${code}`) as "/"), page.url.origin)
            .href;
    }

    function challengeStatusLabel(status: string): string {
        if (status === "ACCEPTED") return m["battles.challenge_status.accepted"]();
        if (status === "CANCELLED") return m["battles.challenge_status.cancelled"]();
        if (status === "EXPIRED") return m["battles.challenge_status.expired"]();
        return m["battles.challenge_status.open"]();
    }

    async function cancelChallenge(code: string) {
        if (cancellingCode) return;
        cancellingCode = code;
        onCancellingChange?.(true);
        challengeError = null;
        try {
            const res = await fetch(`/api/v1/battles/challenges/${code}`, { method: "DELETE" });
            if (!res.ok) {
                const err = await readApiError(res, "Could not cancel challenge invite.");
                challengeError = err.message;
                return;
            }
            await onChanged();
        } catch {
            challengeError = "Could not cancel challenge invite.";
        } finally {
            cancellingCode = null;
            onCancellingChange?.(false);
        }
    }
</script>

{#if !viewerDiscordId}
    <div class="empty-box">
        <p>{m["app.common.sign_in_prompt"]()}</p>
        <button type="button" class="btn-primary" onclick={onSignIn}>
            {m["app.common.sign_in_cta"]()}
        </button>
    </div>
{:else if outgoing.length === 0 && incoming.length === 0}
    <div class="empty-box">
        <p>{m["battles.challenges.empty"]()}</p>
    </div>
{:else}
    <div class="challenges-stack">
        {#if challengeError || copyState.error}
            <p class="error-msg" role="alert">{challengeError ?? copyState.error}</p>
        {/if}
        {#if outgoing.length > 0}
            <section class="grid gap-3">
                <h2 class="text-lg font-bold text-white">
                    {m["battles.challenges.outgoing"]()}
                </h2>
                <div class="battles-grid">
                    {#each outgoing as ch (ch.id)}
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
                                        onclick={() =>
                                            copyState.copy(
                                                challengeUrl(ch.code),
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

        {#if incoming.length > 0}
            <section class="grid gap-3">
                <h2 class="text-lg font-bold text-white">
                    {m["battles.challenges.incoming"]()}
                </h2>
                <div class="battles-grid">
                    {#each incoming as ch (ch.id)}
                        {@const targetHref = ch.battle_id
                            ? `/battles/${ch.battle_id}`
                            : `/battles/challenge/${ch.code}`}
                        {@const challenger = profiles[`challenge:${ch.code}`]}
                        <a
                            href={resolve(localizedHref(targetHref as "/") as "/")}
                            class="challenge-item clickable"
                        >
                            <div class="flex items-center justify-between gap-2">
                                <span class="inline-flex items-center gap-1 font-bold text-white">
                                    vs {challenger?.displayName ?? m["app.common.private_user"]()}
                                    {#if challenger?.isSupporter}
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

<style lang="postcss">
    @reference "../../../base.css";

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
</style>
