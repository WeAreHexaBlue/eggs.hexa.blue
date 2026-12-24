export const DEFAULT_EGGBOARD_EMOJI = "🥚";
export const BOOST_SWITCH_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

export const TIER1_AUTO_DROP_INTERVALS = [24, 12, 6] as const;
export const TIER2_AUTO_DROP_INTERVALS = [24, 12, 6, 3] as const;
export const ALL_AUTO_DROP_INTERVALS = [3, 6, 12, 24] as const;

export type BoostTier = 0 | 1 | 2;
export type AutoDropIntervalHours = (typeof ALL_AUTO_DROP_INTERVALS)[number];

export interface UserBoostStatus {
    user_id: string;
    guild_id: string;
    switched_at: string;
    can_switch_free_at: string;
    guild_boost_count: number;
    guild_boost_tier: BoostTier;
    paused: boolean;
}

export function buildUserBoostStatus(input: {
    userId: string;
    guildId: string;
    switchedAt: string;
    isSupporter: boolean;
    guildBoostCount: number;
    nowMs?: number;
}): UserBoostStatus {
    const switchedMs = new Date(input.switchedAt).getTime();
    const fallbackMs = input.nowMs ?? Date.now();
    const canSwitchFreeAt = new Date(
        (Number.isFinite(switchedMs) ? switchedMs : fallbackMs) + BOOST_SWITCH_COOLDOWN_MS
    ).toISOString();

    return {
        user_id: input.userId,
        guild_id: input.guildId,
        switched_at: input.switchedAt,
        can_switch_free_at: canSwitchFreeAt,
        guild_boost_count: input.guildBoostCount,
        guild_boost_tier: computeBoostTier(input.guildBoostCount),
        paused: !input.isSupporter
    };
}

const CUSTOM_DISCORD_EMOJI_RE = /^<a?:[A-Za-z0-9_]{2,32}:\d{15,22}>$/;
const ASCII_WORD_RE = /[A-Za-z0-9]/;

export function computeBoostTier(activeBoostCount: number): BoostTier {
    if (activeBoostCount >= 2) return 2;
    if (activeBoostCount >= 1) return 1;
    return 0;
}

export function guildRateLimitMultiplier(tier: BoostTier): number {
    if (tier === 2) return 2.0;
    if (tier === 1) return 1.5;
    return 1.0;
}

export function allowedAutoDropIntervals(tier: BoostTier): readonly AutoDropIntervalHours[] {
    if (tier === 2) return TIER2_AUTO_DROP_INTERVALS;
    if (tier === 1) return TIER1_AUTO_DROP_INTERVALS;
    return [];
}

export function isValidAutoDropInterval(value: unknown): value is AutoDropIntervalHours {
    return (
        typeof value === "number" &&
        Number.isSafeInteger(value) &&
        (ALL_AUTO_DROP_INTERVALS as readonly number[]).includes(value)
    );
}

export function effectiveAutoDropInterval(
    savedHours: number | null | undefined,
    tier: BoostTier
): AutoDropIntervalHours | null {
    if (tier === 0 || !isValidAutoDropInterval(savedHours)) return null;
    if (tier === 1 && savedHours === 3) return 6;
    return savedHours;
}

export function effectiveEggboardEmoji(
    savedEmoji: string | null | undefined,
    tier: BoostTier
): string {
    const clean = savedEmoji?.trim();
    if (tier === 0 || !clean) return DEFAULT_EGGBOARD_EMOJI;
    return clean;
}

export function parseCustomDiscordEmojiId(raw: string): string | null {
    const match = /^<a?:[A-Za-z0-9_]{2,32}:(\d{15,22})>$/.exec(raw.trim());
    return match ? match[1] : null;
}

export function isValidEggboardEmojiInput(raw: string): boolean {
    const clean = raw.trim();
    if (!clean || clean.length > 64) return false;
    if (CUSTOM_DISCORD_EMOJI_RE.test(clean)) return true;
    // Reject whitespace, ASCII alphanumerics, punctuation-only tokens, or long strings
    if (/\s/.test(clean) || ASCII_WORD_RE.test(clean)) return false;
    if (/[<>[\]{}()\\/:;,.!?@#$%^&*+=|~`"']/.test(clean)) return false;
    return [...clean].length <= 16;
}

export function canSwitchBoost(
    switchedAtIso: string | null | undefined,
    targetGuildId: string,
    currentGuildId: string | null | undefined,
    botInOldGuild: boolean,
    nowMs = Date.now()
): { allowed: true } | { allowed: false; next_switch_at: string } {
    if (!currentGuildId || currentGuildId === targetGuildId || !botInOldGuild || !switchedAtIso) {
        return { allowed: true };
    }
    const switchedMs = new Date(switchedAtIso).getTime();
    if (!Number.isFinite(switchedMs)) {
        return { allowed: true };
    }
    const freeAtMs = switchedMs + BOOST_SWITCH_COOLDOWN_MS;
    if (nowMs >= freeAtMs) {
        return { allowed: true };
    }
    return { allowed: false, next_switch_at: new Date(freeAtMs).toISOString() };
}

export function isAutoDropDue(
    lastAtIso: string | null | undefined,
    intervalHours: AutoDropIntervalHours | null,
    nowMs = Date.now()
): boolean {
    if (!intervalHours) return false;
    if (!lastAtIso) return true;
    const lastMs = new Date(lastAtIso).getTime();
    if (!Number.isFinite(lastMs)) return true;
    return nowMs - lastMs >= intervalHours * 60 * 60 * 1000;
}
