import type { EggEmbedPreview } from "./db/bot-schema";
import {
    extractHtmlMediaAndMeta,
    extractYouTubeVideoId,
    hostLabelFromUrl,
    oEmbedEndpointForUrl,
    parseOEmbedJson,
    sanitizeEmbedPreview,
    sanitizeHttpUrl
} from "./embed-preview-parse";
import { fetchUrlBytesCapped, MAX_HTML_RESOLVE_BYTES } from "./media";

export const EMBED_PREVIEW_RETRY_MS = 60 * 60 * 1000;
const MAX_OEMBED_BYTES = 256 * 1024;

export function isEmbedPreviewFresh(
    preview: EggEmbedPreview | null | undefined,
    url: string
): boolean {
    if (!preview || preview.url !== url) return false;
    if (!preview.failed) return true;

    const fetchedAt = Date.parse(preview.fetched_at);
    if (!Number.isFinite(fetchedAt)) return false;
    return Date.now() - fetchedAt < EMBED_PREVIEW_RETRY_MS;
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

export async function fetchEmbedPreview(rawUrl: string): Promise<EggEmbedPreview> {
    let title: string | null = null;
    let description: string | null = null;
    let siteName: string | null = null;
    let authorName: string | null = null;
    let thumbnailUrl: string | null = null;
    let directMediaUrl: string | null = null;

    const knownOEmbed = oEmbedEndpointForUrl(rawUrl);
    if (knownOEmbed) {
        const oembed = await fetchOEmbedMetadata(knownOEmbed, rawUrl);
        title = oembed.title ?? null;
        description = oembed.description ?? null;
        siteName = oembed.site_name ?? null;
        authorName = oembed.author_name ?? null;
        thumbnailUrl = oembed.thumbnail_url ?? null;
    }

    if (!title || !thumbnailUrl) {
        try {
            const res = await fetchUrlBytesCapped(rawUrl, MAX_HTML_RESOLVE_BYTES, 6_000, {
                "User-Agent": "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discord.com)",
                Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
            });

            if (res && res.status === 200) {
                const { candidates, meta } = extractHtmlMediaAndMeta(
                    res.bytes.toString("utf8"),
                    res.finalUrl
                );

                title = title || meta.title;
                description = description || meta.description;
                siteName = siteName || meta.siteName;
                authorName = authorName || meta.authorName;
                thumbnailUrl = thumbnailUrl || meta.thumbnailUrl;
                directMediaUrl = candidates.gif ?? candidates.video ?? null;

                if ((!title || !thumbnailUrl) && meta.oEmbedUrl) {
                    const discovered = await fetchOEmbedMetadata(meta.oEmbedUrl, res.finalUrl);
                    title = title || discovered.title || null;
                    description = description || discovered.description || null;
                    siteName = siteName || discovered.site_name || null;
                    authorName = authorName || discovered.author_name || null;
                    thumbnailUrl = thumbnailUrl || discovered.thumbnail_url || null;
                }
            }
        } catch {
            // Best-effort HTML fetch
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
        failed: !hasUsefulMeta
    });
}
