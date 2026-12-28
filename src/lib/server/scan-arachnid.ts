import { randomUUID } from "node:crypto";
import { unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { env } from "$env/dynamic/private";
import { logDevError } from "$lib/server/discord";
import {
    detectMediaFormat,
    getContentType,
    mimeForFilename,
    probeMediaInfoFromPath,
    runMediaCommand,
    UPLOAD_LIMIT,
    type MediaContentType
} from "$lib/server/media";
import { shouldScanMediaForCsam } from "$lib/server/media-files";
import { pdqHash256FromRgb } from "$lib/server/pdq";

const HARMFUL_CLASSIFICATIONS = new Set(["csam", "harmful-abusive-material"]);
const VIDEO_FRAME_BYTES = 256 * 256 * 3;
const MAX_VIDEO_FRAMES = 30;
const MAX_VIDEO_FRAME_STDOUT_BYTES = MAX_VIDEO_FRAMES * VIDEO_FRAME_BYTES + 1024;

export function hasArachnidCredentials(): boolean {
    return Boolean(env.ARACHNID_USER?.trim() && env.ARACHNID_PASSWORD?.trim());
}

export function csamScanNeeded(
    filename: string | null | undefined,
    mimeType?: string | null,
    contentType?: MediaContentType | null
): boolean {
    if (!hasArachnidCredentials()) return false;
    return shouldScanMediaForCsam(filename, mimeType, contentType);
}

/**
 * Computes an FPS that samples up to 30 frames uniformly across the full video duration
 * instead of stopping at 60 seconds.
 */
export function computeVideoSampleFps(durationSec: number | null): number {
    if (durationSec !== null && Number.isFinite(durationSec) && durationSec > 60) {
        return Math.max(0.05, Number((MAX_VIDEO_FRAMES / durationSec).toFixed(4)));
    }
    return 0.5;
}

async function extractVideoRawFrames(tmpPath: string): Promise<Buffer> {
    try {
        const info = await probeMediaInfoFromPath(tmpPath);
        const fps = computeVideoSampleFps(info.duration);
        const { code, stdout, stderr } = await runMediaCommand(
            "ffmpeg",
            [
                "-nostdin",
                "-v",
                "error",
                "-protocol_whitelist",
                "file,pipe",
                "-i",
                tmpPath,
                "-vf",
                `fps=${fps},scale=256:256`,
                "-vframes",
                String(MAX_VIDEO_FRAMES),
                "-f",
                "rawvideo",
                "-pix_fmt",
                "rgb24",
                "pipe:1"
            ],
            60_000,
            { maxStdoutBytes: MAX_VIDEO_FRAME_STDOUT_BYTES }
        );
        if (code !== 0) {
            const msg = stderr.toString("utf8").trim();
            if (msg) await logDevError(`ERROR: FFmpeg extraction failed: ${msg}`);
            return Buffer.alloc(0);
        }
        return stdout;
    } catch {
        return Buffer.alloc(0);
    }
}

export async function extractVideoPdqHashes(vidBytes: Buffer): Promise<string[]> {
    const tmpPath = path.join(tmpdir(), `seggs-pdq-${randomUUID()}.tmp`);

    try {
        await writeFile(tmpPath, vidBytes);
        const raw = await extractVideoRawFrames(tmpPath);
        if (raw.byteLength < VIDEO_FRAME_BYTES) return [];

        const hashes: string[] = [];
        const frameCount = Math.floor(raw.byteLength / VIDEO_FRAME_BYTES);
        for (let i = 0; i < frameCount; i++) {
            const slice = raw.subarray(i * VIDEO_FRAME_BYTES, (i + 1) * VIDEO_FRAME_BYTES);
            hashes.push(pdqHash256FromRgb(slice, 256, 256));
        }
        return hashes;
    } catch (error) {
        await logDevError(`ERROR: Failed extracting PDQ hashes: ${String(error)}`);
        return [];
    } finally {
        await unlink(tmpPath).catch(() => {});
    }
}

export type CsamScanResult = { status: "clean" | "harmful" | "too_big" | "error" };

async function runCsamRequest(
    endpoint: string,
    authHeader: string,
    label: string,
    getClassifications: (payload: Record<string, unknown>) => string[],
    opts: { timeoutMs: number; body: BodyInit; headers: Record<string, string> }
): Promise<CsamScanResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs);

    try {
        const res = await fetch(endpoint, {
            method: "POST",
            headers: { Authorization: authHeader, ...opts.headers },
            body: opts.body,
            signal: controller.signal
        });

        if (res.status === 200) {
            const payload = (await res.json()) as Record<string, unknown>;
            for (const cls of getClassifications(payload)) {
                if (HARMFUL_CLASSIFICATIONS.has(cls)) {
                    await logDevError(`CRITICAL: HARMFUL CONTENT DETECTED: ${cls}`);
                    return { status: "harmful" };
                }
            }
            return { status: "clean" };
        }

        await logDevError(
            `ERROR: Arachnid Shield ${label} Error: HTTP ${res.status} ${await res.text()}`
        );
        return { status: "error" };
    } catch (error) {
        await logDevError(`ERROR: Arachnid Shield connection error: ${String(error)}`);
        return { status: "error" };
    } finally {
        clearTimeout(timer);
    }
}

export async function scanCsam(
    scanBytes: Buffer,
    filename: string,
    opts?: { contentType?: MediaContentType | null; mimeType?: string | null }
): Promise<CsamScanResult> {
    const detected = detectMediaFormat(scanBytes);
    let contentType =
        opts?.contentType ?? detected?.contentType ?? getContentType(filename, opts?.mimeType);

    if (
        contentType === "audio" &&
        (detected?.contentType === "image" || detected?.contentType === "video")
    ) {
        contentType = detected.contentType;
    }

    if (!contentType) {
        await logDevError(
            "ERROR: Could not determine media content type for CSAM scan; failing closed."
        );
        return { status: "error" };
    }

    if (
        (contentType === "audio" || contentType === "video") &&
        scanBytes.byteLength > UPLOAD_LIMIT
    ) {
        const mb = (scanBytes.byteLength / 1024 / 1024).toFixed(1);
        await logDevError(
            `ERROR: Rejected upload: media size ${mb}MB exceeds limit of ${Math.floor(UPLOAD_LIMIT / 1024 / 1024)}MB`
        );
        return { status: "too_big" };
    }

    if (contentType === "audio") {
        return { status: "clean" };
    }

    const user = env.ARACHNID_USER?.trim();
    const password = env.ARACHNID_PASSWORD?.trim();
    if (!user || !password) {
        await logDevError("[Warning] Arachnid Shield credentials missing. Skipping CSAM scan.");
        return { status: "clean" };
    }

    const authHeader = `Basic ${Buffer.from(`${user}:${password}`, "utf8").toString("base64")}`;

    if (contentType === "video") {
        const hashes = await extractVideoPdqHashes(scanBytes);
        if (hashes.length === 0) {
            await logDevError(
                "ERROR: Could not extract frame hashes from video; failing scan closed."
            );
            return { status: "error" };
        }

        return runCsamRequest(
            "https://shield.projectarachnid.com/v1/pdq",
            authHeader,
            "PDQ",
            (data) => {
                const scanned = data.scanned_hashes;
                if (!scanned || typeof scanned !== "object") return [];
                return Object.values(scanned as Record<string, { classification?: string }>).map(
                    (entry) => entry?.classification ?? ""
                );
            },
            {
                timeoutMs: 900_000,
                body: JSON.stringify({ hashes }),
                headers: { "Content-Type": "application/json" }
            }
        );
    }

    const imageContentType =
        detected?.mime ??
        (opts?.mimeType && getContentType("x", opts.mimeType) === "image"
            ? opts.mimeType.split(";", 1)[0].trim().toLowerCase()
            : mimeForFilename(filename));

    return runCsamRequest(
        "https://shield.projectarachnid.com/v1/media",
        authHeader,
        "Media",
        (data) => [typeof data.classification === "string" ? data.classification : ""],
        {
            timeoutMs: 20_000,
            body: Uint8Array.from(scanBytes),
            headers: { "Content-Type": imageContentType }
        }
    );
}
