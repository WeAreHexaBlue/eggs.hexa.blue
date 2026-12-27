<script lang="ts">
    import { ratingLabel } from "$lib/i18n";
    import { m } from "$lib/paraglide/messages";
    import type { SerializedEgg } from "$lib/server/services/eggs";
    import type { WebUserProfile } from "$lib/server/web-profiles";
    import EggCard from "$lib/components/egg-card.svelte";

    interface Props {
        viewerDiscordId: string | null;
        viewerIsSupporter: boolean;
        showExplicit: boolean;
        rollRating: string;
        rolling: boolean;
        cooldownSeconds: number;
        rollError: string | null;
        rolledEgg: SerializedEgg | null;
        rolledCreatorProfile: WebUserProfile | null;
        rolledCollected: boolean;
        onRoll: () => void;
    }

    let {
        viewerDiscordId,
        viewerIsSupporter,
        showExplicit,
        rollRating = $bindable(""),
        rolling,
        cooldownSeconds,
        rollError,
        rolledEgg,
        rolledCreatorProfile,
        rolledCollected,
        onRoll
    }: Props = $props();
</script>

<section class="tool-panel">
    <div class="tool-title-block">
        <h2>{m["eggs.random.title"]()}</h2>
        <p class="tool-meta">
            {#if !viewerDiscordId}
                {m["eggs.random.preview_only"]()}
            {:else if viewerIsSupporter}
                {m["eggs.random.desc_supporter"]()}
            {:else}
                {m["eggs.random.desc"]()}
            {/if}
        </p>
    </div>
    <div class="tool-controls">
        <select class="field-select" bind:value={rollRating} aria-label={m["app.common.rating"]()}>
            <option value="">{m["eggs.filters.rating_all"]()}</option>
            <option value="SAFE">{ratingLabel("SAFE")}</option>
            <option value="QUESTIONABLE">{ratingLabel("QUESTIONABLE")}</option>
            {#if showExplicit}
                <option value="EXPLICIT">{ratingLabel("EXPLICIT")}</option>
            {/if}
        </select>
        <button
            type="button"
            class="roll-btn"
            disabled={rolling || cooldownSeconds > 0}
            onclick={onRoll}
        >
            {#if cooldownSeconds > 0}
                {m["eggs.random.roll_cooldown"]({ seconds: String(cooldownSeconds) })}
            {:else}
                {m["eggs.random.roll_btn"]()}
            {/if}
        </button>
    </div>

    {#if rollError}
        <p class="error-msg" role="alert">{rollError}</p>
    {/if}

    {#if rolledEgg}
        {#key rolledEgg.id}
            <div class="roll-result">
                <div class="roll-banners">
                    {#if rolledEgg.secret}
                        <span class="pill-secret">{m["eggs.random.secret_found"]()}</span>
                    {/if}
                    {#if !viewerDiscordId}
                        <span class="tool-meta">{m["eggs.random.preview_only"]()}</span>
                    {:else if rolledCollected}
                        <span class="pill-new">{m["eggs.random.new_collected"]()}</span>
                    {:else}
                        <span class="tool-meta">{m["eggs.random.already_collected"]()}</span>
                    {/if}
                </div>
                <EggCard
                    egg={rolledEgg}
                    creatorProfile={rolledCreatorProfile}
                    canVote={Boolean(viewerDiscordId)}
                    compact={false}
                />
            </div>
        {/key}
    {/if}
</section>

<style lang="postcss">
    @reference "../../../base.css";

    .tool-panel {
        @apply flex flex-col gap-3 rounded-2xl border border-white/10 bg-mist-800/95 p-4 shadow-xl sm:p-5;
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

    .tool-controls {
        @apply flex flex-wrap items-center gap-2;
    }

    .roll-btn {
        @apply inline-flex cursor-pointer items-center justify-center rounded-xl bg-blurple px-4 py-2 text-sm font-bold text-white transition hover:bg-blurple-dark disabled:cursor-wait disabled:opacity-60;
    }

    .roll-banners {
        @apply flex flex-wrap items-center gap-2;
    }

    .pill-secret {
        @apply rounded-full border border-yellow-400/40 bg-yellow-400/15 px-2.5 py-0.5 text-xs font-bold text-yellow-200;
    }

    .pill-new {
        @apply rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-bold text-emerald-200;
    }

    .roll-result {
        @apply grid gap-2 pt-1;
    }
</style>
