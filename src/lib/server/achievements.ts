import type {
    AchievementLocalization,
    AchievementLocalizations,
    AchievementMetric,
    EntityLocalizations,
    LocalizedNameDescription
} from "$lib/server/db/bot-schema";

export type {
    AchievementLocalization,
    AchievementLocalizations,
    EntityLocalizations,
    LocalizedNameDescription
};

export const ACHIEVEMENT_METRICS: readonly AchievementMetric[] = [
    "created",
    "created_secret",
    "collected",
    "collected_pct",
    "collected_secret",
    "collected_langs",
    "times_collected",
    "total_vote_score",
    "egg_wins",
    "eggboard_secret_created",
    "wins",
    "steals_count",
    "votes_cast",
    "egg_votes_cast",
    "daily_best_streak",
    "daily_streak"
] as const;

const METRIC_SET = new Set<string>(ACHIEVEMENT_METRICS);

export function isAchievementMetric(value: string): value is AchievementMetric {
    return METRIC_SET.has(value);
}

export interface AchievementDefinition {
    id: string;
    key: string;
    name: string;
    emoji: string;
    description: string | null;
    localizations?: AchievementLocalizations;
    metric: AchievementMetric;
    threshold: number;
    sort_order: number;
    created_at?: string;
}

export const DEFAULT_ACHIEVEMENTS: readonly AchievementDefinition[] = [
    {
        id: "1",
        key: "first_egg",
        name: "First Egg",
        emoji: "🥚",
        description: "Create your first Egg.",
        metric: "created",
        threshold: 1,
        sort_order: 10
    },
    {
        id: "2",
        key: "prolific_creator",
        name: "Creator (10+ Eggs)",
        emoji: "✨",
        description: "Create at least 10 Eggs.",
        metric: "created",
        threshold: 10,
        sort_order: 20
    },
    {
        id: "3",
        key: "collector_10",
        name: "10% Collector",
        emoji: "🧺",
        description: "Collect at least 10% of all Eggs.",
        metric: "collected_pct",
        threshold: 10,
        sort_order: 30
    },
    {
        id: "4",
        key: "collector_25",
        name: "25% Collector",
        emoji: "📦",
        description: "Collect at least 25% of all Eggs.",
        metric: "collected_pct",
        threshold: 25,
        sort_order: 40
    },
    {
        id: "5",
        key: "collector_50",
        name: "50% Collector",
        emoji: "🏅",
        description: "Collect at least 50% of all Eggs.",
        metric: "collected_pct",
        threshold: 50,
        sort_order: 50
    },
    {
        id: "6",
        key: "collector_100",
        name: "100% Collector",
        emoji: "👑",
        description: "Collect every single Egg.",
        metric: "collected_pct",
        threshold: 100,
        sort_order: 60
    },
    {
        id: "7",
        key: "secret_hunter",
        name: "Secret Hunter (10+)",
        emoji: "⭐",
        description: "Collect at least 10 Secret Eggs.",
        metric: "collected_secret",
        threshold: 10,
        sort_order: 70
    },
    {
        id: "8",
        key: "heist_master",
        name: "Heist Master (5+ Steals)",
        emoji: "🥷",
        description: "Steal at least 5 Eggs in challenge battles.",
        metric: "steals_count",
        threshold: 5,
        sort_order: 80
    },
    {
        id: "9",
        key: "eggboard_legend",
        name: "Eggboard Legend",
        emoji: "💎",
        description: "Have a created Egg promoted to Secret on an Eggboard.",
        metric: "eggboard_secret_created",
        threshold: 1,
        sort_order: 90
    },
    {
        id: "10",
        key: "polyglot",
        name: "Polyglot (5+ Langs)",
        emoji: "🌍",
        description: "Collect Eggs from at least 5 different languages.",
        metric: "collected_langs",
        threshold: 5,
        sort_order: 100
    },
    {
        id: "11",
        key: "champion",
        name: "Battler (10+ Wins)",
        emoji: "⚔️",
        description: "Win at least 10 challenge battles.",
        metric: "wins",
        threshold: 10,
        sort_order: 110
    },
    {
        id: "12",
        key: "streak_7",
        name: "7-Day Streak",
        emoji: "🔥",
        description: "Reach a 7-day Daily Egg streak.",
        metric: "daily_best_streak",
        threshold: 7,
        sort_order: 120
    },
    {
        id: "13",
        key: "streak_30",
        name: "30-Day Streak",
        emoji: "🌟",
        description: "Reach a 30-day Daily Egg streak.",
        metric: "daily_best_streak",
        threshold: 30,
        sort_order: 130
    }
];

export interface AchievementStatsInput {
    total_eggs: number;
    collected: number;
    collected_secret: number;
    collected_langs: number;
    created: number;
    created_secret: number;
    times_collected: number;
    total_vote_score: number;
    egg_wins: number;
    eggboard_secret_created: number;
    wins: number;
    steals_count: number;
    votes_cast: number;
    egg_votes_cast: number;
    daily_streak: number;
    daily_best_streak: number;
}

export interface ComputedAchievement {
    id: string;
    key: string;
    name: string;
    emoji: string;
    description: string | null;
    localizations: AchievementLocalizations;
    metric: AchievementMetric;
    unlocked: boolean;
    progress: number;
    target: number;
}

const LOCALE_TAG_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/;

export function normalizeLocaleTag(raw: string): string | null {
    const cleaned = raw.trim().replaceAll("_", "-");
    if (!cleaned || cleaned.length > 16 || !LOCALE_TAG_RE.test(cleaned)) {
        return null;
    }
    try {
        return Intl.getCanonicalLocales(cleaned)[0] ?? cleaned;
    } catch {
        return cleaned;
    }
}

export type EntityLocalizationPatch = Record<
    string,
    { name?: string | null; description?: string | null } | null
>;
export type AchievementLocalizationPatch = EntityLocalizationPatch;

export function mergeEntityLocalizations(
    existing: EntityLocalizations | null | undefined,
    patch: EntityLocalizationPatch,
    opts: { maxNameLength?: number; maxDescriptionLength?: number } = {}
): EntityLocalizations {
    const maxNameLength = opts.maxNameLength ?? 100;
    const maxDescriptionLength = opts.maxDescriptionLength ?? 200;
    const next: EntityLocalizations = {};
    if (existing && typeof existing === "object" && !Array.isArray(existing)) {
        for (const [k, v] of Object.entries(existing)) {
            if (v && typeof v === "object" && !Array.isArray(v)) {
                const copy: LocalizedNameDescription = {};
                if (typeof v.name === "string" && v.name.trim()) copy.name = v.name.trim();
                if (typeof v.description === "string" && v.description.trim()) {
                    copy.description = v.description.trim();
                }
                if (copy.name !== undefined || copy.description !== undefined) {
                    next[k] = copy;
                }
            }
        }
    }

    for (const [rawLang, entry] of Object.entries(patch)) {
        const lang = normalizeLocaleTag(rawLang);
        if (!lang) {
            throw new Error(`Invalid locale code: "${rawLang}".`);
        }

        const lower = lang.toLowerCase();
        let current: LocalizedNameDescription = {};
        for (const existingKey of Object.keys(next)) {
            if (existingKey.toLowerCase() === lower) {
                current = { ...next[existingKey] };
                delete next[existingKey];
            }
        }

        if (entry === null) {
            continue;
        }
        if (typeof entry !== "object" || Array.isArray(entry)) {
            throw new Error(`Invalid localization entry for "${lang}".`);
        }

        if ("name" in entry) {
            if (entry.name === null || entry.name === "") {
                delete current.name;
            } else if (typeof entry.name !== "string") {
                throw new Error(`Localized name for "${lang}" must be a string.`);
            } else {
                const trimmed = entry.name.trim();
                if (!trimmed) {
                    delete current.name;
                } else if (trimmed.length > maxNameLength) {
                    throw new Error(
                        `Localized name for "${lang}" must be between 1 and ${maxNameLength} characters.`
                    );
                } else {
                    current.name = trimmed;
                }
            }
        }

        if ("description" in entry) {
            if (entry.description === null || entry.description === "") {
                delete current.description;
            } else if (typeof entry.description !== "string") {
                throw new Error(`Localized description for "${lang}" must be a string.`);
            } else {
                const trimmed = entry.description.trim();
                if (!trimmed) {
                    delete current.description;
                } else if (trimmed.length > maxDescriptionLength) {
                    throw new Error(
                        `Localized description for "${lang}" must be at most ${maxDescriptionLength} characters.`
                    );
                } else {
                    current.description = trimmed;
                }
            }
        }

        if (current.name !== undefined || current.description !== undefined) {
            next[lang] = current;
        }
    }

    return next;
}

export function mergeAchievementLocalizations(
    existing: AchievementLocalizations | null | undefined,
    patch: AchievementLocalizationPatch
): AchievementLocalizations {
    return mergeEntityLocalizations(existing, patch);
}

export function slugifyAchievementKey(
    name: string,
    metric: AchievementMetric,
    threshold: number
): string {
    const slug = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 48);

    return slug || `custom_${metric}_${threshold}`;
}

export function evaluateAchievements(
    definitions: readonly AchievementDefinition[],
    stats: AchievementStatsInput
): ComputedAchievement[] {
    const pct =
        stats.total_eggs > 0
            ? Math.min(100, Math.floor((stats.collected / stats.total_eggs) * 100))
            : 0;

    return definitions.map((def) => {
        const target = Math.max(1, Math.trunc(def.threshold));

        if (def.metric === "collected_pct") {
            const unlocked =
                target >= 100
                    ? stats.total_eggs > 0 && stats.collected >= stats.total_eggs
                    : stats.total_eggs > 0 && pct >= target;
            return {
                id: def.id,
                key: def.key,
                name: def.name,
                emoji: def.emoji,
                description: def.description,
                localizations: def.localizations ?? {},
                metric: def.metric,
                unlocked,
                progress: Math.min(pct, target),
                target
            };
        }

        const raw = Math.max(0, Number(stats[def.metric] ?? 0));
        return {
            id: def.id,
            key: def.key,
            name: def.name,
            emoji: def.emoji,
            description: def.description,
            localizations: def.localizations ?? {},
            metric: def.metric,
            unlocked: raw >= target,
            progress: Math.min(raw, target),
            target
        };
    });
}
