import { existsSync, realpathSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { AUDIO_UPLOAD_EXTS, EXT_TO_MIME } from "$lib/media-types";
import type { MediaContentType } from "./media-format";

export { EXT_TO_MIME };
export const AUDIO_EXTS = AUDIO_UPLOAD_EXTS;

const SAFE_IMAGE_MIMES = new Set([
    "image/webp",
    "image/png",
    "image/apng",
    "image/jpeg",
    "image/jpg",
    "image/gif"
]);
const SAFE_VIDEO_MIMES = new Set(["video/mp4", "video/webm"]);
const SAFE_AUDIO_MIMES = new Set([
    "audio/mpeg",
    "audio/mp3",
    "audio/ogg",
    "audio/wav",
    "audio/x-wav",
    "audio/wave",
    "audio/opus",
    "audio/mp4",
    "audio/x-m4a",
    "audio/aac"
]);

function defaultMediaDir(): string | null {
    return process.env.MEDIA_PATH?.trim() || null;
}

export function getContentType(
    filenameOrUrl: string,
    mimeType?: string | null
): MediaContentType | null {
    if (mimeType) {
        const base = mimeType.split(";", 1)[0].trim().toLowerCase();
        if (SAFE_IMAGE_MIMES.has(base)) return "image";
        if (SAFE_VIDEO_MIMES.has(base)) return "video";
        if (SAFE_AUDIO_MIMES.has(base)) return "audio";
    }

    const clean = filenameOrUrl.split("?")[0].split("#")[0].toLowerCase();
    const ext = path.extname(clean);
    const mime = EXT_TO_MIME[ext];
    if (!mime) return null;

    if (SAFE_IMAGE_MIMES.has(mime)) return "image";
    if (SAFE_VIDEO_MIMES.has(mime)) return "video";
    if (SAFE_AUDIO_MIMES.has(mime)) return "audio";
    return null;
}

export function shouldScanMediaForCsam(
    filename: string | null | undefined,
    mimeType?: string | null,
    contentType?: MediaContentType | null
): boolean {
    const type = contentType ?? (filename ? getContentType(filename, mimeType) : null);
    return type === "image" || type === "video";
}

export function mimeForFilename(filename: string): string {
    const ext = path.extname(filename).toLowerCase();
    return EXT_TO_MIME[ext] ?? "application/octet-stream";
}

export function isAudioFilename(filename: string): boolean {
    const clean = filename.split("?")[0].split("#")[0].toLowerCase();
    return AUDIO_EXTS.has(path.extname(clean));
}

export function isAudioUrl(url: string): boolean {
    const lowered = url.toLowerCase();
    if (!lowered.startsWith("http://") && !lowered.startsWith("https://")) return false;
    return isAudioFilename(url);
}

export function audioWrapperSourceFilename(filename: string): string | null {
    if (!filename.toLowerCase().endsWith(".mp4")) return null;
    const base = filename.slice(0, -".mp4".length);
    return isAudioFilename(base) ? base : null;
}

export function eggAudioLinkFilename(eggId: number): string {
    return `egg-${eggId}-audio.mp4`;
}

export function parseEggAudioLinkId(filename: string): number | null {
    const match = /^egg-(\d+)-audio\.mp4$/.exec(filename);
    if (!match) return null;
    const id = Number(match[1]);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function mediaFilenameFromPath(attachPath: string | null | undefined): string | null {
    if (!attachPath) return null;
    return path.basename(attachPath);
}

export function playableMediaFilename(
    attachPath: string | null | undefined,
    attachLink: string | null | undefined,
    eggId: number
): string | null {
    if (attachPath) {
        const base = mediaFilenameFromPath(attachPath);
        if (!base) return null;
        return isAudioFilename(base) ? `${base}.mp4` : base;
    }
    if (attachLink && isAudioUrl(attachLink)) {
        return eggAudioLinkFilename(eggId);
    }
    return null;
}

function isRealPathInsideDir(target: string, resolvedDir: string): boolean {
    if (!existsSync(target)) return true;
    try {
        const realDir = realpathSync(resolvedDir);
        const realTarget = realpathSync(target);
        return realTarget.startsWith(`${realDir}${path.sep}`);
    } catch {
        return false;
    }
}

export function resolveSafeMediaFileInDir(filename: string, mediaDir: string): string | null {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,139}$/.test(filename)) return null;
    if (filename.includes("..")) return null;

    const resolvedDir = path.resolve(mediaDir);
    const target = path.resolve(resolvedDir, filename);

    if (!target.startsWith(`${resolvedDir}${path.sep}`)) return null;
    if (!isRealPathInsideDir(target, resolvedDir)) return null;
    return target;
}

export function resolveExistingMediaPath(
    attachPath: string | null | undefined,
    mediaDir: string | null = defaultMediaDir()
): string | null {
    if (!attachPath || !mediaDir) return null;

    const filename = mediaFilenameFromPath(attachPath);
    if (!filename) return null;

    const resolved = resolveSafeMediaFileInDir(filename, mediaDir);
    if (!resolved || !existsSync(resolved)) return null;

    try {
        return statSync(resolved).isFile() ? resolved : null;
    } catch {
        return null;
    }
}

export async function readMediaFile(
    attachPath: string | null | undefined,
    mediaDir: string | null = defaultMediaDir()
): Promise<Buffer | null> {
    const target = resolveExistingMediaPath(attachPath, mediaDir);
    if (!target) return null;

    try {
        return await readFile(target);
    } catch {
        return null;
    }
}
