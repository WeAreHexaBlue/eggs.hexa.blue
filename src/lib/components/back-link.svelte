<script lang="ts">
    import { resolve } from "$app/paths";
    import { isPlainPrimaryClick } from "$lib/back-nav";
    import { m } from "$lib/paraglide/messages";

    interface Props {
        href: string;
        canHistoryBack?: boolean;
        label?: string;
    }

    let { href, canHistoryBack = false, label }: Props = $props();

    function handleClick(e: MouseEvent) {
        if (canHistoryBack && isPlainPrimaryClick(e)) {
            e.preventDefault();
            window.history.back();
        }
    }
</script>

<div class="crumbs">
    <a href={resolve(href as "/")} class="back-link" onclick={handleClick}>
        ← {label ?? m["back"]()}
    </a>
</div>

<style lang="postcss">
    @reference "../../base.css";

    .crumbs {
        @apply text-left;
    }

    .back-link {
        @apply text-sm font-semibold text-gray-300 hover:text-white hover:underline;
    }
</style>
