import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { env } from "$env/dynamic/private";
import { db } from "$lib/server/db";
import { embedhost } from "$lib/server/db/bot-schema";
import { averageHashFromGray8x8 } from "$lib/server/pdq";

export const UPLOAD_LIMIT = 20 * 1024 * 1024;
export const MAX_HTML_RESOLVE_BYTES = 2 * 1024 * 1024;

export const SUPPORTED_FILETYPE_REGEX =
    /\.(gif|png|jpg|jpeg|webp|mp4|webm|mp3|ogg|wav|opus|m4a)(?:[?#].*)?$/i;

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

const MIME_TO_EXT: Record<string, string> = {
    "image/webp": ".webp",
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/gif": ".gif",
    "video/mp4": ".mp4",
    "video/webm": ".webm",
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/ogg": ".ogg",
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/opus": ".opus",
    "audio/mp4": ".m4a",
    "audio/x-m4a": ".m4a"
};

const EXT_TO_MIME: Record<string, string> = {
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

export function getContentType(
    filenameOrUrl: string,
    mimeType?: string | null
): MediaContentType | null {
    if (mimeType) {
        const base = mimeType.split(";", 1)[0].trim().toLowerCase();
        if (base.startsWith("image/")) return "image";
        if (base.startsWith("video/")) return "video";
        if (base.startsWith("audio/")) return "audio";
    }

    const clean = filenameOrUrl.split("?")[0].split("#")[0].toLowerCase();
    const ext = path.extname(clean);
    const mime = EXT_TO_MIME[ext];
    if (!mime) return null;

    if (mime.startsWith("image/")) return "image";
    if (mime.startsWith("video/")) return "video";
    if (mime.startsWith("audio/")) return "audio";
    return null;
}

function ipv4ToInt(ip: string): number {
    const parts = ip.split(".").map(Number);
    return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

export function isPrivateOrReservedIp(ip: string): boolean {
    const kind = net.isIP(ip);
    if (kind === 0) return true;

    if (kind === 4) {
        const n = ipv4ToInt(ip);
        // 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8,
        // 169.254.0.0/16, 172.16.0.0/12, 192.0.0.0/24, 192.0.2.0/24,
        // 192.168.0.0/16, 198.18.0.0/15, 198.51.100.0/24, 203.0.113.0/24,
        // 224.0.0.0/4 (multicast) and 240.0.0.0/4 (reserved/broadcast)
        if (n >>> 24 === 0) return true;
        if (n >>> 24 === 10) return true;
        if (n >>> 22 === ((100 << 2) | 1)) return true; // 100.64.0.0/10
        if (n >>> 24 === 127) return true;
        if (n >>> 16 === ((169 << 8) | 254)) return true;
        if (n >>> 20 === ((172 << 4) | 1)) return true; // 172.16.0.0/12
        if (n >>> 8 === ((192 << 16) | 0)) return true;
        if (n >>> 8 === ((192 << 16) | 2)) return true;
        if (n >>> 16 === ((192 << 8) | 168)) return true;
        if (n >>> 17 === ((198 << 7) | 9)) return true; // 198.18.0.0/15
        if (n >>> 8 === ((198 << 16) | (51 << 8) | 100)) return true;
        if (n >>> 8 === ((203 << 16) | (0 << 8) | 113)) return true;
        if (n >>> 28 >= 14) return true; // 224.0.0.0+
        return false;
    }

    const lower = ip.toLowerCase().split("%", 1)[0];
    if (lower === "::" || lower === "::1") return true;

    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(lower);
    if (mapped) return isPrivateOrReservedIp(mapped[1]);

    // fc00::/7 (ULA), fe80::/10 (link-local), ff00::/8 (multicast)
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true;
    if (/^fe[89ab]/.test(lower)) return true;
    if (lower.startsWith("ff")) return true;

    return false;
}

/** Validates an external HTTP(S) URL and blocks private/loopback SSRF targets. */
export async function isSafeExternalUrl(rawUrl: string): Promise<boolean> {
    let parsed: URL;
    try {
        parsed = new URL(rawUrl);
    } catch {
        return false;
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return false;
    }

    const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (
        !hostname ||
        hostname === "localhost" ||
        hostname.endsWith(".localhost") ||
        hostname.endsWith(".local") ||
        hostname.endsWith(".internal")
    ) {
        return false;
    }

    if (net.isIP(hostname)) {
        return !isPrivateOrReservedIp(hostname);
    }

    try {
        const records = await lookup(hostname, { all: true });
        if (records.length === 0) return false;
        return records.every((record) => !isPrivateOrReservedIp(record.address));
    } catch {
        return false;
    }
}

export async function fetchUrlBytesCapped(
    rawUrl: string,
    maxBytes: number,
    timeoutMs: number,
    headers: Record<string, string> = {}
): Promise<{ status: number; bytes: Buffer; finalUrl: string; contentType: string | null } | null> {
    let currentUrl = rawUrl;
    const deadline = Date.now() + timeoutMs;

    for (let hop = 0; hop < 5; hop++) {
        if (!(await isSafeExternalUrl(currentUrl))) {
            return null;
        }

        const remaining = deadline - Date.now();
        if (remaining <= 0) return null;

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), remaining);

        try {
            const res = await fetch(currentUrl, {
                headers,
                redirect: "manual",
                signal: controller.signal
            });

            if (res.status >= 300 && res.status < 400) {
                const location = res.headers.get("location");
                await res.body?.cancel();
                if (!location) return null;
                currentUrl = new URL(location, currentUrl).toString();
                continue;
            }

            if (res.status !== 200 || !res.body) {
                await res.body?.cancel();
                return {
                    status: res.status,
                    bytes: Buffer.alloc(0),
                    finalUrl: currentUrl,
                    contentType: res.headers.get("content-type")
                };
            }

            const lengthHeader = Number(res.headers.get("content-length"));
            if (Number.isFinite(lengthHeader) && lengthHeader > maxBytes) {
                await res.body.cancel();
                throw new MediaTooBigError();
            }

            const chunks: Buffer[] = [];
            let total = 0;
            const reader = res.body.getReader();

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (!value) continue;

                total += value.byteLength;
                if (total > maxBytes) {
                    await reader.cancel();
                    throw new MediaTooBigError();
                }

                chunks.push(Buffer.from(value));
            }

            return {
                status: 200,
                bytes: Buffer.concat(chunks, total),
                finalUrl: currentUrl,
                contentType: res.headers.get("content-type")
            };
        } catch (error) {
            if (error instanceof MediaTooBigError) throw error;
            return null;
        } finally {
            clearTimeout(timer);
        }
    }

    return null;
}

export async function downloadUrlToBuffer(
    url: string,
    maxBytes = UPLOAD_LIMIT
): Promise<{ bytes: Buffer; filename: string; mimeType: string | null } | null> {
    const result = await fetchUrlBytesCapped(url, maxBytes, 15_000);
    if (!result || result.status !== 200) return null;

    let filename = path.basename(new URL(result.finalUrl).pathname);
    if (!filename || !path.extname(filename)) {
        const mimeBase = result.contentType?.split(";", 1)[0].trim().toLowerCase() ?? "";
        const ext = MIME_TO_EXT[mimeBase] ?? ".mp4";
        filename = `media${ext}`;
    }

    return { bytes: result.bytes, filename, mimeType: result.contentType };
}

function runCommand(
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

export interface StreamInfo {
    codec_type?: string;
    codec_name?: string;
    disposition?: { attached_pic?: number };
}

export async function getStreamInfo(filebytes: Buffer): Promise<StreamInfo[]> {
    const tmpPath = path.join(tmpdir(), `seggs-probe-${randomUUID()}.tmp`);

    try {
        await writeFile(tmpPath, filebytes);
        const { code, stdout } = await runCommand("ffprobe", [
            "-v",
            "error",
            "-show_entries",
            "stream=codec_type,codec_name,disposition",
            "-of",
            "json",
            tmpPath
        ]);

        if (code !== 0) return [];
        const data = JSON.parse(stdout.toString("utf8")) as { streams?: StreamInfo[] };
        return Array.isArray(data.streams) ? data.streams : [];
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

async function countMediaPackets(tmpPath: string): Promise<number> {
    try {
        const { code, stdout } = await runCommand("ffprobe", [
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

export function mediaDirectory(): string {
    const dir = env.MEDIA_PATH?.trim();
    if (!dir) {
        throw new Error("MEDIA_PATH is not configured.");
    }
    return dir;
}

export async function processAttachment(
    attachBytes: Buffer,
    filename: string,
    mimeType?: string | null
): Promise<{ attachPath: string; attachHash: string } | null> {
    const contentType = getContentType(filename, mimeType);
    if (!contentType) return null;

    const mediaDir = mediaDirectory();
    await mkdir(mediaDir, { recursive: true });
    const fileId = randomUUID();

    if (contentType === "image") {
        const outPath = path.join(mediaDir, `${fileId}.webp`);
        const ext = path.extname(filename).toLowerCase() || ".img";
        const tmpPath = path.join(tmpdir(), `seggs-img-${fileId}${ext}`);

        try {
            await writeFile(tmpPath, attachBytes);

            const hashRes = await runCommand("ffmpeg", [
                "-v",
                "error",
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
                ext === ".gif" || ext === ".webp" || ext === ".png" || ext === ".apng"
                    ? await countMediaPackets(tmpPath)
                    : 1;

            const webpArgs =
                packets > 1
                    ? [
                          "-y",
                          "-v",
                          "error",
                          "-i",
                          tmpPath,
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
                          "-y",
                          "-v",
                          "error",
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

            const encRes = await runCommand("ffmpeg", webpArgs);
            if (encRes.code !== 0 || !existsSync(outPath)) {
                await rm(outPath, { force: true });
                return null;
            }

            return { attachPath: outPath, attachHash };
        } finally {
            await unlink(tmpPath).catch(() => {});
        }
    }

    if (attachBytes.byteLength > UPLOAD_LIMIT) {
        throw new MediaTooBigError();
    }

    const streams = await getStreamInfo(attachBytes);
    if (streams.length === 0) return null;

    const ext = supportedMediaExt(filename, contentType, streams);
    if (!ext) {
        throw new UnsupportedMediaError();
    }

    const outPath = path.join(mediaDir, `${fileId}.${ext}`);
    const attachHash = createHash("sha256").update(attachBytes).digest("hex");
    await writeFile(outPath, attachBytes);

    return { attachPath: outPath, attachHash };
}

export function safeRemoveMedia(attachPath: string | null | undefined): void {
    if (!attachPath) return;
    rm(attachPath, { force: true }).catch(() => {});
}

export function mediaFilenameFromPath(attachPath: string | null | undefined): string | null {
    if (!attachPath) return null;
    return path.basename(attachPath);
}

export function resolveSafeMediaFile(filename: string): string | null {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(filename)) return null;
    if (filename.includes("..")) return null;

    const mediaDir = path.resolve(mediaDirectory());
    const target = path.resolve(mediaDir, filename);

    if (!target.startsWith(`${mediaDir}${path.sep}`)) return null;
    return target;
}

export async function readMediaFile(attachPath: string | null | undefined): Promise<Buffer | null> {
    if (!attachPath || !existsSync(attachPath)) return null;
    try {
        return await readFile(attachPath);
    } catch {
        return null;
    }
}

export function normalizeHost(value: string): string {
    let normalized = value.trim().toLowerCase();

    if (normalized.includes("//")) {
        try {
            normalized = new URL(normalized).host;
        } catch {
            return "";
        }
    } else {
        normalized = normalized.split("/", 1)[0];
    }

    return normalized
        .split(":", 1)[0]
        .replace(/^\.+|\.+$/g, "")
        .replace(/^www\./, "");
}

const EMBED_HOST_TTL = 30_000;
let embedHostCache: { hosts: string[]; at: number } | null = null;

export function invalidateEmbedHostCache(): void {
    embedHostCache = null;
}

export async function getEmbedHosts(): Promise<string[]> {
    if (embedHostCache && Date.now() - embedHostCache.at < EMBED_HOST_TTL) {
        return embedHostCache.hosts;
    }

    const rows = await db.select({ host: embedhost.host }).from(embedhost);
    const hosts = rows.map((r) => r.host.toLowerCase());
    embedHostCache = { hosts, at: Date.now() };
    return hosts;
}

export async function isNativeEmbed(url: string): Promise<boolean> {
    let netloc: string;
    try {
        netloc = new URL(url).hostname.toLowerCase();
    } catch {
        return false;
    }

    const hosts = await getEmbedHosts();
    return hosts.some((host) => netloc === host || netloc.endsWith(`.${host}`));
}

function normalizeTenorUrl(url: string): string {
    if (!url.toLowerCase().includes("tenor.com")) return url;
    const match = /tenor\.com\/(?:m\/)?([a-zA-Z0-9_-]+)\//.exec(url);
    return match ? `https://c.tenor.com/${match[1]}/tenor.gif` : url;
}

function unescapeHtmlEntities(value: string): string {
    return value
        .replaceAll("&amp;", "&")
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">")
        .replaceAll("&quot;", '"')
        .replaceAll("&#39;", "'")
        .replaceAll("&#x27;", "'");
}

export async function resolveMediaUrl(url: string): Promise<string | null> {
    if (!url.startsWith("http://") && !url.startsWith("https://")) {
        return null;
    }

    if (await isNativeEmbed(url)) {
        return url;
    }

    if (SUPPORTED_FILETYPE_REGEX.test(url)) {
        return normalizeTenorUrl(url);
    }

    try {
        const res = await fetchUrlBytesCapped(url, MAX_HTML_RESOLVE_BYTES, 20_000, {
            "User-Agent": "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discord.com)",
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
        });

        if (!res || res.status !== 200) return null;

        const htmlText = res.bytes.toString("utf8");
        const candidates: {
            video: string | null;
            audio: string | null;
            image: string | null;
            gif: string | null;
        } = { video: null, audio: null, image: null, gif: null };

        for (const tagMatch of htmlText.matchAll(/<meta[^>]+>/gi)) {
            const tag = tagMatch[0];
            const propMatch = /(?:property|name|itemprop)=['"]([^'"]+)['"]/i.exec(tag);
            const contMatch = /content=['"]([^'"]+)['"]/i.exec(tag);

            if (!propMatch || !contMatch) continue;

            const prop = propMatch[1].toLowerCase();
            const mediaLink = normalizeTenorUrl(unescapeHtmlEntities(contMatch[1].trim()));

            if (!SUPPORTED_FILETYPE_REGEX.test(mediaLink)) continue;

            if (
                prop === "og:video" ||
                prop === "og:video:url" ||
                prop === "og:video:secure_url" ||
                prop === "twitter:player:stream"
            ) {
                if (!candidates.video) candidates.video = mediaLink;
            } else if (
                prop === "og:audio" ||
                prop === "og:audio:url" ||
                prop === "og:audio:secure_url"
            ) {
                if (!candidates.audio) candidates.audio = mediaLink;
            } else if (
                prop === "og:image" ||
                prop === "og:image:url" ||
                prop === "og:image:secure_url" ||
                prop === "twitter:image" ||
                prop === "twitter:image:src"
            ) {
                if (!candidates.image) candidates.image = mediaLink;
                if (!candidates.gif && /\.gif(?:[?#].*)?$/i.test(mediaLink)) {
                    candidates.gif = mediaLink;
                }
            }
        }

        return candidates.gif ?? candidates.video ?? candidates.audio ?? candidates.image;
    } catch {
        return null;
    }
}
