import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    canFavoriteEgg,
    canPinShowcaseEgg,
    FREE_SHOWCASE_SLOTS,
    isEggVisibleInShowcase,
    showcaseSlotLimit,
    sliceShowcasePins,
    SUPPORTER_SHOWCASE_SLOTS
} from "./carton";

describe("carton slot limits and permissions", () => {
    it("returns 3 free slots and 6 supporter slots", () => {
        assert.equal(showcaseSlotLimit(false), FREE_SHOWCASE_SLOTS);
        assert.equal(showcaseSlotLimit(false), 3);
        assert.equal(showcaseSlotLimit(true), SUPPORTER_SHOWCASE_SLOTS);
        assert.equal(showcaseSlotLimit(true), 6);
    });

    it("gates favorites on existence, pending scan, and secret access", () => {
        assert.equal(
            canFavoriteEgg({
                eggExists: true,
                pendingScan: false,
                secret: false,
                isCreator: false,
                isCollector: false,
                isGlobalMod: false
            }),
            true
        );
        assert.equal(
            canFavoriteEgg({
                eggExists: true,
                pendingScan: true,
                secret: false,
                isCreator: true,
                isCollector: true,
                isGlobalMod: true
            }),
            false
        );
        assert.equal(
            canFavoriteEgg({
                eggExists: true,
                pendingScan: false,
                secret: true,
                isCreator: false,
                isCollector: false,
                isGlobalMod: false
            }),
            false
        );
        assert.equal(
            canFavoriteEgg({
                eggExists: true,
                pendingScan: false,
                secret: true,
                isCreator: false,
                isCollector: true,
                isGlobalMod: false
            }),
            true
        );
    });

    it("requires collected/created/mod access to pin an Egg to Showcase", () => {
        assert.equal(
            canPinShowcaseEgg({
                eggExists: true,
                pendingScan: false,
                isCreator: false,
                isCollector: false,
                isGlobalMod: false
            }),
            false
        );
        assert.equal(
            canPinShowcaseEgg({
                eggExists: true,
                pendingScan: false,
                isCreator: true,
                isCollector: false,
                isGlobalMod: false
            }),
            true
        );
        assert.equal(
            canPinShowcaseEgg({
                eggExists: true,
                pendingScan: false,
                isCreator: false,
                isCollector: true,
                isGlobalMod: false
            }),
            true
        );
        assert.equal(
            canPinShowcaseEgg({
                eggExists: true,
                pendingScan: false,
                secret: true,
                isCreator: false,
                isCollector: false,
                isGlobalMod: false
            }),
            false
        );
        assert.equal(
            canPinShowcaseEgg({
                eggExists: true,
                pendingScan: false,
                secret: true,
                isCreator: false,
                isCollector: false,
                isGlobalMod: true
            }),
            true
        );
    });
});

describe("sliceShowcasePins and visibility", () => {
    it("soft-hides pins beyond 3 for lapsed Supporters while showing all to self", () => {
        const pins = [1, 2, 3, 4, 5, 6];
        const publicView = sliceShowcasePins(pins, {
            ownerIsSupporter: false,
            viewerCanSeeAll: false
        });
        assert.deepEqual(publicView.visible, [1, 2, 3]);
        assert.equal(publicView.activeLimit, 3);
        assert.equal(publicView.hiddenCount, 3);

        const selfView = sliceShowcasePins(pins, {
            ownerIsSupporter: false,
            viewerCanSeeAll: true
        });
        assert.deepEqual(selfView.visible, [1, 2, 3, 4, 5, 6]);
        assert.equal(selfView.activeLimit, 3);
        assert.equal(selfView.hiddenCount, 3);

        const activeSupView = sliceShowcasePins(pins, {
            ownerIsSupporter: true,
            viewerCanSeeAll: false
        });
        assert.deepEqual(activeSupView.visible, [1, 2, 3, 4, 5, 6]);
        assert.equal(activeSupView.activeLimit, 6);
        assert.equal(activeSupView.hiddenCount, 0);
    });

    it("hides pending, explicit (when gated), and uncollected secret Eggs from other viewers", () => {
        assert.equal(
            isEggVisibleInShowcase(
                { secret: false, rating: "SAFE", pendingScan: true },
                {
                    showExplicit: true,
                    viewerCanSeePrivate: true,
                    viewerHasCollected: true,
                    isCreator: true
                }
            ),
            false
        );
        assert.equal(
            isEggVisibleInShowcase(
                { secret: false, rating: "EXPLICIT", pendingScan: false },
                {
                    showExplicit: false,
                    viewerCanSeePrivate: true,
                    viewerHasCollected: true,
                    isCreator: true
                }
            ),
            false
        );
        assert.equal(
            isEggVisibleInShowcase(
                { secret: true, rating: "SAFE", pendingScan: false },
                {
                    showExplicit: true,
                    viewerCanSeePrivate: false,
                    viewerHasCollected: false,
                    isCreator: false
                }
            ),
            false
        );
        assert.equal(
            isEggVisibleInShowcase(
                { secret: true, rating: "SAFE", pendingScan: false },
                {
                    showExplicit: true,
                    viewerCanSeePrivate: false,
                    viewerHasCollected: true,
                    isCreator: false
                }
            ),
            true
        );
    });
});
