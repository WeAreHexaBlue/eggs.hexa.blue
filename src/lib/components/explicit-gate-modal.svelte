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

    async function confirmEnable() {
        setExplicitCookie(true);
        await invalidateAll();
        onConfirm?.();
        onClose();
    }

    function handleKeydown(e: KeyboardEvent) {
        if (open && e.key === "Escape") {
            onClose();
        }
    }
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
    <div
        class="backdrop"
        role="presentation"
        onclick={(e) => {
            if (e.target === e.currentTarget) onClose();
        }}
    >
        <div class="modal" role="dialog" aria-modal="true" aria-labelledby="explicit-modal-title">
            <div class="header">
                <span class="pill">🌶️ 18+</span>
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
    </div>
{/if}

<style lang="postcss">
    @reference "../../base.css";

    .backdrop {
        @apply fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm;
    }

    .modal {
        @apply w-full max-w-md rounded-2xl border border-red-400/40 bg-mist-900 p-6 shadow-2xl;
        @apply grid gap-4 text-center sm:text-left;
    }

    .header {
        @apply flex flex-col items-center gap-2 sm:flex-row sm:gap-3;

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
        @apply flex flex-wrap justify-center gap-3 pt-2 sm:justify-end;
    }

    .btn-secondary {
        @apply cursor-pointer rounded-xl bg-mist-700 px-4 py-2 text-sm font-semibold text-white hover:bg-mist-600;
    }

    .btn-danger {
        @apply cursor-pointer rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-500;
    }
</style>
