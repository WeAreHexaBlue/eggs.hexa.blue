<script lang="ts">
    import { invalidateAll } from "$app/navigation";
    import { m } from "$lib/paraglide/messages";
    import { setExplicitCookie } from "$lib/web-app";

    interface Props {
        open: boolean;
        onClose: () => void;
        onConfirm?: () => void;
    }

    let { open, onClose, onConfirm }: Props = $props();
    let dialogEl = $state<HTMLDialogElement | null>(null);

    $effect(() => {
        if (!dialogEl) return;
        if (open) {
            if (!dialogEl.open) dialogEl.showModal();
        } else if (dialogEl.open) {
            dialogEl.close();
        }
    });

    async function confirmEnable() {
        setExplicitCookie(true);
        await invalidateAll();
        onConfirm?.();
        onClose();
    }

    function handleCancel(e: Event) {
        e.preventDefault();
        onClose();
    }

    function handleBackdropClick(e: MouseEvent) {
        if (e.target === dialogEl) {
            onClose();
        }
    }
</script>

<dialog
    bind:this={dialogEl}
    class="modal"
    aria-labelledby="explicit-modal-title"
    oncancel={handleCancel}
    onclick={handleBackdropClick}
>
    <div class="modal-body">
        <div class="header">
            <span class="pill">18+</span>
            <h2 id="explicit-modal-title">{m["explicit.modal_title"]()}</h2>
        </div>
        <p class="desc">{m["explicit.modal_desc"]()}</p>
        <div class="actions">
            <button type="button" class="btn-secondary" onclick={onClose}>
                {m["explicit.modal_cancel"]()}
            </button>
            <button type="button" class="btn-danger" onclick={confirmEnable}>
                {m["explicit.modal_confirm"]()}
            </button>
        </div>
    </div>
</dialog>

<style lang="postcss">
    @reference "../../base.css";

    .modal {
        @apply m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-red-400/40 bg-mist-900 p-0 text-white shadow-2xl;

        &::backdrop {
            @apply bg-black/75 backdrop-blur-sm;
        }
    }

    .modal-body {
        @apply grid gap-4 p-6 text-left;
    }

    .header {
        @apply flex items-center gap-3;

        h2 {
            @apply text-xl font-bold text-white;
        }
    }

    .pill {
        @apply rounded-full bg-red-500/20 px-3 py-1 text-xs font-bold text-red-300 ring-1 ring-red-400/40;
    }

    .desc {
        @apply text-sm leading-relaxed text-gray-300;
    }

    .actions {
        @apply flex flex-wrap justify-end gap-3 pt-2;
    }

    .btn-secondary {
        @apply cursor-pointer rounded-xl bg-mist-700 px-4 py-2 text-sm font-semibold text-white hover:bg-mist-600;
    }

    .btn-danger {
        @apply cursor-pointer rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-500;
    }
</style>
