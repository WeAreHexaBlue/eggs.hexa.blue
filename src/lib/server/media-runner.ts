import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { MediaBusyError, type ProbedMediaInfo, type StreamInfo } from "./media-format";

export const MAX_CONCURRENT_MEDIA_JOBS = 4;
export const MAX_MEDIA_QUEUE_SIZE = 16;
export const MEDIA_QUEUE_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_STDOUT_BYTES = 4 * 1024 * 1024;
const DEFAULT_MAX_STDERR_BYTES = 512 * 1024;

let activeMediaJobs = 0;
const mediaJobWaiters: Array<{
    grant: () => void;
    cancel: () => void;
}> = [];

function acquireMediaSlot(): Promise<void> {
    if (activeMediaJobs < MAX_CONCURRENT_MEDIA_JOBS) {
        activeMediaJobs += 1;
        return Promise.resolve();
    }
    if (mediaJobWaiters.length >= MAX_MEDIA_QUEUE_SIZE) {
        return Promise.reject(new MediaBusyError());
    }

    return new Promise((resolve, reject) => {
        let settled = false;
        const entry = {
            grant: () => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                activeMediaJobs += 1;
                resolve();
            },
            cancel: () => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                reject(new MediaBusyError("Timed out waiting for media processing slot."));
            }
        };

        const timer = setTimeout(() => {
            const idx = mediaJobWaiters.indexOf(entry);
            if (idx >= 0) mediaJobWaiters.splice(idx, 1);
            entry.cancel();
        }, MEDIA_QUEUE_TIMEOUT_MS);

        mediaJobWaiters.push(entry);
    });
}

function releaseMediaSlot(): void {
    activeMediaJobs = Math.max(0, activeMediaJobs - 1);
    const next = mediaJobWaiters.shift();
    if (next) next.grant();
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

export async function probeMediaInfoFromPath(filePath: string): Promise<ProbedMediaInfo> {
    try {
        const { code, stdout } = await runMediaCommand("ffprobe", [
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-show_entries",
            "stream=codec_type,codec_name,width,height,pix_fmt:stream_disposition=attached_pic:format=duration,format_name",
            "-of",
            "json",
            filePath
        ]);

        if (code !== 0) return { streams: [], duration: null, formatName: null };
        const data = JSON.parse(stdout.toString("utf8")) as {
            streams?: StreamInfo[];
            format?: { duration?: string; format_name?: string };
        };
        const streams = Array.isArray(data.streams) ? data.streams : [];
        const rawDuration = Number(data.format?.duration);
        const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : null;
        const formatName =
            typeof data.format?.format_name === "string" ? data.format.format_name : null;
        return { streams, duration, formatName };
    } catch {
        return { streams: [], duration: null, formatName: null };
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
