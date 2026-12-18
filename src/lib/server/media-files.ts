import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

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

export function mimeForFilename(filename: string): string {
    const ext = path.extname(filename).toLowerCase();
    return EXT_TO_MIME[ext] ?? "application/octet-stream";
}

export function mediaFilenameFromPath(attachPath: string | null | undefined): string | null {
    if (!attachPath) return null;
    return path.basename(attachPath);
}

export function resolveSafeMediaFileInDir(filename: string, mediaDir: string): string | null {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(filename)) return null;
    if (filename.includes("..")) return null;

    const resolvedDir = path.resolve(mediaDir);
    const target = path.resolve(resolvedDir, filename);

    if (!target.startsWith(`${resolvedDir}${path.sep}`)) return null;
    return target;
}

export function resolveExistingMediaPath(
    attachPath: string | null | undefined,
    mediaDir: string | null = process.env.MEDIA_PATH?.trim() || null
): string | null {
    if (!attachPath) return null;
    if (existsSync(attachPath)) return attachPath;

    const filename = mediaFilenameFromPath(attachPath);
    if (filename && mediaDir) {
        const resolved = resolveSafeMediaFileInDir(filename, mediaDir);
        if (resolved && existsSync(resolved)) {
            return resolved;
        }
    }

    return null;
}

export async function readMediaFile(
    attachPath: string | null | undefined,
    mediaDir: string | null = process.env.MEDIA_PATH?.trim() || null
): Promise<Buffer | null> {
    const target = resolveExistingMediaPath(attachPath, mediaDir);
    if (!target) return null;

    try {
        return await readFile(target);
    } catch {
        return null;
    }
}
