<script lang="ts">
    import { m } from "$lib/paraglide/messages";

    interface Props {
        variant?: "inline" | "pill";
    }

    let { variant = "inline" }: Props = $props();
</script>

{#if variant === "pill"}
    <span class="supporter-pill" title={m["supporter.badge_title"]()}>
        <span aria-hidden="true">💎</span>
        <span>{m["supporter.badge_label"]()}</span>
    </span>
{:else}
    <span
        class="supporter-inline"
        title={m["supporter.badge_title"]()}
        aria-label={m["supporter.badge_title"]()}
    >
        💎
    </span>
{/if}

<style lang="postcss">
    @reference "../../base.css";

    .supporter-inline {
        @apply inline-flex shrink-0 items-center text-[0.95em] leading-none;
        filter: drop-shadow(0 0 4px rgb(85 172 238 / 0.45));
    }

    .supporter-pill {
        @apply inline-flex shrink-0 items-center gap-1 rounded-full border border-sky-400/45 bg-sky-400/15 px-2.5 py-0.5 text-xs font-bold text-sky-200;
    }
</style>
