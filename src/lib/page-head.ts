import { stripEggMarkdown } from "./egg-markdown";
import type { Rating } from "./server/db/bot-schema";
import {
    classifyWebMedia,
    DEFAULT_EMBED_ACCENT_COLOR,
    isImageUrl,
    isSafeHttpUrl,
    isVideoUrl,
    type WebMediaInput
} from "./web-app";

export const DISCORD_EMBED_MAX_BYTES = 3000;
const MAX_BUTTON_LABEL_LENGTH = 80;
const MAX_BUTTON_URL_LENGTH = 512;
const MAX_MEDIA_URL_LENGTH = 2048;
const MAX_MEDIA_DESCRIPTION_LENGTH = 1024;
const MAX_GALLERY_ITEMS = 10;
const MAX_ACTION_ROW_BUTTONS = 5;

const DISCORD_TIMESTAMP_RE = /<t:(-?\d{1,13})(?::([tTdDfFR]))?>/g;
const textEncoder = new TextEncoder();

export type EmbedButton = {
    label: string;
    url: string;
};

export type EmbedMediaItem =
    | string
    | {
          url: string;
          description?: string;
          spoiler?: boolean;
      };

export type EmbedThumbnail =
    | string
    | {
          url: string;
          description?: string;
          spoiler?: boolean;
      };

export type ComponentEmbedInput = {
    title: string;
    embedTitle?: string;
    description: string;
    embedDescription?: string;
    images?: EmbedMediaItem[];
    image?: string;
    thumbnail?: EmbedThumbnail;
    buttons?: EmbedButton[];
    primaryButton?: EmbedButton;
    accentColor?: number;
    origin: string;
};

export type PageHeadMetaResult = {
    plainDescription: string;
    metaDescription: string;
    embedPayloadJson: string | null;
    fallbackImageUrl: string | undefined;
    twitterCard: "summary_large_image" | "summary";
};

type ValidatedButton = {
    label: string;
    url: string;
};

type ValidatedMediaItem = {
    media: { url: string };
    description?: string;
    spoiler?: true;
};

type ValidatedThumbnail = {
    media: { url: string };
    description?: string;
    spoiler?: true;
};

export function escapeDiscordMarkdown(text: string): string {
    return text.replace(/([\\_*~|`>#[\]()])/g, "\\$1");
}

export function hexToIntColor(
    hex: string | null | undefined,
    fallback = DEFAULT_EMBED_ACCENT_COLOR
): number {
    if (!hex) return fallback;
    const cleaned = hex.trim().replace(/^#/, "");
    if (!/^[0-9a-f]{6}$/i.test(cleaned)) return fallback;
    return Number.parseInt(cleaned, 16);
}

export function safeAbsoluteUrl(
    value: string,
    origin: string,
    maxLength = MAX_MEDIA_URL_LENGTH
): string | null {
    if (!value) return null;
    try {
        const parsed = new URL(value, origin);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            return null;
        }
        return parsed.href.length <= maxLength ? parsed.href : null;
    } catch {
        return null;
    }
}

export function isSvgUrl(url: string): boolean {
    if (!url) return false;
    try {
        return new URL(url, "https://example.invalid").pathname.toLowerCase().endsWith(".svg");
    } catch {
        const clean = url.split("?")[0]?.split("#")[0]?.toLowerCase() ?? "";
        return clean.endsWith(".svg");
    }
}

function trimTrailingHighSurrogate(text: string): string {
    if (!text) return text;
    const last = text.charCodeAt(text.length - 1);
    return last >= 0xd800 && last <= 0xdbff ? text.slice(0, -1) : text;
}

function countUnescapedSpoilers(text: string): number {
    let count = 0;
    for (let i = 0; i < text.length; i++) {
        if (text[i] === "\\") {
            i++;
            continue;
        }
        if (text[i] === "|" && text[i + 1] === "|") {
            count++;
            i++;
        }
    }
    return count;
}

function hasOddUnescapedSpoilers(text: string): boolean {
    return countUnescapedSpoilers(text) % 2 === 1;
}

export function truncateDiscordMarkdown(text: string, maxChars: number): string {
    const normalized = text
        .replace(/\r\n?/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    if (!normalized || maxChars <= 0) return "";
    if (normalized.length <= maxChars) return normalized;
    if (maxChars === 1) return "…";

    const sliceToFit = (limit: number): string => {
        if (limit <= 0) return "";
        let slice = trimTrailingHighSurrogate(normalized.slice(0, limit));
        const lastSpace = slice.search(/\s\S*$/);
        if (lastSpace > Math.floor(limit * 0.6)) {
            slice = slice.slice(0, lastSpace);
        }
        return slice.trimEnd();
    };

    let candidate = sliceToFit(maxChars - 1);
    if (hasOddUnescapedSpoilers(candidate)) {
        const maxWithoutClose = maxChars - 3;
        candidate = sliceToFit(maxWithoutClose);
        // Trimming back to a word boundary might change parity of spoiler delimiters.
        if (hasOddUnescapedSpoilers(candidate)) {
            return `${candidate}||…`;
        }
        if (candidate.length + 1 <= maxChars) {
            return `${candidate}…`;
        }
    }

    return `${candidate}…`;
}

export function toPlainDescription(markdown: string): string {
    if (!markdown) return "";
    const withUtcTimestamps = markdown.replace(
        DISCORD_TIMESTAMP_RE,
        (match, rawUnix: string, style?: string) => {
            const unix = Number(rawUnix);
            if (!Number.isFinite(unix)) return match;
            const date = new Date(unix * 1000);
            if (!Number.isFinite(date.getTime())) return match;
            const iso = date.toISOString();
            if (style === "d" || style === "D") {
                return iso.slice(0, 10);
            }
            return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
        }
    );

    return stripEggMarkdown(withUtcTimestamps).replace(/\s+/g, " ").trim();
}

export function truncateMetaDescription(plain: string, maxLen = 160): string {
    if (plain.length <= maxLen) return plain;

    const truncated = plain.slice(0, maxLen - 3);
    const lastSpace = truncated.lastIndexOf(" ");
    const clean = lastSpace > Math.floor(maxLen * 0.75) ? truncated.slice(0, lastSpace) : truncated;

    return `${clean.trimEnd()}…`;
}

export function extractEggEmbedMedia(
    egg: WebMediaInput & { rating: Rating; secret?: boolean; pending_scan?: boolean },
    fallbackAlt: string
): { images: EmbedMediaItem[]; image?: string } {
    if (egg.secret || egg.pending_scan || egg.rating === "EXPLICIT") {
        return { images: [] };
    }

    const media = classifyWebMedia(egg);
    const isQuestionable = egg.rating === "QUESTIONABLE";

    if (media.kind === "image" && media.url && !isSvgUrl(media.url)) {
        if (isQuestionable) {
            return { images: [{ url: media.url, description: fallbackAlt, spoiler: true }] };
        }
        return {
            images: [{ url: media.url, description: fallbackAlt }],
            image: media.url
        };
    }

    if (media.kind === "video" && media.url) {
        if (isQuestionable) {
            return { images: [{ url: media.url, description: fallbackAlt, spoiler: true }] };
        }
        return {
            images: [{ url: media.url, description: fallbackAlt }],
            image: media.posterUrl && !isSvgUrl(media.posterUrl) ? media.posterUrl : undefined
        };
    }

    if (media.kind === "embed" && egg.embed_preview) {
        const preview = egg.embed_preview;
        const rawThumb =
            preview.direct_media_url && isImageUrl(preview.direct_media_url)
                ? preview.direct_media_url
                : preview.thumbnail_url;
        if (rawThumb && isSafeHttpUrl(rawThumb) && !isSvgUrl(rawThumb)) {
            const alt = preview.title?.trim() || fallbackAlt;
            if (isQuestionable) {
                return { images: [{ url: rawThumb, description: alt, spoiler: true }] };
            }
            return {
                images: [{ url: rawThumb, description: alt }],
                image: rawThumb
            };
        }
    }

    return { images: [] };
}

function validateButton(button: EmbedButton | undefined, origin: string): ValidatedButton | null {
    if (!button) return null;
    const label = button.label.trim().slice(0, MAX_BUTTON_LABEL_LENGTH);
    if (!label) return null;
    const url = safeAbsoluteUrl(button.url, origin, MAX_BUTTON_URL_LENGTH);
    if (!url) return null;
    return { label, url };
}

function validateMediaItem(
    item: EmbedMediaItem,
    origin: string,
    defaultDescription: string
): ValidatedMediaItem | null {
    const rawUrl = typeof item === "string" ? item : item.url;
    const url = safeAbsoluteUrl(rawUrl, origin, MAX_MEDIA_URL_LENGTH);
    if (!url || isSvgUrl(url)) return null;

    const rawDesc = typeof item === "string" ? defaultDescription : (item.description ?? "");
    const description = rawDesc.trim().slice(0, MAX_MEDIA_DESCRIPTION_LENGTH);
    const spoiler = typeof item === "string" ? false : Boolean(item.spoiler);

    return {
        media: { url },
        ...(description ? { description } : {}),
        ...(spoiler ? { spoiler: true } : {})
    };
}

function validateThumbnail(
    thumb: EmbedThumbnail | undefined,
    origin: string
): ValidatedThumbnail | null {
    if (!thumb) return null;
    const rawUrl = typeof thumb === "string" ? thumb : thumb.url;
    const url = safeAbsoluteUrl(rawUrl, origin, MAX_MEDIA_URL_LENGTH);
    if (!url || isSvgUrl(url) || isVideoUrl(url)) return null;

    const rawDesc = typeof thumb === "string" ? "" : (thumb.description ?? "");
    const description = rawDesc.trim().slice(0, MAX_MEDIA_DESCRIPTION_LENGTH);
    const spoiler = typeof thumb === "string" ? false : Boolean(thumb.spoiler);

    return {
        media: { url },
        ...(description ? { description } : {}),
        ...(spoiler ? { spoiler: true } : {})
    };
}

function serializePayload(
    heading: string,
    body: string,
    accentColor: number,
    primaryButton: ValidatedButton | null,
    thumbnail: ValidatedThumbnail | null,
    gallery: ValidatedMediaItem[],
    rowButtons: ValidatedButton[]
): string {
    const content = body ? `# ${heading}\n${body}` : `# ${heading}`;
    const components: Record<string, unknown>[] = [];

    if (thumbnail) {
        components.push({
            type: 9,
            components: [{ type: 10, content }],
            accessory: {
                type: 11,
                ...thumbnail
            }
        });
    } else if (primaryButton) {
        components.push({
            type: 9,
            components: [{ type: 10, content }],
            accessory: {
                type: 2,
                style: 5,
                url: primaryButton.url,
                label: primaryButton.label
            }
        });
    } else {
        components.push({
            type: 10,
            content
        });
    }

    if (gallery.length > 0) {
        components.push({
            type: 12,
            items: gallery
        });
    }

    if (rowButtons.length > 0) {
        components.push({
            type: 1,
            components: rowButtons.map((button) => ({
                type: 2,
                style: 5,
                url: button.url,
                label: button.label
            }))
        });
    }

    const payload = {
        component: {
            type: 17,
            accent_color: accentColor,
            components
        }
    };

    // Escaping "<" keeps the JSON from closing the script element.
    return JSON.stringify(payload).replaceAll("<", "\\u003c");
}

function byteLength(str: string): number {
    return textEncoder.encode(str).byteLength;
}

function stripOptionalDescriptions(
    gallery: ValidatedMediaItem[],
    thumbnail: ValidatedThumbnail | null
): { gallery: ValidatedMediaItem[]; thumbnail: ValidatedThumbnail | null } {
    return {
        gallery: gallery.map((item) => ({
            media: item.media,
            ...(item.spoiler ? { spoiler: true } : {})
        })),
        thumbnail: thumbnail
            ? {
                  media: thumbnail.media,
                  ...(thumbnail.spoiler ? { spoiler: true } : {})
              }
            : null
    };
}

function fitTextByBinarySearch(
    original: string,
    fits: (candidate: string) => boolean
): string | null {
    if (fits(original)) return original;
    let low = 0;
    let high = original.length;
    let best: string | null = null;
    while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        const candidate = truncateDiscordMarkdown(original, mid);
        if (fits(candidate)) {
            best = candidate;
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }
    return best;
}

export function buildPageHeadMeta(input: ComponentEmbedInput): PageHeadMetaResult {
    const accentColor =
        typeof input.accentColor === "number" &&
        Number.isInteger(input.accentColor) &&
        input.accentColor >= 0 &&
        input.accentColor <= 0xffffff
            ? input.accentColor
            : DEFAULT_EMBED_ACCENT_COLOR;

    const plainDescription = toPlainDescription(input.description);
    const metaDescription = truncateMetaDescription(plainDescription, 160);

    const validPrimaryButton = validateButton(input.primaryButton, input.origin);
    const validThumbnail = validateThumbnail(input.thumbnail, input.origin);
    const validButtons = (input.buttons ?? [])
        .map((button) => validateButton(button, input.origin))
        .filter((button): button is ValidatedButton => button !== null);

    let rowButtons = (
        validThumbnail && validPrimaryButton ? [validPrimaryButton, ...validButtons] : validButtons
    ).slice(0, MAX_ACTION_ROW_BUTTONS);

    let gallery = (input.images ?? [])
        .slice(0, MAX_GALLERY_ITEMS)
        .map((item) => validateMediaItem(item, input.origin, input.title))
        .filter((item): item is ValidatedMediaItem => item !== null);

    const explicitImageCandidate = input.image
        ? safeAbsoluteUrl(input.image, input.origin, MAX_MEDIA_URL_LENGTH)
        : null;
    const explicitImage =
        explicitImageCandidate &&
        !isSvgUrl(explicitImageCandidate) &&
        !isVideoUrl(explicitImageCandidate)
            ? explicitImageCandidate
            : undefined;
    const firstSafeGalleryImage = gallery.find(
        (item) => !item.spoiler && !isVideoUrl(item.media.url)
    );
    const safeThumbnailImage =
        validThumbnail && !validThumbnail.spoiler ? validThumbnail.media.url : undefined;

    const fallbackImageUrl =
        explicitImage ?? firstSafeGalleryImage?.media.url ?? safeThumbnailImage;
    const twitterCard: "summary_large_image" | "summary" =
        explicitImage || firstSafeGalleryImage ? "summary_large_image" : "summary";

    let heading = (input.embedTitle ?? input.title).trim();
    let body = (input.embedDescription ?? input.description).trim();
    let thumbnail = validThumbnail;

    let json = serializePayload(
        heading,
        body,
        accentColor,
        validPrimaryButton,
        thumbnail,
        gallery,
        rowButtons
    );

    if (byteLength(json) > DISCORD_EMBED_MAX_BYTES) {
        const stripped = stripOptionalDescriptions(gallery, thumbnail);
        gallery = stripped.gallery;
        thumbnail = stripped.thumbnail;
        json = serializePayload(
            heading,
            body,
            accentColor,
            validPrimaryButton,
            thumbnail,
            gallery,
            rowButtons
        );
    }

    if (byteLength(json) > DISCORD_EMBED_MAX_BYTES && body) {
        const fitted = fitTextByBinarySearch(body, (candidate) => {
            const next = serializePayload(
                heading,
                candidate,
                accentColor,
                validPrimaryButton,
                thumbnail,
                gallery,
                rowButtons
            );
            return byteLength(next) <= DISCORD_EMBED_MAX_BYTES;
        });
        body = fitted ?? "";
        json = serializePayload(
            heading,
            body,
            accentColor,
            validPrimaryButton,
            thumbnail,
            gallery,
            rowButtons
        );
    }

    while (byteLength(json) > DISCORD_EMBED_MAX_BYTES && gallery.length > 0) {
        gallery = gallery.slice(0, -1);
        json = serializePayload(
            heading,
            body,
            accentColor,
            validPrimaryButton,
            thumbnail,
            gallery,
            rowButtons
        );
    }

    while (byteLength(json) > DISCORD_EMBED_MAX_BYTES && rowButtons.length > 0) {
        rowButtons = rowButtons.slice(0, -1);
        json = serializePayload(
            heading,
            body,
            accentColor,
            validPrimaryButton,
            thumbnail,
            gallery,
            rowButtons
        );
    }

    if (byteLength(json) > DISCORD_EMBED_MAX_BYTES && heading) {
        const fittedHeading = fitTextByBinarySearch(heading, (candidate) => {
            const next = serializePayload(
                candidate,
                body,
                accentColor,
                validPrimaryButton,
                thumbnail,
                gallery,
                rowButtons
            );
            return byteLength(next) <= DISCORD_EMBED_MAX_BYTES;
        });
        if (fittedHeading !== null) {
            heading = fittedHeading;
            json = serializePayload(
                heading,
                body,
                accentColor,
                validPrimaryButton,
                thumbnail,
                gallery,
                rowButtons
            );
        }
    }

    return {
        plainDescription,
        metaDescription,
        embedPayloadJson: byteLength(json) <= DISCORD_EMBED_MAX_BYTES ? json : null,
        fallbackImageUrl,
        twitterCard
    };
}
