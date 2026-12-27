import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { resolveAchievementText } from "../achievements";
import {
    DEFAULT_ACHIEVEMENTS,
    evaluateAchievements,
    isAchievementMetric,
    mergeAchievementLocalizations,
    normalizeLocaleTag,
    slugifyAchievementKey,
    type AchievementDefinition,
    type AchievementStatsInput
} from "./achievements";

function emptyStats(): AchievementStatsInput {
    return {
        total_eggs: 0,
        collected: 0,
        collected_secret: 0,
        collected_langs: 0,
        created: 0,
        created_secret: 0,
        times_collected: 0,
        total_vote_score: 0,
        egg_wins: 0,
        eggboard_secret_created: 0,
        wins: 0,
        steals_count: 0,
        votes_cast: 0,
        egg_votes_cast: 0,
        daily_streak: 0,
        daily_best_streak: 0
    };
}

describe("evaluateAchievements", () => {
    it("returns all 13 default achievements locked for a brand-new user", () => {
        const list = evaluateAchievements(DEFAULT_ACHIEVEMENTS, emptyStats());
        assert.equal(list.length, 13);
        assert.equal(
            list.every((b) => !b.unlocked),
            true
        );
    });

    it("unlocks collector, creator, secret, heist, eggboard, polyglot, battler, and streak badges accurately", () => {
        const list = evaluateAchievements(DEFAULT_ACHIEVEMENTS, {
            ...emptyStats(),
            total_eggs: 100,
            collected: 50,
            collected_secret: 10,
            created: 10,
            wins: 10,
            daily_best_streak: 7,
            steals_count: 5,
            eggboard_secret_created: 1,
            collected_langs: 5
        });
        const map = new Map(list.map((b) => [b.key, b]));

        assert.equal(map.get("first_egg")?.unlocked, true);
        assert.equal(map.get("prolific_creator")?.unlocked, true);
        assert.equal(map.get("collector_10")?.unlocked, true);
        assert.equal(map.get("collector_25")?.unlocked, true);
        assert.equal(map.get("collector_50")?.unlocked, true);
        assert.equal(map.get("collector_100")?.unlocked, false);
        assert.equal(map.get("collector_100")?.progress, 50);
        assert.equal(map.get("secret_hunter")?.unlocked, true);
        assert.equal(map.get("heist_master")?.unlocked, true);
        assert.equal(map.get("eggboard_legend")?.unlocked, true);
        assert.equal(map.get("polyglot")?.unlocked, true);
        assert.equal(map.get("champion")?.unlocked, true);
        assert.equal(map.get("streak_7")?.unlocked, true);
        assert.equal(map.get("streak_30")?.unlocked, false);
        assert.equal(map.get("streak_30")?.progress, 7);
    });

    it("requires collected >= total_eggs for 100% collected_pct and clamps negative vote score", () => {
        const defs: AchievementDefinition[] = [
            {
                id: "1",
                key: "full_set",
                name: "Full Set",
                emoji: "👑",
                description: null,
                metric: "collected_pct",
                threshold: 100,
                sort_order: 1
            },
            {
                id: "2",
                key: "loved",
                name: "Loved",
                emoji: "💖",
                description: null,
                metric: "total_vote_score",
                threshold: 10,
                sort_order: 2
            }
        ];

        const partial = evaluateAchievements(defs, {
            ...emptyStats(),
            total_eggs: 200,
            collected: 199,
            total_vote_score: -5
        });
        assert.equal(partial[0].unlocked, false);
        assert.equal(partial[0].progress, 99);
        assert.equal(partial[1].unlocked, false);
        assert.equal(partial[1].progress, 0);

        const complete = evaluateAchievements(defs, {
            ...emptyStats(),
            total_eggs: 200,
            collected: 200,
            total_vote_score: 15
        });
        assert.equal(complete[0].unlocked, true);
        assert.equal(complete[0].progress, 100);
        assert.equal(complete[1].unlocked, true);
        assert.equal(complete[1].progress, 10);
    });

    it("evaluates dynamically added custom achievement definitions", () => {
        const custom: AchievementDefinition[] = [
            {
                id: "100",
                key: "egg_critic",
                name: "Egg Critic",
                emoji: "🧐",
                description: "Vote on 50 Eggs.",
                metric: "egg_votes_cast",
                threshold: 50,
                sort_order: 10
            },
            {
                id: "101",
                key: "popular_creator",
                name: "Popular Creator",
                emoji: "🎉",
                description: null,
                metric: "times_collected",
                threshold: 25,
                sort_order: 20
            },
            {
                id: "102",
                key: "hot_streak",
                name: "Hot Streak",
                emoji: "🔥",
                description: null,
                metric: "daily_streak",
                threshold: 3,
                sort_order: 30
            },
            {
                id: "103",
                key: "secret_maker",
                name: "Secret Maker",
                emoji: "🤫",
                description: null,
                metric: "created_secret",
                threshold: 2,
                sort_order: 40
            }
        ];

        const res = evaluateAchievements(custom, {
            ...emptyStats(),
            egg_votes_cast: 52,
            times_collected: 12,
            daily_streak: 3,
            created_secret: 1
        });

        assert.equal(res[0].unlocked, true);
        assert.equal(res[0].progress, 50);
        assert.equal(res[1].unlocked, false);
        assert.equal(res[1].progress, 12);
        assert.equal(res[2].unlocked, true);
        assert.equal(res[2].progress, 3);
        assert.equal(res[3].unlocked, false);
        assert.equal(res[3].progress, 1);
    });
});

describe("achievement helpers", () => {
    it("slugifies names cleanly and falls back for emoji-only names", () => {
        assert.equal(slugifyAchievementKey("Century Creator!", "created", 100), "century_creator");
        assert.equal(
            slugifyAchievementKey("🔥💯", "egg_votes_cast", 50),
            "custom_egg_votes_cast_50"
        );
        assert.equal(slugifyAchievementKey("a".repeat(80), "created", 1).length, 48);
    });

    it("validates supported metrics", () => {
        assert.equal(isAchievementMetric("created"), true);
        assert.equal(isAchievementMetric("collected_pct"), true);
        assert.equal(isAchievementMetric("egg_votes_cast"), true);
        assert.equal(isAchievementMetric("manual"), false);
        assert.equal(isAchievementMetric("bogus"), false);
    });

    it("normalizes locale tags", () => {
        assert.equal(normalizeLocaleTag("it"), "it");
        assert.equal(normalizeLocaleTag("pt_br"), "pt-BR");
        assert.equal(normalizeLocaleTag(" en-xs "), "en-XS");
        assert.equal(normalizeLocaleTag(""), null);
        assert.equal(normalizeLocaleTag("not a locale!"), null);
        assert.equal(normalizeLocaleTag("a"), null);
    });

    it("merges, updates, clears, and validates achievement localizations", () => {
        const added = mergeAchievementLocalizations(
            {},
            {
                IT: { name: "Primo Uovo", description: "Crea il tuo primo Uovo." }
            }
        );
        assert.deepEqual(added, {
            it: { name: "Primo Uovo", description: "Crea il tuo primo Uovo." }
        });

        const updated = mergeAchievementLocalizations(added, {
            it: { name: "Il Primo Uovo" }
        });
        assert.deepEqual(updated, {
            it: { name: "Il Primo Uovo", description: "Crea il tuo primo Uovo." }
        });

        const clearedDesc = mergeAchievementLocalizations(updated, {
            it: { description: "" }
        });
        assert.deepEqual(clearedDesc, {
            it: { name: "Il Primo Uovo" }
        });

        const pruned = mergeAchievementLocalizations(clearedDesc, {
            it: { name: null }
        });
        assert.deepEqual(pruned, {});

        const removed = mergeAchievementLocalizations(added, { it: null });
        assert.deepEqual(removed, {});

        assert.throws(() => mergeAchievementLocalizations({}, { "bad!": { name: "x" } }));
        assert.throws(() => mergeAchievementLocalizations({}, { it: { name: "x".repeat(101) } }));
        assert.throws(() =>
            mergeAchievementLocalizations({}, { it: { description: "x".repeat(201) } })
        );
    });

    it("resolves achievement text with exact, base-language, and fallback lookup", () => {
        const item = {
            name: "First Egg",
            description: "Create your first Egg.",
            localizations: {
                it: { name: "Primo Uovo" },
                "en-XS": { name: "[[FIRST PIPIS]]", description: "[[CREATE IT]]" }
            }
        };

        assert.deepEqual(resolveAchievementText(item, "en-XS"), {
            name: "[[FIRST PIPIS]]",
            description: "[[CREATE IT]]"
        });
        assert.deepEqual(resolveAchievementText(item, "it-IT"), {
            name: "Primo Uovo",
            description: "Create your first Egg."
        });
        assert.deepEqual(resolveAchievementText(item, "de"), {
            name: "First Egg",
            description: "Create your first Egg."
        });
    });

    it("forwards localizations from evaluateAchievements", () => {
        const defs: AchievementDefinition[] = [
            {
                id: "1",
                key: "first_egg",
                name: "First Egg",
                emoji: "🥚",
                description: "Create your first Egg.",
                localizations: { it: { name: "Primo Uovo" } },
                metric: "created",
                threshold: 1,
                sort_order: 10
            }
        ];
        const [evaluated] = evaluateAchievements(defs, { ...emptyStats(), created: 1 });
        assert.deepEqual(evaluated.localizations, { it: { name: "Primo Uovo" } });
    });
});
