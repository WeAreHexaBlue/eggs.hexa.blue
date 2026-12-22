import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    BATTLE_WIN_MILESTONES,
    COLLECTION_MILESTONES,
    crossedMilestone,
    isMilestoneEnabled,
    shouldCreateNotification,
    VOTE_MILESTONES,
    type NotificationPreferences
} from "./notifications";

const DEFAULT_PREFS: NotificationPreferences = {
    notifyWeb: true,
    notifyDm: false,
    notifyCollections: true,
    notifyVotes: true,
    notifyEggboardSecret: true,
    notifyBattleWins: true
};

describe("crossedMilestone", () => {
    it("returns the highest crossed milestone or null below the minimum", () => {
        assert.equal(crossedMilestone(0, COLLECTION_MILESTONES), null);
        assert.equal(crossedMilestone(9, COLLECTION_MILESTONES), null);
        assert.equal(crossedMilestone(10, COLLECTION_MILESTONES), 10);
        assert.equal(crossedMilestone(49, COLLECTION_MILESTONES), 10);
        assert.equal(crossedMilestone(50, COLLECTION_MILESTONES), 50);
        assert.equal(crossedMilestone(520, COLLECTION_MILESTONES), 500);

        assert.equal(crossedMilestone(9, VOTE_MILESTONES), null);
        assert.equal(crossedMilestone(25, VOTE_MILESTONES), 25);
        assert.equal(crossedMilestone(-5, VOTE_MILESTONES), null);

        assert.equal(crossedMilestone(0, BATTLE_WIN_MILESTONES), null);
        assert.equal(crossedMilestone(1, BATTLE_WIN_MILESTONES), 1);
        assert.equal(crossedMilestone(12, BATTLE_WIN_MILESTONES), 10);
        assert.equal(crossedMilestone(30, BATTLE_WIN_MILESTONES), 25);
    });
});

describe("notification preferences", () => {
    it("respects per-milestone toggles and channel preferences", () => {
        assert.equal(isMilestoneEnabled(DEFAULT_PREFS, "collection_milestone"), true);
        assert.equal(shouldCreateNotification(DEFAULT_PREFS, "vote_milestone"), true);

        const noChannels: NotificationPreferences = {
            ...DEFAULT_PREFS,
            notifyWeb: false,
            notifyDm: false
        };
        assert.equal(shouldCreateNotification(noChannels, "collection_milestone"), false);

        const dmOnly: NotificationPreferences = {
            ...DEFAULT_PREFS,
            notifyWeb: false,
            notifyDm: true
        };
        assert.equal(shouldCreateNotification(dmOnly, "eggboard_secret"), true);

        const mutedVotes: NotificationPreferences = {
            ...DEFAULT_PREFS,
            notifyVotes: false
        };
        assert.equal(isMilestoneEnabled(mutedVotes, "vote_milestone"), false);
        assert.equal(shouldCreateNotification(mutedVotes, "vote_milestone"), false);
        assert.equal(shouldCreateNotification(mutedVotes, "battle_win_milestone"), true);
    });
});
