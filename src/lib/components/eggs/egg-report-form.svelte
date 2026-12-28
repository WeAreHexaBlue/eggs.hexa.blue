<script lang="ts">
    import { m } from "$lib/paraglide/messages";

    interface Props {
        reason: string;
        reporting: boolean;
        onSubmit: (e: Event) => void;
        onCancel: () => void;
    }

    let { reason = $bindable(""), reporting, onSubmit, onCancel }: Props = $props();
</script>

<form class="inline-form" onsubmit={onSubmit}>
    <textarea
        rows="3"
        bind:value={reason}
        placeholder={m["eggs.detail.report_placeholder"]()}
        required
        class="field-textarea"></textarea>
    <div class="flex justify-end gap-2">
        <button type="button" class="btn-muted" onclick={onCancel}>
            {m["app.common.cancel"]()}
        </button>
        <button type="submit" class="btn-danger" disabled={reporting}>
            {m["eggs.detail.report_submit"]()}
        </button>
    </div>
</form>

<style lang="postcss">
    @reference "../../../base.css";

    .inline-form {
        @apply grid gap-3 rounded-2xl border border-white/10 bg-black/25 p-4;
    }
</style>
