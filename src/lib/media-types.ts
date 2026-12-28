export const IMAGE_UPLOAD_EXTS = new Set([".webp", ".png", ".jpg", ".jpeg", ".gif"]);
export const VIDEO_UPLOAD_EXTS = new Set([".mp4", ".webm"]);
export const AUDIO_UPLOAD_EXTS = new Set([".mp3", ".ogg", ".wav", ".opus", ".m4a"]);

export const IMAGE_DISPLAY_EXTS = new Set([...IMAGE_UPLOAD_EXTS, ".avif"]);
export const VIDEO_DISPLAY_EXTS = new Set([...VIDEO_UPLOAD_EXTS, ".mov", ".m4v"]);

export const EXT_TO_MIME: Record<string, string> = {
    ".webp": "image/webp",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mp3": "audio/mpeg",
    ".ogg": "audio/ogg",
    ".wav": "audio/wav",
    ".opus": "audio/opus",
    ".m4a": "audio/mp4"
};

export function urlExtension(raw: string | null | undefined): string {
    if (!raw) return "";
    const clean = raw.split("?")[0]?.split("#")[0]?.toLowerCase() ?? "";
    const dot = clean.lastIndexOf(".");
    return dot >= 0 ? clean.slice(dot) : "";
}

export function isVideoUrl(raw: string | null | undefined): boolean {
    return VIDEO_DISPLAY_EXTS.has(urlExtension(raw));
}

export function isImageUrl(raw: string | null | undefined): boolean {
    return IMAGE_DISPLAY_EXTS.has(urlExtension(raw));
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
