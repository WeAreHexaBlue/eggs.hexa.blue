import type { Rating } from "$lib/server/db/bot-schema";

export const FREE_SHOWCASE_SLOTS = 3;
export const SUPPORTER_SHOWCASE_SLOTS = 6;

export function showcaseSlotLimit(isSupporter: boolean): number {
    return isSupporter ? SUPPORTER_SHOWCASE_SLOTS : FREE_SHOWCASE_SLOTS;
}

export function canFavoriteEgg(opts: {
    eggExists: boolean;
    pendingScan: boolean;
    secret: boolean;
    isCreator: boolean;
    isCollector: boolean;
    isGlobalMod: boolean;
}): boolean {
    if (!opts.eggExists || opts.pendingScan) return false;
    if (!opts.secret) return true;
    return opts.isCreator || opts.isCollector || opts.isGlobalMod;
}

export function canPinShowcaseEgg(opts: {
    eggExists: boolean;
    pendingScan: boolean;
    secret?: boolean;
    isCreator: boolean;
    isCollector: boolean;
    isGlobalMod: boolean;
}): boolean {
    if (!opts.eggExists || opts.pendingScan) return false;
    if (opts.secret && !opts.isCreator && !opts.isCollector && !opts.isGlobalMod) {
        return false;
    }
    return opts.isCreator || opts.isCollector || opts.isGlobalMod;
}

export function sliceShowcasePins<T>(
    pins: readonly T[],
    opts: { ownerIsSupporter: boolean; viewerCanSeeAll: boolean }
): { visible: T[]; activeLimit: number; hiddenCount: number } {
    const activeLimit = showcaseSlotLimit(opts.ownerIsSupporter);
    const hiddenCount = Math.max(0, pins.length - activeLimit);
    if (opts.viewerCanSeeAll) {
        return { visible: [...pins], activeLimit, hiddenCount };
    }
    return {
        visible: pins.slice(0, activeLimit),
        activeLimit,
        hiddenCount
    };
}

export function isEggVisibleInShowcase(
    item: { secret: boolean; rating: Rating; pendingScan: boolean },
    opts: {
        showExplicit: boolean;
        viewerCanSeePrivate: boolean;
        viewerHasCollected: boolean;
        isCreator: boolean;
    }
): boolean {
    if (item.pendingScan) return false;
    if (item.rating === "EXPLICIT" && !opts.showExplicit) return false;
    if (item.secret && !opts.viewerCanSeePrivate && !opts.viewerHasCollected && !opts.isCreator) {
        return false;
    }
    return true;
}
