<script lang="ts">
    import { m } from "$lib/paraglide/messages";
    import type { SerializedBattle } from "$lib/server/services/battles";
    import type { WebUserProfile } from "$lib/server/web-profiles";
    import SupporterBadge from "$lib/components/supporter-badge.svelte";

    interface Props {
        battle: SerializedBattle;
        winnerProfile: WebUserProfile | null;
        viewerDiscordId: string | null;
        isWinner: boolean;
        isChallenge: boolean;
        isParticipant: boolean;
        hasSecretEgg: boolean;
        fighterAMissing: boolean;
        fighterBMissing: boolean;
        stealing: boolean;
        startingNew: boolean;
        rematchingSame: boolean;
        onSteal: () => void;
        onToggleRematch: () => void;
        onStartFollowup: (sameEggs: boolean) => void;
    }

    let {
        battle,
        winnerProfile,
        viewerDiscordId,
        isWinner,
        isChallenge,
        isParticipant,
        hasSecretEgg,
        fighterAMissing,
        fighterBMissing,
        stealing,
        startingNew,
        rematchingSame,
        onSteal,
        onToggleRematch,
        onStartFollowup
    }: Props = $props();
</script>

<section class="winner-banner">
    {#if battle.winner_id !== null}
        <strong>
            {m["battles.detail.winner_egg"]({
                id: String(battle.winner_id)
            })}
        </strong>
        {#if winnerProfile}
            <span class="muted inline-flex items-center gap-1">
                — {m["battles.detail.winner_user"]()}:
                {winnerProfile.displayName}
                {#if winnerProfile.isSupporter}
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
                {isWinner ? m["battles.detail.steal_done"]() : m["battles.detail.stolen_badge"]()}
            </span>
        {:else if battle.stealable_egg_id !== null && !battle.winner_already_collected && isWinner}
            <button type="button" class="btn-steal" disabled={stealing} onclick={onSteal}>
                {m["battles.detail.steal_btn"]()}
            </button>
        {/if}
        {#if viewerDiscordId && isChallenge && isParticipant}
            <button type="button" class="btn-primary" onclick={onToggleRematch}>
                {m["battles.detail.rematch_challenge"]()}
            </button>
        {:else if viewerDiscordId && !isChallenge}
            <button
                type="button"
                class="btn-primary"
                disabled={startingNew || rematchingSame}
                onclick={() => onStartFollowup(false)}
            >
                {m["battles.detail.new_battle"]()}
            </button>
            {#if !fighterAMissing && !fighterBMissing && battle.egg_a_id && battle.egg_b_id && !hasSecretEgg}
                <button
                    type="button"
                    class="btn-muted"
                    disabled={startingNew || rematchingSame}
                    onclick={() => onStartFollowup(true)}
                >
                    {m["battles.detail.rematch_same"]()}
                </button>
            {/if}
        {/if}
    </div>
</section>

<style lang="postcss">
    @reference "../../../base.css";

    .winner-banner {
        @apply flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-yellow-400/40 bg-yellow-500/15 p-4 text-left text-white;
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
</style>
