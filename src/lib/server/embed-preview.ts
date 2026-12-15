import type { EggEmbedPreview } from "./db/bot-schema";
import {
    SUPPORTED_FILETYPE_REGEX,
    extractHtmlMediaAndMeta,
    extractYouTubeVideoId,
    hostLabelFromUrl,
    isExpiringMediaUrlExpired,
    oEmbedEndpointForUrl,
    parseOEmbedJson,
    sanitizeEmbedPreview,
    sanitizeHttpUrl
} from "./embed-preview-parse";
import {
    BROWSER_USER_AGENT,
    DISCORDBOT_USER_AGENT,
    MAX_HTML_RESOLVE_BYTES,
    TELEGRAMBOT_USER_AGENT,
    fetchUrlBytesCapped,
    resolveRedirectUrl
} from "./media";

export const EMBED_PREVIEW_VERSION = 2;
export const EMBED_PREVIEW_RETRY_MS = 5 * 60 * 1000;
const MAX_OEMBED_BYTES = 256 * 1024;
const PREVIEW_HTML_ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

export function isEmbedPreviewFresh(
    preview: EggEmbedPreview | null | undefined,
    url: string
): boolean {
    if (!preview || preview.url !== url) return false;
    if (preview.failed) {
        if ((preview.v ?? 0) < EMBED_PREVIEW_VERSION) return false;
        const fetchedAt = Date.parse(preview.fetched_at);
        if (!Number.isFinite(fetchedAt)) return false;
        return Date.now() - fetchedAt < EMBED_PREVIEW_RETRY_MS;
    }

    if (
        isExpiringMediaUrlExpired(preview.direct_media_url) ||
        isExpiringMediaUrlExpired(preview.thumbnail_url)
    ) {
        return false;
    }

    return true;
}

async function fetchOEmbedMetadata(
    endpointUrl: string,
    originalUrl: string
): Promise<Partial<EggEmbedPreview>> {
    try {
        const res = await fetchUrlBytesCapped(endpointUrl, MAX_OEMBED_BYTES, 5_000, {
            Accept: "application/json",
            "User-Agent": "ServerEggs/3.0 (+https://eggs.hexa.blue)"
        });
        if (!res || res.status !== 200) return {};

        const parsed = JSON.parse(res.bytes.toString("utf8")) as unknown;
        return parseOEmbedJson(parsed, originalUrl);
    } catch {
        return {};
    }
}

async function fetchHtmlForPreview(rawUrl: string, userAgent: string, timeoutMs: number) {
    try {
        const res = await fetchUrlBytesCapped(rawUrl, MAX_HTML_RESOLVE_BYTES, timeoutMs, {
            "User-Agent": userAgent,
            Accept: PREVIEW_HTML_ACCEPT
        });
        if (!res || res.status !== 200) return null;
        return {
            finalUrl: res.finalUrl,
            ...extractHtmlMediaAndMeta(res.bytes.toString("utf8"), res.finalUrl)
        };
    } catch {
        return null;
    }
}

export async function fetchEmbedPreview(rawUrl: string): Promise<EggEmbedPreview> {
    let title: string | null = null;
    let description: string | null = null;
    let siteName: string | null = null;
    let authorName: string | null = null;
    let thumbnailUrl: string | null = null;
    let directMediaUrl: string | null = null;
    let oEmbedUrl: string | null = null;
    let finalHtmlUrl = rawUrl;
    let hasActivityPub = false;

    const knownOEmbed = oEmbedEndpointForUrl(rawUrl);
    if (knownOEmbed) {
        const oembed = await fetchOEmbedMetadata(knownOEmbed, rawUrl);
        title = oembed.title ?? null;
        description = oembed.description ?? null;
        siteName = oembed.site_name ?? null;
        authorName = oembed.author_name ?? null;
        thumbnailUrl = oembed.thumbnail_url ?? null;
    }

    const mergeHtml = (htmlRes: NonNullable<Awaited<ReturnType<typeof fetchHtmlForPreview>>>) => {
        title = title || htmlRes.meta.title;
        description = description || htmlRes.meta.description;
        siteName = siteName || htmlRes.meta.siteName;
        authorName = authorName || htmlRes.meta.authorName;
        thumbnailUrl = thumbnailUrl || htmlRes.meta.thumbnailUrl;
        directMediaUrl = directMediaUrl || htmlRes.candidates.gif || htmlRes.candidates.video;
        oEmbedUrl = oEmbedUrl || htmlRes.meta.oEmbedUrl;
        finalHtmlUrl = htmlRes.finalUrl;
        if (htmlRes.meta.hasActivityPub) hasActivityPub = true;
    };

    if (!title || !thumbnailUrl) {
        const discordHtml = await fetchHtmlForPreview(rawUrl, DISCORDBOT_USER_AGENT, 10_000);
        if (discordHtml) {
            mergeHtml(discordHtml);
        }

        const noUsefulMeta = !title && !thumbnailUrl && !directMediaUrl;
        if (!discordHtml || noUsefulMeta || (hasActivityPub && !thumbnailUrl && !directMediaUrl)) {
            const telegramHtml = await fetchHtmlForPreview(rawUrl, TELEGRAMBOT_USER_AGENT, 8_000);
            if (telegramHtml) {
                mergeHtml(telegramHtml);
            }
        }

        if (!title && !thumbnailUrl && !directMediaUrl) {
            const browserHtml = await fetchHtmlForPreview(rawUrl, BROWSER_USER_AGENT, 6_000);
            if (browserHtml) {
                mergeHtml(browserHtml);
            }
        }

        if ((!title || !thumbnailUrl) && oEmbedUrl) {
            const discovered = await fetchOEmbedMetadata(oEmbedUrl, finalHtmlUrl);
            title = title || discovered.title || null;
            description = description || discovered.description || null;
            siteName = siteName || discovered.site_name || null;
            if (
                !authorName &&
                discovered.author_name &&
                !(title && discovered.author_name === "Twitter")
            ) {
                authorName = discovered.author_name;
            }
            thumbnailUrl = thumbnailUrl || discovered.thumbnail_url || null;
        }
    }

    if (directMediaUrl && !SUPPORTED_FILETYPE_REGEX.test(directMediaUrl)) {
        const resolved = await resolveRedirectUrl(directMediaUrl, 5_000, {
            "User-Agent": DISCORDBOT_USER_AGENT
        });
        if (resolved) {
            directMediaUrl = resolved;
        }
    }

    if (!thumbnailUrl) {
        const ytId = extractYouTubeVideoId(rawUrl);
        if (ytId) {
            thumbnailUrl = sanitizeHttpUrl(`https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`, rawUrl, {
                disallowSvg: true
            });
            siteName = siteName || "YouTube";
        }
    }

    const hasUsefulMeta = Boolean(title || thumbnailUrl || directMediaUrl);
    if (hasUsefulMeta && !siteName) {
        siteName = hostLabelFromUrl(rawUrl);
    }

    return sanitizeEmbedPreview({
        url: rawUrl,
        title,
        description,
        site_name: siteName,
        author_name: authorName,
        thumbnail_url: thumbnailUrl,
        direct_media_url: directMediaUrl,
        fetched_at: new Date().toISOString(),
        failed: !hasUsefulMeta,
        v: EMBED_PREVIEW_VERSION
    });
}
