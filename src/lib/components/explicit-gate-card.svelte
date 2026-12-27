<script lang="ts">
    import { m } from "$lib/paraglide/messages";

    interface Props {
        onEnable: () => void;
        title?: string;
        description?: string;
    }

    let { onEnable, title, description }: Props = $props();
</script>

<section class="gate-card">
    <h2>{title ?? m["explicit.gate_title"]()}</h2>
    <p>{description ?? m["explicit.gate_desc"]()}</p>
    <button type="button" class="btn-danger" onclick={onEnable}>
        {m["explicit.enable_btn"]()}
    </button>
</section>

<style lang="postcss">
    @reference "../../base.css";

    .gate-card {
        @apply flex flex-col items-center justify-center gap-3 rounded-2xl border border-red-400/35 bg-mist-800/90 p-10 text-center;

        h2 {
            @apply text-2xl font-extrabold text-white;
        }

        p {
            @apply max-w-md text-sm text-gray-300;
        }
    }
</style>
