export const WEB_RANDOM_COOLDOWN_MS = 5000;
export const WEB_SUPPORTER_RANDOM_COOLDOWN_MS = 2500;
export const WEB_ANON_RANDOM_COOLDOWN_MS = 2000;
export const WEB_RANDOM_SECRET_CHANCE = 0.02;
export const WEB_SUPPORTER_RANDOM_SECRET_CHANCE = 0.25;
export const WEB_BATTLE_COOLDOWN_MS = 5000;
export const WEB_SUPPORTER_BATTLE_COOLDOWN_MS = 2500;
export const WEB_CHALLENGE_COOLDOWN_MS = 5000;
export const WEB_SUPPORTER_CHALLENGE_COOLDOWN_MS = 2500;
export const WEB_REPORT_COOLDOWN_MS = 15000;
export const WEB_SUPPORTER_REPORT_COOLDOWN_MS = 7500;

export function webRandomCooldownMs(isSupporter: boolean): number {
    return isSupporter ? WEB_SUPPORTER_RANDOM_COOLDOWN_MS : WEB_RANDOM_COOLDOWN_MS;
}

export function webRandomSecretChance(isSupporter: boolean): number {
    return isSupporter ? WEB_SUPPORTER_RANDOM_SECRET_CHANCE : WEB_RANDOM_SECRET_CHANCE;
}

export function webBattleCooldownMs(isSupporter: boolean): number {
    return isSupporter ? WEB_SUPPORTER_BATTLE_COOLDOWN_MS : WEB_BATTLE_COOLDOWN_MS;
}

export function webChallengeCooldownMs(isSupporter: boolean): number {
    return isSupporter ? WEB_SUPPORTER_CHALLENGE_COOLDOWN_MS : WEB_CHALLENGE_COOLDOWN_MS;
}

export function webReportCooldownMs(isSupporter: boolean): number {
    return isSupporter ? WEB_SUPPORTER_REPORT_COOLDOWN_MS : WEB_REPORT_COOLDOWN_MS;
}

export type CooldownResult =
    { allowed: true; retryAfterMs: 0 } | { allowed: false; retryAfterMs: number };

export interface CooldownTracker {
    checkAndConsume(key: string, nowMs?: number, overrideCooldownMs?: number): CooldownResult;
    reset(key?: string): void;
    size(): number;
}

export function createCooldownTracker(cooldownMs: number, maxEntries = 10000): CooldownTracker {
    const timestamps = new Map<string, number>();

    function prune(nowMs: number) {
        for (const [entryKey, ts] of timestamps) {
            if (nowMs - ts >= cooldownMs) {
                timestamps.delete(entryKey);
            } else {
                // Entries are inserted in chronological order; once one is still active, the rest are newer.
                break;
            }
        }
        if (timestamps.size >= maxEntries) {
            const batchSize = Math.max(1, Math.floor(maxEntries * 0.1));
            const overflow = timestamps.size - maxEntries + batchSize;
            let removed = 0;
            for (const entryKey of timestamps.keys()) {
                timestamps.delete(entryKey);
                removed++;
                if (removed >= overflow) break;
            }
        }
    }

    return {
        checkAndConsume(
            key: string,
            nowMs = Date.now(),
            overrideCooldownMs?: number
        ): CooldownResult {
            const effectiveCooldown = overrideCooldownMs ?? cooldownMs;
            const prev = timestamps.get(key);
            if (prev !== undefined) {
                const elapsed = nowMs - prev;
                if (elapsed < effectiveCooldown) {
                    return { allowed: false, retryAfterMs: effectiveCooldown - elapsed };
                }
            }
            if (!timestamps.has(key) && timestamps.size >= maxEntries) {
                prune(nowMs);
            }
            timestamps.delete(key);
            timestamps.set(key, nowMs);
            return { allowed: true, retryAfterMs: 0 };
        },
        reset(key?: string) {
            if (key === undefined) {
                timestamps.clear();
            } else {
                timestamps.delete(key);
            }
        },
        size() {
            return timestamps.size;
        }
    };
}

export interface WindowRateLimiter {
    checkAndConsume(key: string, nowMs?: number): CooldownResult;
    reset(key?: string): void;
    size(): number;
}

export function createWindowRateLimiter(
    maxRequests: number,
    windowMs: number,
    maxEntries = 10000
): WindowRateLimiter {
    const entries = new Map<string, { count: number; windowStart: number }>();

    function prune(nowMs: number) {
        for (const [entryKey, state] of entries) {
            if (nowMs - state.windowStart >= windowMs) {
                entries.delete(entryKey);
            } else {
                break;
            }
        }
        if (entries.size >= maxEntries) {
            const batchSize = Math.max(1, Math.floor(maxEntries * 0.1));
            const overflow = entries.size - maxEntries + batchSize;
            let removed = 0;
            for (const entryKey of entries.keys()) {
                entries.delete(entryKey);
                removed++;
                if (removed >= overflow) break;
            }
        }
    }

    return {
        checkAndConsume(key: string, nowMs = Date.now()): CooldownResult {
            const existing = entries.get(key);
            if (!existing || nowMs - existing.windowStart >= windowMs) {
                if (!existing && entries.size >= maxEntries) {
                    prune(nowMs);
                }
                entries.delete(key);
                entries.set(key, { count: 1, windowStart: nowMs });
                return { allowed: true, retryAfterMs: 0 };
            }
            if (existing.count >= maxRequests) {
                return {
                    allowed: false,
                    retryAfterMs: Math.max(0, windowMs - (nowMs - existing.windowStart))
                };
            }
            existing.count += 1;
            return { allowed: true, retryAfterMs: 0 };
        },
        reset(key?: string) {
            if (key === undefined) {
                entries.clear();
            } else {
                entries.delete(key);
            }
        },
        size() {
            return entries.size;
        }
    };
}
