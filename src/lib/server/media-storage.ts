import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";

import { env } from "$env/dynamic/private";
import {
    audioWrapperSourceFilename,
    eggAudioLinkFilename,
    getContentType,
    isAudioFilename,
    isAudioUrl,
    mediaFilenameFromPath,
    parseEggAudioLinkId,
    readMediaFile as readMediaFileInDir,
    resolveExistingMediaPath as resolveExistingMediaPathInDir,
    resolveSafeMediaFileInDir
} from "./media-files";
import { MediaBusyError, MediaStorageError, MediaTooBigError, UPLOAD_LIMIT } from "./media-format";
import { processAttachmentToDir, type ProcessedAttachment } from "./media-process";
import { getStreamInfo } from "./media-runner";
import { wrapAudioBufferToMp4, wrapAudioFileToMp4 } from "./media-audio-wrap";
import { downloadUrlToBuffer } from "./media-http";

export function mediaDirectory(): string {
    const dir = env.MEDIA_PATH?.trim();
    if (!dir) {
        throw new MediaStorageError("MEDIA_PATH is not configured.");
    }
    return dir;
}

export function optionalMediaDirectory(): string | null {
    const dir = env.MEDIA_PATH?.trim();
    return dir || null;
}

export async function processAttachment(
    attachBytes: Buffer,
    filename: string,
    mimeType?: string | null
): Promise<ProcessedAttachment | null> {
    if (attachBytes.byteLength > UPLOAD_LIMIT) {
        throw new MediaTooBigError();
    }
    return processAttachmentToDir(attachBytes, filename, mimeType, mediaDirectory());
}

const inFlightAudioWraps = new Map<string, Promise<string | null>>();

function runDeduplicatedAudioWrap(
    targetPath: string,
    producer: () => Promise<string | null>
): Promise<string | null> {
    if (existsSync(targetPath)) return Promise.resolve(targetPath);

    const existing = inFlightAudioWraps.get(targetPath);
    if (existing) return existing;

    const task = producer()
        .catch((err) => {
            if (err instanceof MediaBusyError) throw err;
            return null;
        })
        .finally(() => {
            inFlightAudioWraps.delete(targetPath);
        });
    inFlightAudioWraps.set(targetPath, task);
    return task;
}

export async function ensurePlayableAudioFile(
    filename: string,
    lookupEggAttachLink?: (eggId: number) => Promise<string | null>
): Promise<string | null> {
    const mediaDir = optionalMediaDirectory();
    if (!mediaDir) return null;

    const target = resolveSafeMediaFileInDir(filename, mediaDir);
    if (!target) return null;
    if (existsSync(target)) return target;

    const sourceName = audioWrapperSourceFilename(filename);
    if (sourceName) {
        const sourcePath = resolveSafeMediaFileInDir(sourceName, mediaDir);
        if (!sourcePath || !existsSync(sourcePath)) return null;

        return runDeduplicatedAudioWrap(target, async () => {
            const ok = await wrapAudioFileToMp4(sourcePath, target);
            return ok && existsSync(target) ? target : null;
        });
    }

    const eggId = parseEggAudioLinkId(filename);
    if (eggId !== null && lookupEggAttachLink) {
        return runDeduplicatedAudioWrap(target, async () => {
            const link = await lookupEggAttachLink(eggId);
            if (!link || !isAudioUrl(link)) return null;

            const downloaded = await downloadUrlToBuffer(link, UPLOAD_LIMIT);
            if (!downloaded) return null;

            const streams = await getStreamInfo(downloaded.bytes);
            if (streams.length === 0) return null;

            const ok = await wrapAudioBufferToMp4(
                downloaded.bytes,
                downloaded.filename,
                target,
                streams
            );
            return ok && existsSync(target) ? target : null;
        });
    }

    return null;
}

export async function readPlayableMediaForEgg(egg: {
    id: number;
    attachPath: string | null;
    attachLink: string | null;
}): Promise<{ bytes: Buffer; filename: string } | null> {
    if (egg.attachPath) {
        const base = mediaFilenameFromPath(egg.attachPath);
        if (!base) return null;

        if (isAudioFilename(base)) {
            const mediaDir = optionalMediaDirectory();
            const sourcePath = resolveExistingMediaPath(egg.attachPath, mediaDir);
            if (!mediaDir || !sourcePath) return null;

            const wrappedName = `${base}.mp4`;
            const target = resolveSafeMediaFileInDir(wrappedName, mediaDir);
            if (!target) return null;

            let wrappedPath: string | null;
            try {
                wrappedPath = await runDeduplicatedAudioWrap(target, async () => {
                    const ok = await wrapAudioFileToMp4(sourcePath, target);
                    return ok && existsSync(target) ? target : null;
                });
            } catch (err) {
                if (err instanceof MediaBusyError) return null;
                throw err;
            }
            if (!wrappedPath) return null;

            const bytes = await readMediaFile(wrappedPath, mediaDir);
            return bytes ? { bytes, filename: wrappedName } : null;
        }

        const kind = getContentType(base);
        if (kind === "image" || kind === "video") {
            const bytes = await readMediaFile(egg.attachPath);
            return bytes ? { bytes, filename: base } : null;
        }

        return null;
    }

    if (egg.attachLink && isAudioUrl(egg.attachLink)) {
        const wrappedName = eggAudioLinkFilename(egg.id);
        let wrappedPath: string | null;
        try {
            wrappedPath = await ensurePlayableAudioFile(wrappedName, async () => egg.attachLink);
        } catch (err) {
            if (err instanceof MediaBusyError) return null;
            throw err;
        }
        if (!wrappedPath) return null;

        const bytes = await readMediaFile(wrappedPath);
        return bytes ? { bytes, filename: wrappedName } : null;
    }

    return null;
}

export function safeRemoveMedia(attachPath: string | null | undefined): void {
    if (!attachPath) return;
    const mediaDir = optionalMediaDirectory();
    if (!mediaDir) return;
    const resolvedDir = path.resolve(mediaDir);
    const base = mediaFilenameFromPath(attachPath);
    const candidate = base ? resolveSafeMediaFileInDir(base, resolvedDir) : null;
    if (!candidate || !candidate.startsWith(`${resolvedDir}${path.sep}`)) return;

    rm(candidate, { force: true }).catch(() => {});

    if (base && isAudioFilename(base)) {
        const sidecar = resolveSafeMediaFileInDir(`${base}.mp4`, resolvedDir);
        if (sidecar && sidecar.startsWith(`${resolvedDir}${path.sep}`)) {
            rm(sidecar, { force: true }).catch(() => {});
        }
    }
}

export function removeCachedEggAudioLink(eggId: number): void {
    const mediaDir = optionalMediaDirectory();
    if (!mediaDir) return;
    const target = resolveSafeMediaFileInDir(eggAudioLinkFilename(eggId), mediaDir);
    if (target) {
        rm(target, { force: true }).catch(() => {});
    }
}

export function resolveSafeMediaFile(filename: string): string | null {
    const mediaDir = optionalMediaDirectory();
    if (!mediaDir) return null;
    return resolveSafeMediaFileInDir(filename, mediaDir);
}

export function resolveExistingMediaPath(
    attachPath: string | null | undefined,
    mediaDir?: string | null
): string | null {
    return resolveExistingMediaPathInDir(
        attachPath,
        mediaDir !== undefined ? mediaDir : optionalMediaDirectory()
    );
}

export async function readMediaFile(
    attachPath: string | null | undefined,
    mediaDir?: string | null
): Promise<Buffer | null> {
    return readMediaFileInDir(
        attachPath,
        mediaDir !== undefined ? mediaDir : optionalMediaDirectory()
    );
}
