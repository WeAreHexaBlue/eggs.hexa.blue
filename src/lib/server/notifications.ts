import type { NotificationKind } from "$lib/server/db/bot-schema";

export const COLLECTION_MILESTONES = [10, 50, 100, 500] as const;
export const VOTE_MILESTONES = [10, 25, 50, 100] as const;
export const BATTLE_WIN_MILESTONES = [1, 5, 10, 25] as const;

export interface NotificationPreferences {
    notifyWeb: boolean;
    notifyDm: boolean;
    notifyCollections: boolean;
    notifyVotes: boolean;
    notifyEggboardSecret: boolean;
    notifyBattleWins: boolean;
}

export function crossedMilestone(value: number, milestones: readonly number[]): number | null {
    if (!Number.isFinite(value) || value <= 0) return null;
    let best: number | null = null;
    for (const m of milestones) {
        if (value >= m && (best === null || m > best)) {
            best = m;
        }
    }
    return best;
}

export function isMilestoneEnabled(
    prefs: NotificationPreferences,
    kind: NotificationKind
): boolean {
    switch (kind) {
        case "collection_milestone":
            return prefs.notifyCollections;
        case "vote_milestone":
            return prefs.notifyVotes;
        case "eggboard_secret":
            return prefs.notifyEggboardSecret;
        case "battle_win_milestone":
            return prefs.notifyBattleWins;
    }
}

export function shouldCreateNotification(
    prefs: NotificationPreferences,
    kind: NotificationKind
): boolean {
    return isMilestoneEnabled(prefs, kind) && (prefs.notifyWeb || prefs.notifyDm);
}
