import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rm, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { EXT_TO_MIME, getContentType } from "./media-files";
import {
    detectMediaFormat,
    hasWebmDocType,
    isFfmpegStorageStderr,
    isStorageFsError,
    MAX_ANIM_DIM,
    MAX_ANIM_FRAME_PIXELS,
    MAX_ANIM_FRAMES,
    MAX_ANIM_TOTAL_PIXELS,
    MAX_IMAGE_DIM,
    MAX_IMAGE_PIXELS,
    MAX_MEDIA_DURATION_SEC,
    MAX_VIDEO_DIM,
    MAX_VIDEO_PIXELS,
    MediaStorageError,
    MediaTooBigError,
    supportedMediaExt,
    UnsupportedMediaError,
    UPLOAD_LIMIT,
    type MediaContentType
} from "./media-format";
import { wrapAudioFileToMp4WithMeta } from "./media-audio-wrap";
import { countMediaPackets, probeMediaInfoFromPath, runMediaCommand } from "./media-runner";
import { averageHashFromGray8x8 } from "./pdq";

export interface ProcessedAttachment {
    attachPath: string;
    attachHash: string;
    contentType: MediaContentType;
    detectedExt: string;
    detectedMime: string;
    /** Extracted embedded cover art (PNG) when an audio file contained `attached_pic`. */
    coverBytes?: Buffer;
}

export async function processAttachmentToDir(
    attachBytes: Buffer,
    filename: string,
    mimeType: string | null | undefined,
    mediaDir: string
): Promise<ProcessedAttachment | null> {
    if (attachBytes.byteLength > UPLOAD_LIMIT) {
        throw new MediaTooBigError();
    }

    const detected = detectMediaFormat(attachBytes);
    if (!detected) {
        throw new UnsupportedMediaError("Unsupported or unrecognized media format.");
    }

    if (detected.ext === ".webm" && !hasWebmDocType(attachBytes)) {
        throw new UnsupportedMediaError("Only WebM containers are supported (not MKV).");
    }

    // Never allow filename/MIME hints to downgrade a detected image or video to audio.
    const contentType: MediaContentType =
        detected.contentType === "image" || detected.contentType === "video"
            ? detected.contentType
            : (() => {
                  const hinted = getContentType(filename, mimeType);
                  return hinted === "audio" || hinted === "video" ? hinted : detected.contentType;
              })();

    try {
        await mkdir(mediaDir, { recursive: true });
    } catch (err) {
        if (isStorageFsError(err)) {
            console.error("[media] Failed to prepare media directory:", err);
            throw new MediaStorageError(
                `Failed to prepare media directory: ${(err as Error).message}`
            );
        }
        throw err;
    }
    const fileId = randomUUID();

    if (contentType === "image") {
        const outPath = path.join(mediaDir, `${fileId}.webp`);
        const tmpPath = path.join(tmpdir(), `seggs-img-${fileId}${detected.ext}`);

        try {
            await writeFile(tmpPath, attachBytes);

            const info = await probeMediaInfoFromPath(tmpPath);
            const vStreams = info.streams.filter((s) => s.codec_type === "video");
            if (vStreams.length === 0) {
                throw new UnsupportedMediaError("Image file contains no valid video stream.");
            }
            let maxFramePixels = 0;
            for (const vStream of vStreams) {
                const width = vStream.width ?? 0;
                const height = vStream.height ?? 0;
                if (
                    width <= 0 ||
                    height <= 0 ||
                    width > MAX_IMAGE_DIM ||
                    height > MAX_IMAGE_DIM ||
                    width * height > MAX_IMAGE_PIXELS
                ) {
                    throw new UnsupportedMediaError("Image dimensions exceed safety limits.");
                }
                if (width * height > maxFramePixels) {
                    maxFramePixels = width * height;
                }
            }

            const hashRes = await runMediaCommand("ffmpeg", [
                "-nostdin",
                "-v",
                "error",
                "-protocol_whitelist",
                "file,pipe",
                "-i",
                tmpPath,
                "-frames:v",
                "1",
                "-vf",
                "format=gray,scale=8:8:flags=lanczos",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "gray",
                "pipe:1"
            ]);

            if (hashRes.code !== 0 || hashRes.stdout.length !== 64) {
                throw new UnsupportedMediaError("Failed to decode image.");
            }

            const attachHash = averageHashFromGray8x8(hashRes.stdout);
            const packets =
                detected.ext === ".gif" || detected.ext === ".webp" || detected.ext === ".png"
                    ? await countMediaPackets(tmpPath)
                    : 1;

            let frameCap = MAX_ANIM_FRAMES;
            if (packets > 1) {
                for (const vStream of vStreams) {
                    const width = vStream.width ?? 0;
                    const height = vStream.height ?? 0;
                    if (
                        width > MAX_ANIM_DIM ||
                        height > MAX_ANIM_DIM ||
                        width * height > MAX_ANIM_FRAME_PIXELS
                    ) {
                        throw new UnsupportedMediaError(
                            "Animated image dimensions exceed safety limits."
                        );
                    }
                }
                frameCap = Math.min(
                    MAX_ANIM_FRAMES,
                    Math.max(1, Math.floor(MAX_ANIM_TOTAL_PIXELS / Math.max(maxFramePixels, 1)))
                );
            }

            const webpArgs =
                packets > 1
                    ? [
                          "-nostdin",
                          "-y",
                          "-v",
                          "error",
                          "-protocol_whitelist",
                          "file,pipe",
                          "-i",
                          tmpPath,
                          "-frames:v",
                          String(frameCap),
                          "-c:v",
                          "libwebp_anim",
                          "-quality",
                          "80",
                          "-loop",
                          "0",
                          "-preset",
                          "default",
                          "-f",
                          "webp",
                          outPath
                      ]
                    : [
                          "-nostdin",
                          "-y",
                          "-v",
                          "error",
                          "-protocol_whitelist",
                          "file,pipe",
                          "-i",
                          tmpPath,
                          "-frames:v",
                          "1",
                          "-c:v",
                          "libwebp",
                          "-quality",
                          "80",
                          "-f",
                          "webp",
                          outPath
                      ];

            const encRes = await runMediaCommand("ffmpeg", webpArgs);
            if (encRes.code !== 0 || !existsSync(outPath)) {
                const stderr = encRes.stderr.toString("utf8").trim().slice(0, 1000);
                console.error("[media] ffmpeg webp encode failed:", {
                    code: encRes.code,
                    outPath,
                    packets,
                    stderr
                });
                await rm(outPath, { force: true }).catch(() => {});
                if (isFfmpegStorageStderr(stderr)) {
                    throw new MediaStorageError(`Failed to write media file: ${stderr}`);
                }
                return null;
            }

            const outStat = await stat(outPath);
            if (outStat.size > UPLOAD_LIMIT) {
                await rm(outPath, { force: true }).catch(() => {});
                throw new MediaTooBigError();
            }

            return {
                attachPath: outPath,
                attachHash,
                contentType: "image",
                detectedExt: detected.ext,
                detectedMime: detected.mime
            };
        } catch (err) {
            await rm(outPath, { force: true }).catch(() => {});
            if (isStorageFsError(err)) {
                throw new MediaStorageError(`Media filesystem error: ${(err as Error).message}`);
            }
            throw err;
        } finally {
            await unlink(tmpPath).catch(() => {});
        }
    }

    const tmpProbePath = path.join(tmpdir(), `seggs-media-${fileId}${detected.ext}`);
    try {
        await writeFile(tmpProbePath, attachBytes);
        const info = await probeMediaInfoFromPath(tmpProbePath);
        const streams = info.streams;
        if (streams.length === 0) return null;

        if (info.duration !== null && info.duration > MAX_MEDIA_DURATION_SEC) {
            throw new UnsupportedMediaError("Media duration exceeds safety limits.");
        }

        if (contentType === "video") {
            const vStreams = streams.filter(
                (s) => s.codec_type === "video" && !s.disposition?.attached_pic
            );
            if (vStreams.length === 0) {
                throw new UnsupportedMediaError("Video file contains no valid video stream.");
            }
            for (const vStream of vStreams) {
                const width = vStream.width ?? 0;
                const height = vStream.height ?? 0;
                if (
                    width <= 0 ||
                    height <= 0 ||
                    width > MAX_VIDEO_DIM ||
                    height > MAX_VIDEO_DIM ||
                    width * height > MAX_VIDEO_PIXELS
                ) {
                    throw new UnsupportedMediaError("Video dimensions exceed safety limits.");
                }
            }
        }

        const ext =
            supportedMediaExt(filename, contentType, streams, info.formatName) ??
            supportedMediaExt(`upload${detected.ext}`, contentType, streams, info.formatName);
        if (!ext) {
            throw new UnsupportedMediaError();
        }

        const attachHash = createHash("sha256").update(attachBytes).digest("hex");

        if (contentType === "audio") {
            const outPath = path.join(mediaDir, `${fileId}.mp4`);
            const wrapped = await wrapAudioFileToMp4WithMeta(tmpProbePath, outPath, streams);
            if (!wrapped.ok) return null;
            return {
                attachPath: outPath,
                attachHash,
                contentType: "audio",
                detectedExt: `.${ext}`,
                detectedMime: detected.mime,
                ...(wrapped.coverBytes ? { coverBytes: wrapped.coverBytes } : {})
            };
        }

        // Remux uploaded videos to strip metadata, subtitles, attachments, and trailing polyglots.
        const outPath = path.join(mediaDir, `${fileId}.${ext}`);
        const remuxArgs = [
            "-nostdin",
            "-y",
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            tmpProbePath,
            "-map",
            "0:v:0",
            "-map",
            "0:a?",
            "-map_metadata",
            "-1",
            "-c",
            "copy",
            ...(ext === "mp4" ? ["-movflags", "+faststart", "-f", "mp4"] : ["-f", "webm"]),
            outPath
        ];

        let remuxRes: Awaited<ReturnType<typeof runMediaCommand>>;
        let outStat: Awaited<ReturnType<typeof stat>>;
        try {
            remuxRes = await runMediaCommand("ffmpeg", remuxArgs);
            if (remuxRes.code !== 0 || !existsSync(outPath)) {
                const stderr = remuxRes.stderr.toString("utf8").trim().slice(0, 1000);
                console.error("[media] ffmpeg video remux failed:", {
                    code: remuxRes.code,
                    outPath,
                    ext,
                    stderr
                });
                await rm(outPath, { force: true }).catch(() => {});
                if (isFfmpegStorageStderr(stderr)) {
                    throw new MediaStorageError(`Failed to write media file: ${stderr}`);
                }
                return null;
            }

            outStat = await stat(outPath);
        } catch (err) {
            await rm(outPath, { force: true }).catch(() => {});
            if (isStorageFsError(err)) {
                throw new MediaStorageError(`Media filesystem error: ${(err as Error).message}`);
            }
            throw err;
        }
        if (outStat.size > UPLOAD_LIMIT) {
            await rm(outPath, { force: true }).catch(() => {});
            throw new MediaTooBigError();
        }

        return {
            attachPath: outPath,
            attachHash,
            contentType: "video",
            detectedExt: `.${ext}`,
            detectedMime: EXT_TO_MIME[`.${ext}`] ?? detected.mime
        };
    } finally {
        await unlink(tmpProbePath).catch(() => {});
    }
}
