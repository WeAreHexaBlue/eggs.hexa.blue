import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { startAutoRefresh } from "./auto-refresh";

interface FakeTimer {
    id: number;
    cb: () => void;
    ms: number;
    cleared: boolean;
}

function createHarness(opts: { initialNow?: number; hidden?: boolean; paused?: boolean } = {}) {
    let currentTime = opts.initialNow ?? 1_000;
    let hidden = opts.hidden ?? false;
    let paused = opts.paused ?? false;
    let nextTimerId = 1;
    const timers: FakeTimer[] = [];
    const listeners = new Set<() => void>();
    let removedCount = 0;

    return {
        timers,
        listeners,
        get removedCount() {
            return removedCount;
        },
        advance(ms: number) {
            currentTime += ms;
        },
        setHidden(value: boolean) {
            hidden = value;
        },
        setPaused(value: boolean) {
            paused = value;
        },
        fireVisibility() {
            for (const cb of [...listeners]) cb();
        },
        activeTimers() {
            return timers.filter((t) => !t.cleared);
        },
        fireNextTimer() {
            const next = timers.find((t) => !t.cleared);
            if (!next) throw new Error("No active timer");
            next.cleared = true;
            next.cb();
        },
        deps() {
            return {
                now: () => currentTime,
                isHidden: () => hidden,
                shouldPause: () => paused,
                addVisibilityListener: (cb: () => void) => {
                    listeners.add(cb);
                    return () => {
                        listeners.delete(cb);
                        removedCount += 1;
                    };
                },
                setTimer: (cb: () => void, ms: number) => {
                    const entry: FakeTimer = { id: nextTimerId++, cb, ms, cleared: false };
                    timers.push(entry);
                    return entry.id as unknown as ReturnType<typeof setTimeout>;
                },
                clearTimer: (id: ReturnType<typeof setTimeout>) => {
                    const num = id as unknown as number;
                    const found = timers.find((t) => t.id === num);
                    if (found) found.cleared = true;
                }
            };
        }
    };
}

async function flushMicrotasks() {
    await Promise.resolve();
    await Promise.resolve();
}

describe("startAutoRefresh", () => {
    it("calls refresh on the scheduled interval and reschedules after completion", async () => {
        const h = createHarness();
        let calls = 0;
        const handle = startAutoRefresh({
            intervalMs: 20_000,
            ...h.deps(),
            refresh: async () => {
                calls += 1;
            }
        });

        assert.equal(h.activeTimers().length, 1);
        assert.equal(h.activeTimers()[0].ms, 20_000);

        h.advance(20_000);
        h.fireNextTimer();
        await flushMicrotasks();

        assert.equal(calls, 1);
        assert.equal(h.activeTimers().length, 1);
        assert.equal(h.activeTimers()[0].ms, 20_000);

        handle.stop();
    });

    it("skips tick when paused or hidden and retries on next tick", async () => {
        const h = createHarness({ paused: true });
        let calls = 0;
        const handle = startAutoRefresh({
            intervalMs: 10_000,
            ...h.deps(),
            refresh: async () => {
                calls += 1;
            }
        });

        h.advance(10_000);
        h.fireNextTimer();
        await flushMicrotasks();
        assert.equal(calls, 0);
        assert.equal(h.activeTimers().length, 1);

        h.setPaused(false);
        h.setHidden(true);
        h.advance(10_000);
        h.fireNextTimer();
        await flushMicrotasks();
        assert.equal(calls, 0);
        assert.equal(h.activeTimers().length, 1);

        h.setHidden(false);
        h.advance(10_000);
        h.fireNextTimer();
        await flushMicrotasks();
        assert.equal(calls, 1);

        handle.stop();
    });

    it("prevents overlapping refreshes when a previous refresh is still pending", async () => {
        const h = createHarness();
        let calls = 0;
        let resolveFirst: (() => void) | null = null;
        const handle = startAutoRefresh({
            intervalMs: 10_000,
            minVisibilityGapMs: 1_000,
            ...h.deps(),
            refresh: () => {
                calls += 1;
                return new Promise<void>((resolve) => {
                    resolveFirst = resolve;
                });
            }
        });

        h.advance(10_000);
        h.fireNextTimer();
        assert.equal(calls, 1);
        assert.equal(h.activeTimers().length, 0);

        h.advance(5_000);
        h.fireVisibility();
        assert.equal(calls, 1);

        resolveFirst!();
        await flushMicrotasks();
        assert.equal(h.activeTimers().length, 1);

        handle.stop();
    });

    it("swallows a rejected refresh and keeps scheduling future ticks", async () => {
        const h = createHarness();
        let calls = 0;
        const handle = startAutoRefresh({
            intervalMs: 15_000,
            ...h.deps(),
            refresh: async () => {
                calls += 1;
                if (calls === 1) throw new Error("network blip");
            }
        });

        h.advance(15_000);
        h.fireNextTimer();
        await flushMicrotasks();

        assert.equal(calls, 1);
        assert.equal(h.activeTimers().length, 1);

        h.advance(15_000);
        h.fireNextTimer();
        await flushMicrotasks();
        assert.equal(calls, 2);

        handle.stop();
    });

    it("refreshes immediately on visibility return only after minVisibilityGapMs", async () => {
        const h = createHarness({ initialNow: 0 });
        let calls = 0;
        const handle = startAutoRefresh({
            intervalMs: 30_000,
            minVisibilityGapMs: 15_000,
            ...h.deps(),
            refresh: async () => {
                calls += 1;
            }
        });

        h.advance(10_000);
        h.fireVisibility();
        await flushMicrotasks();
        assert.equal(calls, 0);

        h.advance(5_000);
        h.fireVisibility();
        await flushMicrotasks();
        assert.equal(calls, 1);
        assert.equal(h.activeTimers().length, 1);

        handle.stop();
    });

    it("reset() advances lastRefreshAt and restarts the timer", async () => {
        const h = createHarness({ initialNow: 0 });
        let calls = 0;
        const handle = startAutoRefresh({
            intervalMs: 30_000,
            minVisibilityGapMs: 15_000,
            ...h.deps(),
            refresh: async () => {
                calls += 1;
            }
        });

        h.advance(20_000);
        const firstTimer = h.activeTimers()[0];
        handle.reset();
        assert.equal(firstTimer.cleared, true);
        assert.equal(h.activeTimers().length, 1);

        h.advance(10_000);
        h.fireVisibility();
        await flushMicrotasks();
        assert.equal(calls, 0);

        h.advance(5_000);
        h.fireVisibility();
        await flushMicrotasks();
        assert.equal(calls, 1);

        handle.stop();
    });

    it("stop() cancels pending timers and unregisters the visibility listener", () => {
        const h = createHarness();
        const handle = startAutoRefresh({
            intervalMs: 20_000,
            ...h.deps(),
            refresh: async () => {}
        });

        assert.equal(h.activeTimers().length, 1);
        assert.equal(h.listeners.size, 1);

        handle.stop();
        assert.equal(h.activeTimers().length, 0);
        assert.equal(h.listeners.size, 0);
        assert.equal(h.removedCount, 1);
    });
});
