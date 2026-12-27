<script lang="ts">
    import { m } from "$lib/paraglide/messages";
    import type { SerializedEgg } from "$lib/server/services/eggs";
    import type { WebUserProfile } from "$lib/server/web-profiles";
    import EggCard from "$lib/components/egg-card.svelte";
    import SupporterBadge from "$lib/components/supporter-badge.svelte";

    interface Props {
        heading: string;
        challengerProfile: WebUserProfile | null;
        egg: SerializedEgg | null;
        redactedReason: string | null | undefined;
        creatorProfile: WebUserProfile | null;
        viewerDiscordId: string | null;
        showVoteButton: boolean;
        voteLabel: string;
        votes: number;
        selected: boolean;
        voting: boolean;
        variant?: "a" | "b";
        onVote: () => void;
        onSignIn: () => void;
    }

    let {
        heading,
        challengerProfile,
        egg,
        redactedReason,
        creatorProfile,
        viewerDiscordId,
        showVoteButton,
        voteLabel,
        votes,
        selected,
        voting,
        variant = "a",
        onVote,
        onSignIn
    }: Props = $props();

    function redactedLabel(reason: string | null | undefined): string {
        if (reason === "secret") return m["app.common.secret_hidden"]();
        if (reason === "pending_scan") return m["app.common.pending_scan"]();
        if (reason === "explicit") return m["explicit.badge"]();
        return m["app.common.deleted_egg"]();
    }
</script>

<div class="contender">
    <div class="contender-head">
        <h2>{heading}</h2>
        {#if challengerProfile}
            <span class="challenger">
                {challengerProfile.displayName}
                {#if challengerProfile.isSupporter}
                    <SupporterBadge />
                {/if}
            </span>
        {/if}
    </div>
    {#if egg}
        <EggCard {egg} {creatorProfile} canVote={Boolean(viewerDiscordId)} compact={false} />
    {:else}
        <div class="redacted-box">{redactedLabel(redactedReason)}</div>
    {/if}
    {#if showVoteButton}
        {#if viewerDiscordId}
            <button
                type="button"
                class="vote-choice"
                class:b={variant === "b"}
                class:selected
                disabled={voting}
                onclick={onVote}
            >
                {selected ? "✓ " : ""}{voteLabel}
                ({votes})
            </button>
        {:else}
            <button type="button" class="btn-muted" onclick={onSignIn}>
                {m["app.common.sign_in_cta"]()}
            </button>
        {/if}
    {/if}
</div>

<style lang="postcss">
    @reference "../../../base.css";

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

    .redacted-box {
        @apply flex min-h-40 items-center justify-center rounded-2xl border border-white/10 bg-mist-800/80 p-6 text-center text-sm font-semibold text-gray-300;
    }
</style>
