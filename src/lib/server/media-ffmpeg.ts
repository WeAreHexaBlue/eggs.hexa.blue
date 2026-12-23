import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { EXT_TO_MIME, getContentType } from "./media-files";
import { averageHashFromGray8x8 } from "./pdq";

export const UPLOAD_LIMIT = 20 * 1024 * 1024;
export const MAX_VIDEO_DIM = 4096;
export const MAX_VIDEO_PIXELS = 16_000_000;
export const MAX_MEDIA_DURATION_SEC = 600;
export const MAX_CONCURRENT_MEDIA_JOBS = 4;
const DEFAULT_MAX_STDOUT_BYTES = 4 * 1024 * 1024;
const DEFAULT_MAX_STDERR_BYTES = 512 * 1024;

export const NATIVE_VIDEO_CODECS = new Set(["h264", "vp8", "vp9", "av1"]);
export const NATIVE_AUDIO_CODECS = new Set(["aac", "mp3", "opus", "vorbis"]);
export const SUPPORTED_MEDIA_EXTS: Record<string, Set<string>> = {
    video: new Set(["mp4", "webm"]),
    audio: new Set(["mp3", "ogg", "m4a", "wav", "opus"])
};

export type MediaContentType = "image" | "video" | "audio";

export interface DetectedMediaFormat {
    contentType: MediaContentType;
    ext: string;
    mime: string;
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
    "msnv",
    "qt  ",
    "f4v ",
    "dash"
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

    // EBML / WebM
    if (
        bytes.length >= 4 &&
        bytes[0] === 0x1a &&
        bytes[1] === 0x45 &&
        bytes[2] === 0xdf &&
        bytes[3] === 0xa3
    ) {
        return { contentType: "video", ext: ".webm", mime: "video/webm" };
    }

    // ISO BMFF (MP4 / M4A)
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

export interface StreamInfo {
    codec_type?: string;
    codec_name?: string;
    disposition?: { attached_pic?: number };
    width?: number;
    height?: number;
    pix_fmt?: string;
}

let activeMediaJobs = 0;
const mediaJobWaiters: Array<() => void> = [];

function acquireMediaSlot(): Promise<void> {
    if (activeMediaJobs < MAX_CONCURRENT_MEDIA_JOBS) {
        activeMediaJobs += 1;
        return Promise.resolve();
    }
    return new Promise((resolve) => {
        mediaJobWaiters.push(() => {
            activeMediaJobs += 1;
            resolve();
        });
    });
}

function releaseMediaSlot(): void {
    activeMediaJobs = Math.max(0, activeMediaJobs - 1);
    const next = mediaJobWaiters.shift();
    if (next) next();
}

export async function runMediaCommand(
    cmd: string,
    args: string[],
    timeoutMs = 60_000,
    opts?: { maxStdoutBytes?: number; maxStderrBytes?: number }
): Promise<{ code: number; stdout: Buffer; stderr: Buffer }> {
    const maxStdoutBytes = opts?.maxStdoutBytes ?? DEFAULT_MAX_STDOUT_BYTES;
    const maxStderrBytes = opts?.maxStderrBytes ?? DEFAULT_MAX_STDERR_BYTES;

    await acquireMediaSlot();

    return new Promise((resolve, reject) => {
        let settled = false;
        let slotReleased = false;
        const stdoutChunks: Buffer[] = [];
        const stderrChunks: Buffer[] = [];
        let stdoutBytes = 0;
        let stderrBytes = 0;

        const releaseOnce = () => {
            if (slotReleased) return;
            slotReleased = true;
            releaseMediaSlot();
        };

        const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });

        const finishResolve = (result: { code: number; stdout: Buffer; stderr: Buffer }) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(result);
        };

        const finishReject = (err: Error) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(err);
        };

        const timer = setTimeout(() => {
            child.kill("SIGKILL");
            finishReject(new Error(`${cmd} timed out after ${timeoutMs}ms.`));
        }, timeoutMs);

        child.stdout.on("data", (chunk: Buffer) => {
            if (settled) return;
            stdoutBytes += chunk.byteLength;
            if (stdoutBytes > maxStdoutBytes) {
                child.kill("SIGKILL");
                finishReject(
                    new Error(`${cmd} stdout exceeded max buffer limit of ${maxStdoutBytes} bytes.`)
                );
                return;
            }
            stdoutChunks.push(chunk);
        });
        child.stderr.on("data", (chunk: Buffer) => {
            if (stderrBytes >= maxStderrBytes) return;
            const remaining = maxStderrBytes - stderrBytes;
            if (chunk.byteLength > remaining) {
                stderrChunks.push(chunk.subarray(0, remaining));
                stderrBytes = maxStderrBytes;
            } else {
                stderrChunks.push(chunk);
                stderrBytes += chunk.byteLength;
            }
        });
        child.on("error", (err) => {
            releaseOnce();
            finishReject(err);
        });
        child.on("close", (code) => {
            releaseOnce();
            finishResolve({
                code: code ?? -1,
                stdout: Buffer.concat(stdoutChunks, stdoutBytes),
                stderr: Buffer.concat(stderrChunks, stderrBytes)
            });
        });
    });
}

export async function probeMediaInfoFromPath(
    filePath: string
): Promise<{ streams: StreamInfo[]; duration: number | null }> {
    try {
        const { code, stdout } = await runMediaCommand("ffprobe", [
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-show_entries",
            "stream=codec_type,codec_name,width,height,pix_fmt:stream_disposition=attached_pic:format=duration",
            "-of",
            "json",
            filePath
        ]);

        if (code !== 0) return { streams: [], duration: null };
        const data = JSON.parse(stdout.toString("utf8")) as {
            streams?: StreamInfo[];
            format?: { duration?: string };
        };
        const streams = Array.isArray(data.streams) ? data.streams : [];
        const rawDuration = Number(data.format?.duration);
        const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : null;
        return { streams, duration };
    } catch {
        return { streams: [], duration: null };
    }
}

export async function probeStreamInfoFromPath(filePath: string): Promise<StreamInfo[]> {
    return (await probeMediaInfoFromPath(filePath)).streams;
}

export async function getStreamInfo(filebytes: Buffer): Promise<StreamInfo[]> {
    const tmpPath = path.join(tmpdir(), `seggs-probe-${randomUUID()}.tmp`);

    try {
        await writeFile(tmpPath, filebytes);
        return await probeStreamInfoFromPath(tmpPath);
    } catch {
        return [];
    } finally {
        await unlink(tmpPath).catch(() => {});
    }
}

export function supportedMediaExt(
    filename: string,
    contentType: MediaContentType,
    streams: StreamInfo[]
): string | null {
    const match = /\.([a-zA-Z0-9]+)$/.exec(filename);
    if (!match) return null;

    const ext = match[1].toLowerCase();
    if (!SUPPORTED_MEDIA_EXTS[contentType]?.has(ext)) return null;

    for (const stream of streams) {
        const codec = stream.codec_name ?? "";
        if (stream.codec_type === "video") {
            if (contentType === "audio" && stream.disposition?.attached_pic) continue;
            if (!NATIVE_VIDEO_CODECS.has(codec)) return null;
        } else if (stream.codec_type === "audio") {
            if (!NATIVE_AUDIO_CODECS.has(codec) && !codec.startsWith("pcm")) return null;
        }
    }

    return ext;
}

export async function countMediaPackets(tmpPath: string): Promise<number> {
    try {
        const { code, stdout } = await runMediaCommand("ffprobe", [
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-select_streams",
            "v:0",
            "-count_packets",
            "-show_entries",
            "stream=nb_read_packets",
            "-of",
            "csv=p=0",
            tmpPath
        ]);
        if (code !== 0) return 1;
        const count = Number(stdout.toString("utf8").trim());
        return Number.isFinite(count) && count > 0 ? count : 1;
    } catch {
        return 1;
    }
}

async function generateAudioCoverImage(
    inputPath: string,
    coverPath: string,
    streams: StreamInfo[]
): Promise<boolean> {
    const hasAttachedPic = streams.some(
        (s) => s.codec_type === "video" && s.disposition?.attached_pic === 1
    );

    if (hasAttachedPic) {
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
            return true;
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
        return true;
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
    return solidRes.code === 0 && existsSync(coverPath);
}

/**
 * Wraps an audio file on disk into a lightweight 2fps H.264/AAC MP4 using embedded
 * album art (`attached_pic`) or a static waveform card so Discord MediaGallery plays it inline.
 */
export async function wrapAudioFileToMp4(
    inputPath: string,
    outPath: string,
    streams?: StreamInfo[]
): Promise<boolean> {
    const info = await probeMediaInfoFromPath(inputPath);
    const probed = streams ?? info.streams;
    if (probed.length === 0) return false;

    await mkdir(path.dirname(outPath), { recursive: true });
    const jobId = randomUUID();
    const coverPath = path.join(tmpdir(), `seggs-cover-${jobId}.png`);
    const outTmpPath = `${outPath}.${jobId}.tmp.mp4`;
    const loopCover = info.duration !== null && info.duration >= 1;

    try {
        const hasCover = await generateAudioCoverImage(inputPath, coverPath, probed);
        if (!hasCover) return false;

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
                await rm(outTmpPath, { force: true }).catch(() => {});
                return false;
            }

            const fileStat = await stat(outTmpPath);
            if (fileStat.size <= UPLOAD_LIMIT) {
                await rename(outTmpPath, outPath);
                return true;
            }

            await rm(outTmpPath, { force: true }).catch(() => {});
        }

        throw new MediaTooBigError();
    } finally {
        await unlink(coverPath).catch(() => {});
        await rm(outTmpPath, { force: true }).catch(() => {});
    }
}

export async function wrapAudioBufferToMp4(
    attachBytes: Buffer,
    _filename: string,
    outPath: string,
    streams?: StreamInfo[]
): Promise<boolean> {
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
        return await wrapAudioFileToMp4(tmpInput, outPath, streams);
    } finally {
        await unlink(tmpInput).catch(() => {});
    }
}

const MAX_IMAGE_DIM = 16_384;
const MAX_IMAGE_PIXELS = 64_000_000;
const MAX_ANIM_DIM = 4096;
const MAX_ANIM_FRAME_PIXELS = 16_000_000;
const MAX_ANIM_TOTAL_PIXELS = 256_000_000;
const MAX_ANIM_FRAMES = 300;

export interface ProcessedAttachment {
    attachPath: string;
    attachHash: string;
    contentType: MediaContentType;
    detectedExt: string;
    detectedMime: string;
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

    const contentType: MediaContentType =
        detected.contentType === "image"
            ? "image"
            : (() => {
                  const hinted = getContentType(filename, mimeType);
                  return hinted === "audio" || hinted === "video" ? hinted : detected.contentType;
              })();

    await mkdir(mediaDir, { recursive: true });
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
                await rm(outPath, { force: true }).catch(() => {});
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
            supportedMediaExt(filename, contentType, streams) ??
            supportedMediaExt(`upload${detected.ext}`, contentType, streams);
        if (!ext) {
            throw new UnsupportedMediaError();
        }

        const attachHash = createHash("sha256").update(attachBytes).digest("hex");

        if (contentType === "audio") {
            const outPath = path.join(mediaDir, `${fileId}.mp4`);
            const wrapped = await wrapAudioFileToMp4(tmpProbePath, outPath, streams);
            if (!wrapped) return null;
            return {
                attachPath: outPath,
                attachHash,
                contentType: "audio",
                detectedExt: `.${ext}`,
                detectedMime: detected.mime
            };
        }

        const outPath = path.join(mediaDir, `${fileId}.${ext}`);
        await writeFile(outPath, attachBytes);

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
