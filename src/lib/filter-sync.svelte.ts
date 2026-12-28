import { goto } from "$app/navigation";
import { page } from "$app/state";

export interface FilterSyncHandle {
    readonly inFlight: number;
    readonly hasPendingDebounce: boolean;
    apply(targetUrl: string, opts?: { replaceState?: boolean }): Promise<void>;
    schedule(query: string, buildTarget: () => string, delayMs?: number): void;
    cancel(): void;
}

/**
 * Shared debounced URL filter navigation helper for Explore Eggs and Servers.
 */
export function useFilterSync(): FilterSyncHandle {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight = $state(0);

    function cancel() {
        if (timer !== null) {
            clearTimeout(timer);
            timer = null;
        }
    }

    $effect(() => {
        return () => cancel();
    });

    async function apply(targetUrl: string, opts: { replaceState?: boolean } = {}) {
        cancel();
        if (targetUrl === `${page.url.pathname}${page.url.search}`) return;

        inFlight += 1;
        try {
            // eslint-disable-next-line svelte/no-navigation-without-resolve
            await goto(targetUrl, {
                keepFocus: true,
                noScroll: true,
                replaceState: opts.replaceState ?? true
            });
        } finally {
            inFlight = Math.max(0, inFlight - 1);
        }
    }

    function schedule(query: string, buildTarget: () => string, delayMs = 150) {
        cancel();
        if (query.trim() === "") {
            void apply(buildTarget(), { replaceState: true });
            return;
        }
        timer = setTimeout(() => {
            timer = null;
            void apply(buildTarget(), { replaceState: true });
        }, delayMs);
    }

    return {
        get inFlight() {
            return inFlight;
        },
        get hasPendingDebounce() {
            return timer !== null;
        },
        apply,
        schedule,
        cancel
    };
}
