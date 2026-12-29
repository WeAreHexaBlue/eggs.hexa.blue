import { AUDIO_UPLOAD_EXTS, VIDEO_UPLOAD_EXTS } from "$lib/media-types";

export const UPLOAD_LIMIT = 20 * 1024 * 1024;
export const MAX_VIDEO_DIM = 4096;
export const MAX_VIDEO_PIXELS = 16_000_000;
export const MAX_IMAGE_DIM = 16_384;
export const MAX_IMAGE_PIXELS = 64_000_000;
export const MAX_ANIM_DIM = 4096;
export const MAX_ANIM_FRAME_PIXELS = 16_000_000;
export const MAX_ANIM_TOTAL_PIXELS = 256_000_000;
export const MAX_ANIM_FRAMES = 300;
export const MAX_MEDIA_DURATION_SEC = 600;

export const NATIVE_VIDEO_CODECS = new Set(["h264", "vp8", "vp9", "av1"]);
export const NATIVE_AUDIO_CODECS = new Set(["aac", "mp3", "opus", "vorbis"]);
export const SUPPORTED_MEDIA_EXTS: Record<string, Set<string>> = {
    video: new Set([...VIDEO_UPLOAD_EXTS].map((ext) => ext.slice(1))),
    audio: new Set([...AUDIO_UPLOAD_EXTS].map((ext) => ext.slice(1)))
};

export type MediaContentType = "image" | "video" | "audio";

export interface DetectedMediaFormat {
    contentType: MediaContentType;
    ext: string;
    mime: string;
}

export interface StreamInfo {
    codec_type?: string;
    codec_name?: string;
    disposition?: { attached_pic?: number };
    width?: number;
    height?: number;
    pix_fmt?: string;
}

export interface ProbedMediaInfo {
    streams: StreamInfo[];
    duration: number | null;
    formatName: string | null;
}

const AUDIO_MP4_BRANDS = new Set(["M4A ", "M4B ", "M4P "]);
const VIDEO_MP4_BRANDS = new Set([
    "isom",
    "iso2",
    "iso3",
    "iso4",
    "iso5",
    "iso6",
    "mp41",
    "mp42",
    "avc1",
    "M4V ",
    "msnv"
]);
const OPUS_HEAD = Buffer.from("OpusHead", "ascii");

export function detectMediaFormat(bytes: Buffer): DetectedMediaFormat | null {
    if (!bytes || bytes.length < 2) return null;

    const headText = bytes
        .subarray(0, Math.min(bytes.length, 64))
        .toString("latin1")
        .trimStart()
        .toLowerCase();
    if (
        headText.startsWith("<svg") ||
        headText.startsWith("<?xml") ||
        headText.startsWith("#extm3u") ||
        headText.startsWith("ffconcat")
    ) {
        return null;
    }

    // PNG / APNG
    if (
        bytes.length >= 8 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a
    ) {
        return { contentType: "image", ext: ".png", mime: "image/png" };
    }

    // JPEG
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return { contentType: "image", ext: ".jpg", mime: "image/jpeg" };
    }

    // GIF
    if (bytes.length >= 6) {
        const sig6 = bytes.subarray(0, 6).toString("ascii");
        if (sig6 === "GIF87a" || sig6 === "GIF89a") {
            return { contentType: "image", ext: ".gif", mime: "image/gif" };
        }
    }

    // RIFF container (WebP / WAV)
    if (bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF") {
        const kind = bytes.subarray(8, 12).toString("ascii");
        if (kind === "WEBP") {
            return { contentType: "image", ext: ".webp", mime: "image/webp" };
        }
        if (kind === "WAVE") {
            return { contentType: "audio", ext: ".wav", mime: "audio/wav" };
        }
    }

    // OGG / OPUS
    if (bytes.length >= 4 && bytes.subarray(0, 4).toString("ascii") === "OggS") {
        if (bytes.subarray(0, Math.min(bytes.length, 64)).includes(OPUS_HEAD)) {
            return { contentType: "audio", ext: ".opus", mime: "audio/opus" };
        }
        return { contentType: "audio", ext: ".ogg", mime: "audio/ogg" };
    }

    // EBML / WebM (strictly verified as WebM via ffprobe format_name later)
    if (
        bytes.length >= 4 &&
        bytes[0] === 0x1a &&
        bytes[1] === 0x45 &&
        bytes[2] === 0xdf &&
        bytes[3] === 0xa3
    ) {
        return { contentType: "video", ext: ".webm", mime: "video/webm" };
    }

    // ISO BMFF (MP4 / M4A) — strictly disallow qt/f4v/dash spoofing
    if (bytes.length >= 12 && bytes.subarray(4, 8).toString("ascii") === "ftyp") {
        const brand = bytes.subarray(8, 12).toString("ascii");
        if (AUDIO_MP4_BRANDS.has(brand)) {
            return { contentType: "audio", ext: ".m4a", mime: "audio/mp4" };
        }
        if (VIDEO_MP4_BRANDS.has(brand)) {
            return { contentType: "video", ext: ".mp4", mime: "video/mp4" };
        }
        return null;
    }

    // MP3 (ID3 tag or MPEG audio frame sync)
    if (bytes.length >= 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
        return { contentType: "audio", ext: ".mp3", mime: "audio/mpeg" };
    }
    if (
        bytes[0] === 0xff &&
        (bytes[1] & 0xe0) === 0xe0 &&
        (bytes[1] & 0x06) !== 0x00 &&
        (bytes[1] & 0x18) !== 0x08
    ) {
        return { contentType: "audio", ext: ".mp3", mime: "audio/mpeg" };
    }

    return null;
}

export class UnsupportedMediaError extends Error {
    constructor(message = "Unsupported media format.") {
        super(message);
        this.name = "UnsupportedMediaError";
    }
}

export class MediaTooBigError extends Error {
    constructor(message = "Media exceeds 20 MB limit.") {
        super(message);
        this.name = "MediaTooBigError";
    }
}

export class MediaBusyError extends Error {
    constructor(message = "Media processing queue is full. Please try again shortly.") {
        super(message);
        this.name = "MediaBusyError";
    }
}

export class MediaStorageError extends Error {
    constructor(message = "Media storage is currently unavailable.") {
        super(message);
        this.name = "MediaStorageError";
    }
}

const STORAGE_FS_ERROR_CODES = new Set(["EROFS", "EACCES", "EPERM", "ENOSPC"]);

export function isStorageFsError(err: unknown): boolean {
    if (!err || typeof err !== "object" || !("code" in err)) return false;
    const code = (err as { code?: unknown }).code;
    return typeof code === "string" && STORAGE_FS_ERROR_CODES.has(code);
}

export function isFfmpegStorageStderr(stderr: string): boolean {
    return /read-only file system|permission denied|no space left on device/i.test(stderr);
}

export function isContainerFormatCompatible(
    ext: string,
    formatName: string | null | undefined
): boolean {
    if (!formatName) return true;
    const formats = formatName
        .split(",")
        .map((part) => part.trim().toLowerCase())
        .filter(Boolean);
    if (formats.length === 0) return true;

    if (ext === "webm") {
        // Reject generic Matroska (.mkv) containers masquerading as WebM.
        // ffprobe reports "matroska,webm" for both, so require WebM doctype when checking via bytes too.
        return formats.includes("webm");
    }
    if (ext === "mp4") {
        return formats.includes("mp4") || formats.includes("mov");
    }
    if (ext === "m4a") {
        return formats.includes("mp4") || formats.includes("mov") || formats.includes("m4a");
    }
    if (ext === "mp3") return formats.includes("mp3");
    if (ext === "ogg" || ext === "opus") return formats.includes("ogg");
    if (ext === "wav") return formats.includes("wav");
    return true;
}

export function hasWebmDocType(bytes: Buffer): boolean {
    // EBML DocType element appears near the start of the file for WebM/Matroska.
    const head = bytes.subarray(0, Math.min(bytes.length, 256)).toString("latin1").toLowerCase();
    return head.includes("webm");
}

export function supportedMediaExt(
    filename: string,
    contentType: MediaContentType,
    streams: StreamInfo[],
    formatName?: string | null
): string | null {
    const match = /\.([a-zA-Z0-9]+)$/.exec(filename);
    if (!match) return null;

    const ext = match[1].toLowerCase();
    if (!SUPPORTED_MEDIA_EXTS[contentType]?.has(ext)) return null;
    if (!isContainerFormatCompatible(ext, formatName)) return null;

    let hasAudioStream = false;
    for (const stream of streams) {
        const codec = stream.codec_name ?? "";
        if (stream.codec_type === "video") {
            if (contentType === "audio") {
                // Only allow static attached_pic album art on audio files — never full video streams.
                if (stream.disposition?.attached_pic === 1) continue;
                return null;
            }
            if (!NATIVE_VIDEO_CODECS.has(codec)) return null;
        } else if (stream.codec_type === "audio") {
            hasAudioStream = true;
            if (!NATIVE_AUDIO_CODECS.has(codec) && !codec.startsWith("pcm")) return null;
        }
    }

    if (contentType === "audio" && !hasAudioStream) {
        return null;
    }

    return ext;
}
