export const DAILY_WEEKLY_FREEZES = 2;
export const DAILY_STREAK_MILESTONE = 7;
export const DAILY_BASE_SECRET_CHANCE = 0.02;
export const DAILY_SUPPORTER_SECRET_CHANCE = 0.25;
export const DAILY_MILESTONE_SECRET_CHANCE = 0.25;
export const DAILY_SUPPORTER_MILESTONE_SECRET_CHANCE = 0.5;

const MS_PER_UTC_DAY = 24 * 60 * 60 * 1000;
const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function utcDateKey(date: Date): string {
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, "0");
    const day = String(date.getUTCDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}

function parseUtcDateKeyMs(dateKey: string): number {
    const match = DATE_KEY_RE.exec(dateKey);
    if (!match) return Number.NaN;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    return Date.UTC(year, month - 1, day);
}

export function diffUtcDays(prevDateKey: string, currDateKey: string): number {
    const prevMs = parseUtcDateKeyMs(prevDateKey);
    const currMs = parseUtcDateKeyMs(currDateKey);
    if (!Number.isFinite(prevMs) || !Number.isFinite(currMs)) {
        throw new Error(`Invalid UTC date key: ${prevDateKey} -> ${currDateKey}`);
    }
    return Math.round((currMs - prevMs) / MS_PER_UTC_DAY);
}

export function nextUtcMidnightIso(now: Date): string {
    return new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0)
    ).toISOString();
}

export function isoUtcWeekKey(date: Date): string {
    const tmp = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    const dayNum = tmp.getUTCDay() || 7;
    tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
    const weekNum = Math.ceil(((tmp.getTime() - yearStart.getTime()) / MS_PER_UTC_DAY + 1) / 7);
    return `${tmp.getUTCFullYear()}-W${String(weekNum).padStart(2, "0")}`;
}

export function effectiveLastClaimDate(user: {
    dailyLastClaimDate?: string | null;
    lastDailyAt?: string | null;
}): string | null {
    if (user.dailyLastClaimDate && DATE_KEY_RE.test(user.dailyLastClaimDate)) {
        return user.dailyLastClaimDate;
    }
    if (user.lastDailyAt) {
        const parsed = new Date(user.lastDailyAt);
        if (Number.isFinite(parsed.getTime())) {
            return utcDateKey(parsed);
        }
    }
    return null;
}

export function dailySecretChance(isSupporter: boolean, isMilestone: boolean): number {
    if (isMilestone) {
        return isSupporter
            ? DAILY_SUPPORTER_MILESTONE_SECRET_CHANCE
            : DAILY_MILESTONE_SECRET_CHANCE;
    }
    return isSupporter ? DAILY_SUPPORTER_SECRET_CHANCE : DAILY_BASE_SECRET_CHANCE;
}

export interface StreakTransitionInput {
    prevClaimDate: string | null;
    currentStreak: number;
    bestStreak: number;
    freezeWeek: string | null;
    freezesUsed: number;
    isSupporter: boolean;
    now?: Date;
}

export interface StreakTransitionResult {
    alreadyClaimed: boolean;
    today: string;
    freezeWeek: string;
    nextStreak: number;
    nextBestStreak: number;
    freezesConsumed: number;
    nextFreezesUsed: number;
    freezesRemaining: number;
    streakBroken: boolean;
    isMilestone: boolean;
    secretChance: number;
}

export function computeStreakTransition(input: StreakTransitionInput): StreakTransitionResult {
    const now = input.now ?? new Date();
    const today = utcDateKey(now);
    const currentWeek = isoUtcWeekKey(now);
    const usedThisWeek = input.freezeWeek === currentWeek ? Math.max(0, input.freezesUsed) : 0;
    const availableFreezes = input.isSupporter
        ? Math.max(0, DAILY_WEEKLY_FREEZES - usedThisWeek)
        : 0;

    if (input.prevClaimDate !== null && diffUtcDays(input.prevClaimDate, today) <= 0) {
        const streak = Math.max(input.currentStreak, 1);
        const isMilestone = streak > 0 && streak % DAILY_STREAK_MILESTONE === 0;
        return {
            alreadyClaimed: true,
            today,
            freezeWeek: currentWeek,
            nextStreak: streak,
            nextBestStreak: Math.max(input.bestStreak, streak),
            freezesConsumed: 0,
            nextFreezesUsed: usedThisWeek,
            freezesRemaining: availableFreezes,
            streakBroken: false,
            isMilestone,
            secretChance: dailySecretChance(input.isSupporter, isMilestone)
        };
    }

    let nextStreak: number;
    let freezesConsumed = 0;
    let streakBroken = false;

    if (input.prevClaimDate === null) {
        nextStreak = 1;
    } else {
        const gap = diffUtcDays(input.prevClaimDate, today);
        if (gap === 1) {
            nextStreak = Math.max(1, input.currentStreak) + 1;
        } else {
            const missedDays = gap - 1;
            if (input.isSupporter && input.currentStreak > 0 && missedDays <= availableFreezes) {
                freezesConsumed = missedDays;
                nextStreak = input.currentStreak + 1;
            } else {
                nextStreak = 1;
                streakBroken = input.currentStreak > 0;
            }
        }
    }

    const nextFreezesUsed = usedThisWeek + freezesConsumed;
    const freezesRemaining = input.isSupporter
        ? Math.max(0, DAILY_WEEKLY_FREEZES - nextFreezesUsed)
        : 0;
    const isMilestone = nextStreak > 0 && nextStreak % DAILY_STREAK_MILESTONE === 0;

    return {
        alreadyClaimed: false,
        today,
        freezeWeek: currentWeek,
        nextStreak,
        nextBestStreak: Math.max(input.bestStreak, nextStreak),
        freezesConsumed,
        nextFreezesUsed,
        freezesRemaining,
        streakBroken,
        isMilestone,
        secretChance: dailySecretChance(input.isSupporter, isMilestone)
    };
}

export interface DailyStatus {
    today_utc: string;
    claimed_today: boolean;
    can_claim: boolean;
    can_reroll: boolean;
    rerolled_today: boolean;
    is_supporter: boolean;
    streak: number;
    best_streak: number;
    daily_egg_id: number | null;
    freezes_remaining: number;
    freezes_max: number;
    freezes_needed: number;
    next_claim_streak: number;
    next_claim_is_milestone: boolean;
    next_claim_secret_chance: number;
    next_reset_at: string;
}

export interface DailyUserFields {
    dailyLastClaimDate?: string | null;
    lastDailyAt?: string | null;
    dailyStreak: number;
    dailyBestStreak: number;
    dailyEggId?: number | null;
    dailyRerollDate?: string | null;
    dailyFreezeWeek?: string | null;
    dailyFreezesUsed: number;
}

export function computeDailyStatus(
    user: DailyUserFields,
    isSupporter: boolean,
    now: Date = new Date()
): DailyStatus {
    const today = utcDateKey(now);
    const currentWeek = isoUtcWeekKey(now);
    const usedThisWeek =
        user.dailyFreezeWeek === currentWeek ? Math.max(0, user.dailyFreezesUsed) : 0;
    const availableFreezes = isSupporter ? Math.max(0, DAILY_WEEKLY_FREEZES - usedThisWeek) : 0;
    const prevClaimDate = effectiveLastClaimDate(user);
    const claimedToday = prevClaimDate !== null && diffUtcDays(prevClaimDate, today) <= 0;

    let streak = 0;
    let freezesNeeded = 0;

    if (claimedToday) {
        streak = Math.max(user.dailyStreak, 1);
    } else if (prevClaimDate !== null) {
        const gap = diffUtcDays(prevClaimDate, today);
        if (gap === 1) {
            streak = user.dailyStreak;
        } else if (gap > 1 && isSupporter && user.dailyStreak > 0 && gap - 1 <= availableFreezes) {
            streak = user.dailyStreak;
            freezesNeeded = gap - 1;
        } else {
            streak = 0;
        }
    }

    const rerolledToday = user.dailyRerollDate === today;
    const dailyEggId = claimedToday ? (user.dailyEggId ?? null) : null;
    const canReroll = claimedToday && isSupporter && !rerolledToday && dailyEggId !== null;
    const nextClaimStreak = streak + 1;
    const nextClaimIsMilestone =
        nextClaimStreak > 0 && nextClaimStreak % DAILY_STREAK_MILESTONE === 0;

    return {
        today_utc: today,
        claimed_today: claimedToday,
        can_claim: !claimedToday,
        can_reroll: canReroll,
        rerolled_today: rerolledToday,
        is_supporter: isSupporter,
        streak,
        best_streak: Math.max(user.dailyBestStreak, streak),
        daily_egg_id: dailyEggId,
        freezes_remaining: availableFreezes,
        freezes_max: isSupporter ? DAILY_WEEKLY_FREEZES : 0,
        freezes_needed: freezesNeeded,
        next_claim_streak: nextClaimStreak,
        next_claim_is_milestone: nextClaimIsMilestone,
        next_claim_secret_chance: dailySecretChance(isSupporter, nextClaimIsMilestone),
        next_reset_at: nextUtcMidnightIso(now)
    };
}
