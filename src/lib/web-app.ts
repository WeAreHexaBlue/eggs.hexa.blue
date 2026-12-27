import type { EggEmbedPreview, Rating } from "./server/db/bot-schema";

export const DISCORD_APP_ID = "886686500845138041";
export const DISCORD_DISCOVERY_URL = `https://discord.com/discovery/applications/${DISCORD_APP_ID}`;
export const DISCORD_STORE_URL = `https://discord.com/discovery/applications/${DISCORD_APP_ID}/store`;
export const DISCORD_SUPPORT_URL = "https://discord.gg/G9vfEZGZnT";
export const GITHUB_REPO_URL = "https://github.com/WeAreHexaBlue/ServerEggs";
export const KOFI_URL = "https://ko-fi.com/hexablue";

export const DEFAULT_EMBED_ACCENT_COLOR = 0x5965f2;
export const SUPPORTER_EMBED_ACCENT_COLOR = 0x38bdf8;
export const SHOWDOWN_EMBED_ACCENT_COLOR = 0xfbbf24;

export const EXPLICIT_COOKIE_NAME = "seggs_explicit";
export const DAILY_COLLAPSED_COOKIE_NAME = "seggs_daily_collapsed";

export const EGG_SORT_OPTIONS = ["newest", "oldest", "top_voted", "most_collected"] as const;
export type EggSortOption = (typeof EGG_SORT_OPTIONS)[number];

export interface EggPresentationInput {
    secret: boolean;
    rating: Rating;
    eggboard?: boolean;
    pending_scan?: boolean;
    event?: { emoji?: string | null; accent_color?: string | null } | null;
}

export interface EggBadge {
    key: "eggboard" | "secret" | "explicit" | "questionable" | "pending";
    emoji: string;
}

export type WebMediaKind = "image" | "video" | "embed" | "link" | "none";

export interface WebMediaInput {
    media_url?: string | null;
    media_filename?: string | null;
    attach_link?: string | null;
    embed_preview?: EggEmbedPreview | null;
}

export interface ClassifiedWebMedia {
    kind: WebMediaKind;
    url: string | null;
    posterUrl: string | null;
    directMediaUrl: string | null;
}

const VIDEO_EXTS = new Set([".mp4", ".webm", ".mov", ".m4v"]);
const IMAGE_EXTS = new Set([".webp", ".png", ".jpg", ".jpeg", ".gif", ".avif"]);

const CRAWLER_UA_REGEX =
    /\b(googlebot|bingbot|bingpreview|slurp|duckduckbot|baiduspider|yandexbot|sogou|exabot|facebot|facebookexternalhit|ia_archiver|discordbot|twitterbot|telegrambot|slackbot|whatsapp|linkedinbot|pinterestbot|applebot|semrushbot|ahrefsbot|mj12bot|dotbot|petalbot|bytespider|gptbot|claudebot|anthropic-ai|ccbot|crawler|spider)\b|curl\/|wget\/|python-requests|go-http-client|headlesschrome/i;

function urlExtension(raw: string | null | undefined): string {
    if (!raw) return "";
    const clean = raw.split("?")[0]?.split("#")[0]?.toLowerCase() ?? "";
    const dot = clean.lastIndexOf(".");
    return dot >= 0 ? clean.slice(dot) : "";
}

export function isVideoUrl(raw: string | null | undefined): boolean {
    return VIDEO_EXTS.has(urlExtension(raw));
}

export function isImageUrl(raw: string | null | undefined): boolean {
    return IMAGE_EXTS.has(urlExtension(raw));
}

export function normalizeEggSort(value: string | null | undefined): EggSortOption {
    return (EGG_SORT_OPTIONS as readonly string[]).includes(value ?? "")
        ? (value as EggSortOption)
        : "newest";
}

const EVENT_HEX_RE = /^#?([0-9a-f]{6})$/i;

function normalizeEventHex(raw: string | null | undefined): string | null {
    const match = EVENT_HEX_RE.exec(raw?.trim() ?? "");
    return match ? `#${match[1].toLowerCase()}` : null;
}

export function eggAccentHex(egg: EggPresentationInput): string {
    if (egg.secret && egg.rating === "EXPLICIT") return "#eb459e";
    if (egg.secret && egg.eggboard) return "#00e5ff";
    if (egg.secret) return "#fee75c";
    if (egg.rating === "EXPLICIT") return "#ed4245";
    const eventColor = normalizeEventHex(egg.event?.accent_color);
    if (eventColor) {
        if (egg.eggboard) return "#1abc9c";
        return eventColor;
    }
    if (egg.rating === "QUESTIONABLE") return "#e67e22";
    if (egg.eggboard) return "#1abc9c";
    return "#5865f2";
}

export function eggBadges(egg: EggPresentationInput): EggBadge[] {
    const badges: EggBadge[] = [];
    if (egg.eggboard) badges.push({ key: "eggboard", emoji: "🍳" });
    if (egg.secret) badges.push({ key: "secret", emoji: "⭐" });
    if (egg.rating === "EXPLICIT") {
        badges.push({ key: "explicit", emoji: "🌶️" });
    } else if (egg.rating === "QUESTIONABLE") {
        badges.push({ key: "questionable", emoji: "⚠️" });
    }
    if (egg.pending_scan) badges.push({ key: "pending", emoji: "🛡️" });
    return badges;
}

export function shouldMaskMedia(rating: Rating): boolean {
    return rating === "QUESTIONABLE" || rating === "EXPLICIT";
}

export function buildAllowedRatings(showExplicit: boolean): Rating[] {
    return showExplicit ? ["SAFE", "QUESTIONABLE", "EXPLICIT"] : ["SAFE", "QUESTIONABLE"];
}

export function isCrawlerUserAgent(userAgent: string | null | undefined): boolean {
    if (!userAgent) return false;
    return CRAWLER_UA_REGEX.test(userAgent);
}

export function resolveExplicitPreference(
    cookieValue: string | null | undefined,
    userAgent: string | null | undefined
): boolean {
    if (isCrawlerUserAgent(userAgent)) return false;
    return cookieValue === "1" || cookieValue === "true";
}

export function isSafeHttpUrl(raw: string | null | undefined): boolean {
    if (!raw) return false;
    try {
        const parsed = new URL(raw);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
        return false;
    }
}

export function resolveDailyCollapsed(cookieValue: string | null | undefined): boolean {
    return cookieValue === "1" || cookieValue === "true";
}

export function setDailyCollapsedCookie(collapsed: boolean): void {
    if (typeof document === "undefined") return;
    const value = collapsed ? "1" : "0";
    const secure = location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${DAILY_COLLAPSED_COOKIE_NAME}=${value}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}

export function setExplicitCookie(enabled: boolean): void {
    if (typeof document === "undefined") return;
    const value = enabled ? "1" : "0";
    const secure = location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${EXPLICIT_COOKIE_NAME}=${value}; Path=/; Max-Age=2592000; SameSite=Lax${secure}`;
}

function safeExternalOrNull(raw: string | null | undefined): string | null {
    return isSafeHttpUrl(raw) ? (raw as string) : null;
}

export function classifyWebMedia(egg: WebMediaInput): ClassifiedWebMedia {
    if (egg.media_url) {
        const isSafeLocal = egg.media_url.startsWith("/api/v1/media/");
        const safeUrl = isSafeLocal ? egg.media_url : safeExternalOrNull(egg.media_url);
        if (safeUrl) {
            const probe = egg.media_filename ?? safeUrl;
            return {
                kind: isVideoUrl(probe) ? "video" : "image",
                url: safeUrl,
                posterUrl: null,
                directMediaUrl: safeUrl
            };
        }
    }

    const preview = egg.embed_preview;
    if (preview && !preview.failed) {
        const direct = safeExternalOrNull(preview.direct_media_url);
        const poster = safeExternalOrNull(preview.thumbnail_url);
        const pageUrl = safeExternalOrNull(egg.attach_link) ?? safeExternalOrNull(preview.url);
        if (direct && isVideoUrl(direct)) {
            return {
                kind: "video",
                url: direct,
                posterUrl: poster,
                directMediaUrl: direct
            };
        }
        if (pageUrl || poster || direct) {
            return {
                kind: "embed",
                url: pageUrl,
                posterUrl: poster,
                directMediaUrl: direct
            };
        }
    }

    const safeLink = safeExternalOrNull(egg.attach_link);
    if (safeLink) {
        if (isVideoUrl(safeLink)) {
            return {
                kind: "video",
                url: safeLink,
                posterUrl: null,
                directMediaUrl: safeLink
            };
        }
        if (isImageUrl(safeLink)) {
            return {
                kind: "image",
                url: safeLink,
                posterUrl: null,
                directMediaUrl: safeLink
            };
        }
        return {
            kind: "link",
            url: safeLink,
            posterUrl: null,
            directMediaUrl: null
        };
    }

    return {
        kind: "none",
        url: null,
        posterUrl: null,
        directMediaUrl: null
    };
}

export function formatCountdown(
    endsAtIso: string,
    nowMs = Date.now()
): { ended: boolean; totalSeconds: number; label: string } {
    const targetMs = new Date(endsAtIso).getTime();
    if (!Number.isFinite(targetMs)) {
        return { ended: true, totalSeconds: 0, label: "00:00" };
    }
    const diffMs = targetMs - nowMs;
    if (diffMs <= 0) {
        return { ended: true, totalSeconds: 0, label: "00:00" };
    }

    const totalSeconds = Math.ceil(diffMs / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    const mm = String(minutes).padStart(2, "0");
    const ss = String(seconds).padStart(2, "0");
    const label = hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;

    return { ended: false, totalSeconds, label };
}

export function isBattleEffectivelyOpen(
    status: string,
    endsAtIso: string,
    nowMs = Date.now()
): boolean {
    return status === "OPEN" && !formatCountdown(endsAtIso, nowMs).ended;
}
