export interface CopyLinkState {
    readonly copiedKey: string | null;
    readonly error: string | null;
    copy(text: string, key?: string, errorFallback?: string): Promise<boolean>;
    reset(): void;
}

/**
 * Clipboard copy helper with automatic timeout cleanup.
 */
export function useCopyLink(durationMs = 2000): CopyLinkState {
    let copiedKey = $state<string | null>(null);
    let error = $state<string | null>(null);
    let timer: ReturnType<typeof setTimeout> | null = null;

    function clearTimer() {
        if (timer !== null) {
            clearTimeout(timer);
            timer = null;
        }
    }

    $effect(() => {
        return () => clearTimer();
    });

    async function copy(
        text: string,
        key = "default",
        errorFallback = "Could not copy link."
    ): Promise<boolean> {
        error = null;
        try {
            await navigator.clipboard.writeText(text);
            copiedKey = key;
            clearTimer();
            timer = setTimeout(() => {
                if (copiedKey === key) copiedKey = null;
                timer = null;
            }, durationMs);
            return true;
        } catch {
            error = errorFallback;
            return false;
        }
    }

    function reset() {
        clearTimer();
        copiedKey = null;
        error = null;
    }

    return {
        get copiedKey() {
            return copiedKey;
        },
        get error() {
            return error;
        },
        copy,
        reset
    };
}
