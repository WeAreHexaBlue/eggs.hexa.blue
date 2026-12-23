export function hasPlayingVideo(): boolean {
    if (typeof document === "undefined") return false;
    return Array.from(document.querySelectorAll("video")).some((v) => !v.paused && !v.ended);
}

export interface AutoRefreshOptions {
    intervalMs: number;
    minVisibilityGapMs?: number;
    shouldPause?: () => boolean;
    refresh: () => Promise<void>;
    now?: () => number;
    isHidden?: () => boolean;
    addVisibilityListener?: (cb: () => void) => () => void;
    setTimer?: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
    clearTimer?: (id: ReturnType<typeof setTimeout>) => void;
}

export interface AutoRefreshHandle {
    stop: () => void;
    reset: () => void;
}

export function startAutoRefresh(options: AutoRefreshOptions): AutoRefreshHandle {
    const minVisibilityGapMs = options.minVisibilityGapMs ?? Math.min(options.intervalMs, 10_000);
    const now = options.now ?? (() => Date.now());
    const isHidden = options.isHidden ?? (() => typeof document !== "undefined" && document.hidden);
    const addVisibilityListener =
        options.addVisibilityListener ??
        ((cb: () => void) => {
            if (typeof document === "undefined") {
                return () => {};
            }
            document.addEventListener("visibilitychange", cb);
            return () => document.removeEventListener("visibilitychange", cb);
        });
    const setTimer =
        options.setTimer ?? ((cb: () => void, ms: number) => globalThis.setTimeout(cb, ms));
    const clearTimer =
        options.clearTimer ?? ((id: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(id));

    let stopped = false;
    let inFlight = false;
    let lastRefreshAt = now();
    let timer: ReturnType<typeof setTimeout> | null = null;

    function clearScheduled() {
        if (timer !== null) {
            clearTimer(timer);
            timer = null;
        }
    }

    function scheduleNext() {
        if (stopped) return;
        clearScheduled();
        timer = setTimer(() => {
            void runTick();
        }, options.intervalMs);
    }

    async function runTick() {
        timer = null;
        if (stopped) return;
        if (inFlight || isHidden() || options.shouldPause?.()) {
            scheduleNext();
            return;
        }

        inFlight = true;
        try {
            await options.refresh();
        } catch {
            // Ignore transient network errors and retry on the next tick.
        } finally {
            inFlight = false;
            lastRefreshAt = now();
            scheduleNext();
        }
    }

    const removeVisibilityListener = addVisibilityListener(() => {
        if (stopped || isHidden() || inFlight || options.shouldPause?.()) return;
        if (now() - lastRefreshAt >= minVisibilityGapMs) {
            clearScheduled();
            void runTick();
        }
    });

    scheduleNext();

    return {
        stop() {
            stopped = true;
            clearScheduled();
            removeVisibilityListener();
        },
        reset() {
            if (stopped) return;
            lastRefreshAt = now();
            scheduleNext();
        }
    };
}
