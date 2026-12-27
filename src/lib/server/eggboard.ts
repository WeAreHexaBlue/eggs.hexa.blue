import type { GuildChannelRatings, GuildRatings, Rating } from "./db/bot-schema";
import { eggAccentHex, eggBadges } from "../web-app";

export const DEFAULT_EGGBOARD_THRESHOLD = 5;
export const MIN_EGGBOARD_THRESHOLD = 1;
export const MAX_EGGBOARD_THRESHOLD = 1000;

export const EGGBOARD_ACCENT_COLOR = 0x1abc9c;
export const EGGBOARD_SECRET_ACCENT_COLOR = 0x00e5ff;
export const EGG_STATS_COMPONENT_ID = 5000;
export const EGGBOARD_HEADER_COMPONENT_ID = 5001;

export function isValidEggboardThreshold(value: unknown): value is number {
    return (
        typeof value === "number" &&
        Number.isSafeInteger(value) &&
        value >= MIN_EGGBOARD_THRESHOLD &&
        value <= MAX_EGGBOARD_THRESHOLD
    );
}

export function normalizeEggboardThreshold(value: unknown): number {
    return isValidEggboardThreshold(value) ? value : DEFAULT_EGGBOARD_THRESHOLD;
}

export function eggAccentColor(egg: {
    secret: boolean;
    rating: Rating;
    eggboard?: boolean;
    event?: { accent_color?: string | null } | null;
}): number {
    return Number.parseInt(eggAccentHex(egg).slice(1), 16);
}

export function shouldPromoteEggboardSecret(
    reactionCount: number,
    threshold: number,
    secretEnabled: boolean
): boolean {
    return Boolean(
        secretEnabled && isValidEggboardThreshold(threshold) && reactionCount >= threshold * 2
    );
}

export function eggTitleMarker(
    egg: {
        secret: boolean;
        rating: Rating;
        eggboard?: boolean;
        event?: { emoji?: string | null } | null;
    },
    base: string
): string {
    const badges = eggBadges(egg).map((b) => b.emoji);
    const eventEmoji = egg.event?.emoji?.trim();
    if (eventEmoji) badges.push(eventEmoji);

    return badges.length > 0 ? `${base} ${badges.join(" ")}` : base;
}

export function formatEggboardHeader(
    reactionCount: number,
    sourceChannelId: bigint | string,
    emoji = "🥚"
): string {
    return `${emoji || "🥚"} **${reactionCount}** · <#${sourceChannelId.toString()}>`;
}

export type EggboardIneligibleReason =
    | "disabled"
    | "same_channel"
    | "bot_or_webhook"
    | "nsfw_to_sfw_board"
    | "already_recorded"
    | "below_threshold";

export function checkEggboardEligibility(input: {
    eggboardChannelId: string | bigint | null | undefined;
    sourceChannelId: string | bigint;
    authorIsBot: boolean;
    authorIsWebhook: boolean;
    sourceIsNsfw: boolean;
    boardIsNsfw: boolean;
    alreadyRecorded: boolean;
    reactionCount: number;
    threshold: number;
}): { eligible: true } | { eligible: false; reason: EggboardIneligibleReason } {
    if (!input.eggboardChannelId) {
        return { eligible: false, reason: "disabled" };
    }

    if (input.sourceChannelId.toString() === input.eggboardChannelId.toString()) {
        return { eligible: false, reason: "same_channel" };
    }

    if (input.authorIsBot || input.authorIsWebhook) {
        return { eligible: false, reason: "bot_or_webhook" };
    }

    if (input.sourceIsNsfw && !input.boardIsNsfw) {
        return { eligible: false, reason: "nsfw_to_sfw_board" };
    }

    if (input.alreadyRecorded) {
        return { eligible: false, reason: "already_recorded" };
    }

    if (input.reactionCount < input.threshold) {
        return { eligible: false, reason: "below_threshold" };
    }

    return { eligible: true };
}

function findOverrideRating(channelRatings: GuildChannelRatings, channelId: string): Rating | null {
    if (channelRatings.safe.includes(channelId)) return "SAFE";
    if (channelRatings.questionable.includes(channelId)) return "QUESTIONABLE";
    if (channelRatings.explicit.includes(channelId)) return "EXPLICIT";
    return null;
}

export function resolveEggboardRating(input: {
    channelRatings: GuildChannelRatings;
    sourceChannelId: string;
    parentChannelId?: string | null;
    sourceIsNsfw: boolean;
    boardIsNsfw: boolean;
    guildRatings: GuildRatings;
}):
    | { ok: true; rating: Rating }
    | { ok: false; reason: "nsfw_to_sfw_board" | "rating_not_allowed" } {
    if (input.sourceIsNsfw && !input.boardIsNsfw) {
        return { ok: false, reason: "nsfw_to_sfw_board" };
    }

    const override =
        findOverrideRating(input.channelRatings, input.sourceChannelId) ??
        (input.parentChannelId
            ? findOverrideRating(input.channelRatings, input.parentChannelId)
            : null);

    const candidate: Rating = override ?? (input.sourceIsNsfw ? "EXPLICIT" : "SAFE");
    const sourceAllowed = input.sourceIsNsfw ? input.guildRatings.nsfw : input.guildRatings.normal;
    const boardAllowed = input.boardIsNsfw ? input.guildRatings.nsfw : input.guildRatings.normal;

    if (!sourceAllowed.includes(candidate) || !boardAllowed.includes(candidate)) {
        return { ok: false, reason: "rating_not_allowed" };
    }

    return { ok: true, rating: candidate };
}
