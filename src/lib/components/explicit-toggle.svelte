<script lang="ts">
    import { m } from "$lib/paraglide/messages";

    interface Props {
        enabled: boolean;
        onToggle: () => void;
    }

    let { enabled, onToggle }: Props = $props();
</script>

<button type="button" class="explicit-toggle" class:active={enabled} onclick={onToggle}>
    {enabled ? m["explicit.disable_btn"]() : m["explicit.enable_btn"]()}
</button>
