function hashDateSeed(dateKey: string): number {
    let h = 2166136261;
    for (let i = 0; i < dateKey.length; i++) {
        h ^= dateKey.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

function nextRand(state: { value: number }): number {
    let t = (state.value += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function pickShowdownPair(
    candidateIds: readonly number[],
    dateKey: string,
    previousPair?: readonly [number, number] | null
): [number, number] | null {
    const unique = [...new Set(candidateIds.filter((id) => Number.isSafeInteger(id) && id > 0))];
    if (unique.length < 2) return null;

    const pool = [...unique];
    const state = { value: hashDateSeed(dateKey) };
    for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(nextRand(state) * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
    }

    const prevKey =
        previousPair && previousPair.length === 2
            ? [previousPair[0], previousPair[1]].sort((a, b) => a - b).join(":")
            : null;

    if (pool.length > 2 && prevKey) {
        for (let i = 0; i < pool.length; i++) {
            for (let j = i + 1; j < pool.length; j++) {
                const candidateKey = [pool[i], pool[j]].sort((a, b) => a - b).join(":");
                if (candidateKey !== prevKey) {
                    return [pool[i], pool[j]];
                }
            }
        }
    }

    return [pool[0], pool[1]];
}
