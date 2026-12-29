import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
    detectMediaFormat,
    isFfmpegStorageStderr,
    isStorageFsError,
    MAX_IMAGE_DIM,
    MAX_IMAGE_PIXELS,
    MAX_MEDIA_DURATION_SEC,
    MediaStorageError,
    MediaTooBigError,
    SUPPORTED_MEDIA_EXTS,
    UnsupportedMediaError,
    UPLOAD_LIMIT,
    type StreamInfo
} from "./media-format";
import { probeMediaInfoFromPath, runMediaCommand } from "./media-runner";

export interface WrapAudioResult {
    ok: boolean;
    coverBytes?: Buffer;
}

async function generateAudioCoverImage(
    inputPath: string,
    coverPath: string,
    streams: StreamInfo[]
): Promise<{ ok: boolean; usedAttachedPic: boolean }> {
    const attachedPicStream = streams.find(
        (s) => s.codec_type === "video" && s.disposition?.attached_pic === 1
    );

    if (attachedPicStream) {
        const width = attachedPicStream.width ?? 0;
        const height = attachedPicStream.height ?? 0;
        if (
            width <= 0 ||
            height <= 0 ||
            width > MAX_IMAGE_DIM ||
            height > MAX_IMAGE_DIM ||
            width * height > MAX_IMAGE_PIXELS
        ) {
            throw new UnsupportedMediaError("Embedded cover image exceeds safety limits.");
        }

        const artRes = await runMediaCommand("ffmpeg", [
            "-nostdin",
            "-y",
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            inputPath,
            "-map",
            "0:v:0",
            "-frames:v",
            "1",
            "-vf",
            "scale='min(720,iw)':'min(720,ih)':force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2:(ow-iw)/2:(oh-ih)/2:color=#1e1f22",
            coverPath
        ]);
        if (artRes.code === 0 && existsSync(coverPath)) {
            return { ok: true, usedAttachedPic: true };
        }
    }

    const waveRes = await runMediaCommand("ffmpeg", [
        "-nostdin",
        "-y",
        "-v",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-i",
        inputPath,
        "-filter_complex",
        "color=c=#2b2d31:s=800x240[bg];[0:a]aformat=channel_layouts=mono,showwavespic=s=740x176:colors=#5865f2:scale=sqrt:filter=peak[wave];[bg][wave]overlay=(W-w)/2:(H-h)/2:format=auto",
        "-frames:v",
        "1",
        coverPath
    ]);
    if (waveRes.code === 0 && existsSync(coverPath)) {
        return { ok: true, usedAttachedPic: false };
    }

    const solidRes = await runMediaCommand("ffmpeg", [
        "-nostdin",
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=#2b2d31:s=640x180",
        "-frames:v",
        "1",
        coverPath
    ]);
    return { ok: solidRes.code === 0 && existsSync(coverPath), usedAttachedPic: false };
}

/**
 * Wraps an audio file on disk into a lightweight 2fps H.264/AAC MP4 using embedded
 * album art (`attached_pic`, dimension-checked and returned for CSAM scanning) or a
 * static waveform card so Discord MediaGallery plays it inline.
 */
export async function wrapAudioFileToMp4WithMeta(
    inputPath: string,
    outPath: string,
    streams?: StreamInfo[]
): Promise<WrapAudioResult> {
    const info = await probeMediaInfoFromPath(inputPath);
    const probed = streams ?? info.streams;
    if (probed.length === 0) return { ok: false };

    if (info.duration !== null && info.duration > MAX_MEDIA_DURATION_SEC) {
        throw new UnsupportedMediaError("Media duration exceeds safety limits.");
    }

    try {
        await mkdir(path.dirname(outPath), { recursive: true });
    } catch (err) {
        if (isStorageFsError(err)) {
            console.error("[media] Failed to prepare media directory:", err);
            throw new MediaStorageError(
                `Failed to prepare media directory: ${(err as Error).message}`
            );
        }
        throw err;
    }
    const jobId = randomUUID();
    const coverPath = path.join(tmpdir(), `seggs-cover-${jobId}.png`);
    const outTmpPath = `${outPath}.${jobId}.tmp.mp4`;
    const loopCover = info.duration !== null && info.duration >= 1;

    try {
        const cover = await generateAudioCoverImage(inputPath, coverPath, probed);
        if (!cover.ok) return { ok: false };

        const coverBytes = cover.usedAttachedPic ? await readFile(coverPath) : undefined;

        for (const kbps of [128, 96, 64]) {
            const inputArgs = loopCover
                ? [
                      "-protocol_whitelist",
                      "file,pipe",
                      "-loop",
                      "1",
                      "-framerate",
                      "2",
                      "-i",
                      coverPath
                  ]
                : ["-protocol_whitelist", "file,pipe", "-framerate", "2", "-i", coverPath];
            const tailArgs = loopCover ? ["-shortest"] : [];

            const encRes = await runMediaCommand("ffmpeg", [
                "-nostdin",
                "-y",
                "-v",
                "error",
                ...inputArgs,
                "-protocol_whitelist",
                "file,pipe",
                "-i",
                inputPath,
                "-map",
                "0:v:0",
                "-map",
                "1:a:0",
                "-c:v",
                "libx264",
                "-tune",
                "stillimage",
                "-preset",
                "veryfast",
                "-profile:v",
                "baseline",
                "-level",
                "3.1",
                "-pix_fmt",
                "yuv420p",
                "-crf",
                "26",
                "-c:a",
                "aac",
                "-b:a",
                `${kbps}k`,
                ...tailArgs,
                "-movflags",
                "+faststart",
                "-f",
                "mp4",
                outTmpPath
            ]);

            if (encRes.code !== 0 || !existsSync(outTmpPath)) {
                const stderr = encRes.stderr.toString("utf8").trim().slice(0, 1000);
                console.error("[media] ffmpeg audio wrap failed:", {
                    code: encRes.code,
                    outTmpPath,
                    kbps,
                    stderr
                });
                await rm(outTmpPath, { force: true }).catch(() => {});
                if (isFfmpegStorageStderr(stderr)) {
                    throw new MediaStorageError(`Failed to write wrapped audio file: ${stderr}`);
                }
                return { ok: false };
            }

            const fileStat = await stat(outTmpPath);
            if (fileStat.size <= UPLOAD_LIMIT) {
                try {
                    await rename(outTmpPath, outPath);
                } catch (err) {
                    if (isStorageFsError(err)) {
                        console.error("[media] Failed to move wrapped audio file:", err);
                        throw new MediaStorageError(
                            `Failed to store wrapped audio file: ${(err as Error).message}`
                        );
                    }
                    throw err;
                }
                return { ok: true, coverBytes };
            }

            await rm(outTmpPath, { force: true }).catch(() => {});
        }

        throw new MediaTooBigError();
    } finally {
        await unlink(coverPath).catch(() => {});
        await rm(outTmpPath, { force: true }).catch(() => {});
    }
}

export async function wrapAudioFileToMp4(
    inputPath: string,
    outPath: string,
    streams?: StreamInfo[]
): Promise<boolean> {
    return (await wrapAudioFileToMp4WithMeta(inputPath, outPath, streams)).ok;
}

export async function wrapAudioBufferToMp4WithMeta(
    attachBytes: Buffer,
    _filename: string,
    outPath: string,
    streams?: StreamInfo[]
): Promise<WrapAudioResult> {
    const detected = detectMediaFormat(attachBytes);
    const ext =
        detected &&
        detected.contentType === "audio" &&
        SUPPORTED_MEDIA_EXTS.audio.has(detected.ext.slice(1))
            ? detected.ext
            : ".mp3";
    const tmpInput = path.join(tmpdir(), `seggs-aud-${randomUUID()}${ext}`);

    try {
        await writeFile(tmpInput, attachBytes);
        return await wrapAudioFileToMp4WithMeta(tmpInput, outPath, streams);
    } finally {
        await unlink(tmpInput).catch(() => {});
    }
}

export async function wrapAudioBufferToMp4(
    attachBytes: Buffer,
    filename: string,
    outPath: string,
    streams?: StreamInfo[]
): Promise<boolean> {
    return (await wrapAudioBufferToMp4WithMeta(attachBytes, filename, outPath, streams)).ok;
}
