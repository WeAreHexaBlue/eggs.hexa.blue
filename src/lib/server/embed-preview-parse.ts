import { escapeDiscordMarkdown } from "$lib/discord-markdown";
import { isSafeHttpUrl } from "$lib/media-types";
import type { EggEmbedPreview } from "./db/bot-schema";

export const SUPPORTED_FILETYPE_REGEX =
    /\.(gif|png|jpg|jpeg|webp|mp4|webm|mp3|ogg|wav|opus|m4a)(?:[?#].*)?$/i;
const AUDIO_FILETYPE_REGEX = /\.(mp3|ogg|wav|opus|m4a)(?:[?#].*)?$/i;

export interface HtmlMediaCandidates {
    video: string | null;
    audio: string | null;
    image: string | null;
    gif: string | null;
}

export interface HtmlEmbedMeta {
    title: string | null;
    description: string | null;
    siteName: string | null;
    authorName: string | null;
    thumbnailUrl: string | null;
    oEmbedUrl: string | null;
    hasActivityPub: boolean;
}

export function unescapeHtmlEntities(value: string): string {
    return value
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">")
        .replaceAll("&quot;", '"')
        .replaceAll("&#39;", "'")
        .replaceAll("&#x27;", "'")
        .replaceAll("&apos;", "'")
        .replaceAll("&nbsp;", " ")
        .replace(/&#(\d+);/g, (_, dec: string) => {
            const code = Number(dec);
            return Number.isFinite(code) && code > 0 && code <= 0x10ffff
                ? String.fromCodePoint(code)
                : _;
        })
        .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
            const code = parseInt(hex, 16);
            return Number.isFinite(code) && code > 0 && code <= 0x10ffff
                ? String.fromCodePoint(code)
                : _;
        })
        .replaceAll("&amp;", "&");
}

export function sanitizeHttpUrl(
    rawUrl: string | null | undefined,
    baseUrl?: string,
    opts: { disallowSvg?: boolean; unescape?: boolean } = {}
): string | null {
    if (!rawUrl) return null;
    const trimmed = opts.unescape ? unescapeHtmlEntities(rawUrl.trim()) : rawUrl.trim();
    if (!trimmed) return null;

    if (baseUrl && !/^(?:https?:\/\/|\/\/|\/|\.\.?\/)/i.test(trimmed)) {
        return null;
    }

    let parsed: URL;
    try {
        parsed = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    } catch {
        return null;
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;

    const finalUrl = parsed.toString();
    if (finalUrl.length > 2000) return null;

    if (opts.disallowSvg && /\.svgz?$/i.test(parsed.pathname)) {
        return null;
    }

    return finalUrl;
}

function readTagAttributes(tag: string): Record<string, string> {
    const attrs: Record<string, string> = {};
    for (const match of tag.matchAll(
        /([a-zA-Z0-9:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g
    )) {
        const key = match[1].toLowerCase();
        const val = match[2] ?? match[3] ?? match[4] ?? "";
        attrs[key] = unescapeHtmlEntities(val.trim());
    }
    return attrs;
}

function cleanTextField(value: string | null | undefined, maxLen: number): string | null {
    if (!value) return null;
    const collapsed = value.replace(/\s+/g, " ").trim();
    if (!collapsed) return null;
    if (collapsed.length <= maxLen) return collapsed;
    return `${collapsed.slice(0, maxLen - 1)}…`;
}

export function cleanAuthorField(value: string | null | undefined): string | null {
    const cleaned = cleanTextField(value, 80);
    if (!cleaned || cleaned === "@") return null;
    return cleaned;
}

export function isExpiringMediaUrlExpired(
    rawUrl: string | null | undefined,
    nowMs = Date.now()
): boolean {
    if (!rawUrl) return false;
    let parsed: URL;
    try {
        parsed = new URL(rawUrl);
    } catch {
        return false;
    }

    for (const [rawKey, rawVal] of parsed.searchParams.entries()) {
        const key = rawKey.toLowerCase();
        const val = rawVal.trim();
        if (key === "expires" || key === "x-expires") {
            if (/^\d+$/.test(val)) {
                const num = Number(val);
                if (Number.isFinite(num)) {
                    const expiryMs = num >= 1e12 ? num : num * 1000;
                    if (expiryMs <= nowMs + 60_000) return true;
                }
            }
        } else if (key === "ex") {
            if (/^[0-9a-f]{6,12}$/i.test(val)) {
                const sec = parseInt(val, 16);
                if (Number.isFinite(sec) && sec * 1000 <= nowMs + 60_000) {
                    return true;
                }
            }
        }
    }

    return false;
}

export function extractHtmlMediaAndMeta(
    html: string,
    baseUrl: string
): {
    candidates: HtmlMediaCandidates;
    meta: HtmlEmbedMeta;
} {
    const candidates: HtmlMediaCandidates = {
        video: null,
        audio: null,
        image: null,
        gif: null
    };
    const meta: HtmlEmbedMeta = {
        title: null,
        description: null,
        siteName: null,
        authorName: null,
        thumbnailUrl: null,
        oEmbedUrl: null,
        hasActivityPub: false
    };

    let pendingOgVideo: string | null = null;
    let pendingOgVideoMime: string | null = null;
    let pendingStreamVideo: string | null = null;
    let pendingStreamVideoMime: string | null = null;

    const isSupportedVideoMime = (mime: string) => {
        const lowered = mime.trim().toLowerCase();
        return lowered.startsWith("video/mp4") || lowered.startsWith("video/webm");
    };

    for (const tagMatch of html.matchAll(/<meta\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gi)) {
        const attrs = readTagAttributes(tagMatch[0]);
        const prop = (attrs.property || attrs.name || attrs.itemprop || "").toLowerCase();
        const content = attrs.content;
        if (!prop || !content) continue;

        if (prop === "og:video" || prop === "og:video:url" || prop === "og:video:secure_url") {
            const normalized = sanitizeHttpUrl(content, baseUrl);
            if (normalized) {
                if (
                    SUPPORTED_FILETYPE_REGEX.test(normalized) &&
                    !AUDIO_FILETYPE_REGEX.test(normalized)
                ) {
                    candidates.video = candidates.video ?? normalized;
                } else if (pendingOgVideoMime && isSupportedVideoMime(pendingOgVideoMime)) {
                    candidates.video = candidates.video ?? normalized;
                    pendingOgVideoMime = null;
                }
                pendingOgVideo = normalized;
            }
        } else if (prop === "og:video:type") {
            if (pendingOgVideo) {
                if (isSupportedVideoMime(content)) {
                    candidates.video = candidates.video ?? pendingOgVideo;
                }
                pendingOgVideo = null;
                pendingOgVideoMime = null;
            } else {
                pendingOgVideoMime = content;
            }
        } else if (prop === "twitter:player:stream") {
            const normalized = sanitizeHttpUrl(content, baseUrl);
            if (normalized) {
                if (
                    SUPPORTED_FILETYPE_REGEX.test(normalized) &&
                    !AUDIO_FILETYPE_REGEX.test(normalized)
                ) {
                    candidates.video = candidates.video ?? normalized;
                } else if (
                    pendingStreamVideoMime &&
                    isSupportedVideoMime(pendingStreamVideoMime)
                ) {
                    candidates.video = candidates.video ?? normalized;
                    pendingStreamVideoMime = null;
                }
                pendingStreamVideo = normalized;
            }
        } else if (prop === "twitter:player:stream:content_type") {
            if (pendingStreamVideo) {
                if (isSupportedVideoMime(content)) {
                    candidates.video = candidates.video ?? pendingStreamVideo;
                }
                pendingStreamVideo = null;
                pendingStreamVideoMime = null;
            } else {
                pendingStreamVideoMime = content;
            }
        } else if (
            prop === "og:audio" ||
            prop === "og:audio:url" ||
            prop === "og:audio:secure_url"
        ) {
            const normalized = sanitizeHttpUrl(content, baseUrl);
            if (normalized && SUPPORTED_FILETYPE_REGEX.test(normalized) && !candidates.audio) {
                candidates.audio = normalized;
            }
        } else if (
            prop === "og:image" ||
            prop === "og:image:url" ||
            prop === "og:image:secure_url" ||
            prop === "twitter:image" ||
            prop === "twitter:image:src"
        ) {
            const normalized = sanitizeHttpUrl(content, baseUrl, { disallowSvg: true });
            if (normalized) {
                if (!meta.thumbnailUrl) meta.thumbnailUrl = normalized;
                if (SUPPORTED_FILETYPE_REGEX.test(normalized)) {
                    if (!candidates.image) candidates.image = normalized;
                    if (!candidates.gif && /\.gif(?:[?#].*)?$/i.test(normalized)) {
                        candidates.gif = normalized;
                    }
                }
            }
        } else if (prop === "og:title" || prop === "twitter:title") {
            if (!meta.title || prop === "og:title") {
                meta.title = cleanTextField(content, 200);
            }
        } else if (
            prop === "og:description" ||
            prop === "twitter:description" ||
            prop === "description"
        ) {
            if (!meta.description || prop === "og:description") {
                meta.description = cleanTextField(content, 220);
            }
        } else if (prop === "og:site_name") {
            if (!meta.siteName) meta.siteName = cleanTextField(content, 60);
        } else if (prop === "author" || prop === "article:author" || prop === "twitter:creator") {
            if (!meta.authorName) meta.authorName = cleanAuthorField(content);
        }
    }

    if (!meta.title) {
        const titleMatch = /<title\b[^<>]*>([\s\S]*?)<\/title>/i.exec(html);
        if (titleMatch) {
            meta.title = cleanTextField(unescapeHtmlEntities(titleMatch[1]), 200);
        }
    }

    for (const linkMatch of html.matchAll(/<link\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gi)) {
        const attrs = readTagAttributes(linkMatch[0]);
        const rel = (attrs.rel || "").toLowerCase().split(/\s+/);
        const type = (attrs.type || "").toLowerCase();
        if (type.includes("application/activity+json")) {
            meta.hasActivityPub = true;
        }
        if (
            !meta.oEmbedUrl &&
            rel.includes("alternate") &&
            type.includes("json+oembed") &&
            attrs.href
        ) {
            const href = sanitizeHttpUrl(attrs.href, baseUrl);
            if (href) {
                meta.oEmbedUrl = href;
            }
        }
    }

    return { candidates, meta };
}

export function parseOEmbedJson(data: unknown, originalUrl: string): Partial<EggEmbedPreview> {
    if (!data || typeof data !== "object") return {};
    const record = data as Record<string, unknown>;

    const str = (key: string) => (typeof record[key] === "string" ? (record[key] as string) : null);

    const rawTitle = cleanTextField(str("title"), 200);
    const title = rawTitle && !/^embed$/i.test(rawTitle) ? rawTitle : null;
    const rawDesc = str("description");
    const description = rawDesc
        ? cleanTextField(unescapeHtmlEntities(rawDesc.replace(/<[^<>]+>/g, " ")), 220)
        : null;

    return {
        title,
        description,
        site_name: cleanTextField(str("provider_name"), 60),
        author_name: cleanAuthorField(str("author_name")),
        thumbnail_url: sanitizeHttpUrl(str("thumbnail_url"), originalUrl, { disallowSvg: true })
    };
}

export function sanitizeEmbedPreview(preview: EggEmbedPreview): EggEmbedPreview {
    return {
        url: sanitizeHttpUrl(preview.url, preview.url) ?? "",
        title: cleanTextField(preview.title, 200),
        description: cleanTextField(preview.description, 220),
        site_name: cleanTextField(preview.site_name, 60),
        author_name: cleanAuthorField(preview.author_name),
        thumbnail_url: sanitizeHttpUrl(preview.thumbnail_url, preview.url, { disallowSvg: true }),
        direct_media_url: sanitizeHttpUrl(preview.direct_media_url, preview.url),
        fetched_at: preview.fetched_at,
        ...(preview.failed ? { failed: true } : {}),
        ...(typeof preview.v === "number" ? { v: preview.v } : {})
    };
}

export function escapeMarkdownLinkLabel(text: string): string {
    return escapeDiscordMarkdown(text);
}

export function escapeMarkdownLinkUrl(url: string): string {
    return url
        .replace(/[\r\n]+/g, "")
        .replaceAll(" ", "%20")
        .replaceAll("(", "%28")
        .replaceAll(")", "%29");
}

export function hostLabelFromUrl(rawUrl: string): string {
    try {
        return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, "");
    } catch {
        return rawUrl;
    }
}

export function buildEmbedPreviewDisplay(
    url: string,
    preview: EggEmbedPreview | null | undefined,
    openLabel: string
): {
    text: string;
    buttonLabel: string;
    buttonUrl: string | null;
    mediaUrl: string | null;
} {
    const lines: string[] = [];
    const rawTitle = preview?.title || hostLabelFromUrl(url) || url;
    const author = cleanAuthorField(preview?.author_name);
    const authorNeedle = author ? author.replace(/^@+/, "").toLowerCase() : "";
    const includeAuthor = Boolean(
        author && authorNeedle && !rawTitle.toLowerCase().includes(authorNeedle)
    );

    const metaParts: string[] = [];
    if (preview?.site_name) {
        metaParts.push(`**${escapeDiscordMarkdown(preview.site_name)}**`);
    }
    if (includeAuthor && author) {
        metaParts.push(escapeDiscordMarkdown(author));
    }
    if (metaParts.length > 0) {
        lines.push(`-# ${metaParts.join(" · ")}`);
    }

    const label = escapeMarkdownLinkLabel(rawTitle);
    const safeLinkUrl = escapeMarkdownLinkUrl(url);
    lines.push(`**[${label}](${safeLinkUrl})**`);

    const desc = cleanTextField(preview?.description, 160);
    if (desc && desc !== preview?.title) {
        lines.push(`-# ${escapeDiscordMarkdown(desc)}`);
    }

    const candidateMedia = preview?.direct_media_url || preview?.thumbnail_url || null;
    const mediaUrl = sanitizeHttpUrl(candidateMedia, url, { disallowSvg: true });

    const safeButtonUrl = isSafeHttpUrl(url) && url.length <= 512 ? url : null;

    return {
        text: lines.join("\n"),
        buttonLabel: openLabel,
        buttonUrl: safeButtonUrl,
        mediaUrl
    };
}
