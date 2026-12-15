import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export const UPLOAD_LIMIT = 20 * 1024 * 1024;
export const NATIVE_VIDEO_CODECS = new Set(["h264", "vp8", "vp9", "av1"]);
export const NATIVE_AUDIO_CODECS = new Set(["aac", "mp3", "opus", "vorbis"]);
export const SUPPORTED_MEDIA_EXTS: Record<string, Set<string>> = {
    video: new Set(["mp4", "webm"]),
    audio: new Set(["mp3", "ogg", "m4a", "wav", "opus"])
};

export type MediaContentType = "image" | "video" | "audio";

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

export function runMediaCommand(
    cmd: string,
    args: string[],
    timeoutMs = 60_000
): Promise<{ code: number; stdout: Buffer; stderr: Buffer }> {
    return new Promise((resolve, reject) => {
        const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
        const stdoutChunks: Buffer[] = [];
        const stderrChunks: Buffer[] = [];

        const timer = setTimeout(() => {
            child.kill("SIGKILL");
            reject(new Error(`${cmd} timed out after ${timeoutMs}ms.`));
        }, timeoutMs);

        child.stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
        child.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));
        child.on("error", (err) => {
            clearTimeout(timer);
            reject(err);
        });
        child.on("close", (code) => {
            clearTimeout(timer);
            resolve({
                code: code ?? -1,
                stdout: Buffer.concat(stdoutChunks),
                stderr: Buffer.concat(stderrChunks)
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
            "-y",
            "-v",
            "error",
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
        "-y",
        "-v",
        "error",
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
                ? ["-loop", "1", "-framerate", "2", "-i", coverPath]
                : ["-framerate", "2", "-i", coverPath];
            const tailArgs = loopCover ? ["-shortest"] : [];

            const encRes = await runMediaCommand("ffmpeg", [
                "-y",
                "-v",
                "error",
                ...inputArgs,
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
    filename: string,
    outPath: string,
    streams?: StreamInfo[]
): Promise<boolean> {
    const ext = path.extname(filename).toLowerCase() || ".mp3";
    const tmpInput = path.join(tmpdir(), `seggs-aud-${randomUUID()}${ext}`);

    try {
        await writeFile(tmpInput, attachBytes);
        return await wrapAudioFileToMp4(tmpInput, outPath, streams);
    } finally {
        await unlink(tmpInput).catch(() => {});
    }
}
