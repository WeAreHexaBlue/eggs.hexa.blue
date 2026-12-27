<script lang="ts">
    import { m } from "$lib/paraglide/messages";
    import type { ShowcasePayload } from "$lib/server/services/carton";
    import EggCard from "$lib/components/egg-card.svelte";

    interface Props {
        showcase: ShowcasePayload;
        unpinningId: number | null;
        showcaseError: string | null;
        onUnpin: (eggId: number) => void;
    }

    let { showcase, unpinningId, showcaseError, onUnpin }: Props = $props();
</script>

<section class="grid gap-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-xl font-extrabold text-white">
            {m["profile.showcase.title"]()} ({showcase.total_saved} / {showcase.active_limit})
        </h2>
    </div>
    {#if showcase.hidden_count > 0}
        <p class="text-xs font-semibold text-sky-200">
            {m["profile.showcase.hidden_note"]({
                count: String(showcase.hidden_count),
                limit: String(showcase.active_limit)
            })}
        </p>
    {/if}
    {#if showcaseError}
        <p class="text-sm font-semibold text-red-300" role="alert">{showcaseError}</p>
    {/if}
    {#if showcase.eggs.length === 0}
        <p class="rounded-2xl border border-white/10 bg-mist-800/70 p-6 text-sm text-gray-300">
            {m["profile.showcase.empty"]({ limit: String(showcase.active_limit) })}
        </p>
    {:else}
        <div class="eggs-grid">
            {#each showcase.eggs as item (item.id)}
                <div class="grid gap-2">
                    <EggCard
                        egg={item}
                        creatorProfile={showcase.creator_profiles[String(item.id)] ?? null}
                        canVote={true}
                    />
                    <button
                        type="button"
                        class="btn-muted text-xs"
                        disabled={unpinningId === item.id}
                        onclick={() => onUnpin(item.id)}
                    >
                        {unpinningId === item.id
                            ? m["profile.showcase.unpinning"]()
                            : `✕ ${m["profile.showcase.unpin"]()}`}
                    </button>
                </div>
            {/each}
        </div>
    {/if}
</section>
