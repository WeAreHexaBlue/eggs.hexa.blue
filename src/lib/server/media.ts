import { createHash, randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { existsSync } from "node:fs";
import { mkdir, rm, unlink, writeFile } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { env } from "$env/dynamic/private";
import { db } from "$lib/server/db";
import { embedhost } from "$lib/server/db/bot-schema";
import {
    extractHtmlMediaAndMeta,
    normalizeTenorUrl,
    SUPPORTED_FILETYPE_REGEX
} from "$lib/server/embed-preview-parse";
import { averageHashFromGray8x8 } from "$lib/server/pdq";
import {
    countMediaPackets,
    getStreamInfo,
    MediaTooBigError,
    NATIVE_AUDIO_CODECS,
    NATIVE_VIDEO_CODECS,
    runMediaCommand,
    SUPPORTED_MEDIA_EXTS,
    supportedMediaExt,
    UnsupportedMediaError,
    UPLOAD_LIMIT,
    wrapAudioBufferToMp4,
    wrapAudioFileToMp4,
    type MediaContentType,
    type StreamInfo
} from "./media-ffmpeg";
import {
    audioWrapperSourceFilename,
    eggAudioLinkFilename,
    EXT_TO_MIME,
    isAudioFilename,
    isAudioUrl,
    mediaFilenameFromPath,
    mimeForFilename,
    parseEggAudioLinkId,
    readMediaFile as readMediaFileInDir,
    resolveExistingMediaPath as resolveExistingMediaPathInDir,
    resolveSafeMediaFileInDir
} from "./media-files";

export const MAX_HTML_RESOLVE_BYTES = 2 * 1024 * 1024;
export const DISCORDBOT_USER_AGENT =
    "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)";
export const TELEGRAMBOT_USER_AGENT = "TelegramBot (like TwitterBot)";
export const BROWSER_USER_AGENT =
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
export {
    getStreamInfo,
    MediaTooBigError,
    NATIVE_AUDIO_CODECS,
    NATIVE_VIDEO_CODECS,
    SUPPORTED_FILETYPE_REGEX,
    SUPPORTED_MEDIA_EXTS,
    supportedMediaExt,
    UnsupportedMediaError,
    UPLOAD_LIMIT,
    wrapAudioBufferToMp4,
    wrapAudioFileToMp4,
    type MediaContentType,
    type StreamInfo
};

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

export { mediaFilenameFromPath, mimeForFilename };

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

export async function resolveRedirectUrl(
    rawUrl: string,
    timeoutMs = 5_000,
    headers: Record<string, string> = {}
): Promise<string | null> {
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
                method: "HEAD",
                headers,
                redirect: "manual",
                signal: controller.signal
            });
            await res.body?.cancel();

            if (res.status >= 300 && res.status < 400) {
                if (hop === 4) return null;
                const location = res.headers.get("location");
                if (!location) return null;
                currentUrl = new URL(location, currentUrl).toString();
                continue;
            }

            if (res.status >= 200 && res.status < 400) {
                return currentUrl;
            }
            return null;
        } catch {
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

            const hashRes = await runMediaCommand("ffmpeg", [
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

            const encRes = await runMediaCommand("ffmpeg", webpArgs);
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

    const attachHash = createHash("sha256").update(attachBytes).digest("hex");

    if (contentType === "audio") {
        const outPath = path.join(mediaDir, `${fileId}.mp4`);
        const wrapped = await wrapAudioBufferToMp4(attachBytes, filename, outPath, streams);
        if (!wrapped) return null;
        return { attachPath: outPath, attachHash };
    }

    const outPath = path.join(mediaDir, `${fileId}.${ext}`);
    await writeFile(outPath, attachBytes);

    return { attachPath: outPath, attachHash };
}

export function optionalMediaDirectory(): string | null {
    const dir = env.MEDIA_PATH?.trim();
    return dir || null;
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
        .catch(() => null)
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
        const sourcePath = resolveExistingMediaPath(sourceName, mediaDir);
        if (!sourcePath) return null;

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

            const wrappedPath = await runDeduplicatedAudioWrap(target, async () => {
                const ok = await wrapAudioFileToMp4(sourcePath, target);
                return ok && existsSync(target) ? target : null;
            });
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
        const wrappedPath = await ensurePlayableAudioFile(wrappedName, async () => egg.attachLink);
        if (!wrappedPath) return null;

        const bytes = await readMediaFile(wrappedPath);
        return bytes ? { bytes, filename: wrappedName } : null;
    }

    return null;
}

export function safeRemoveMedia(attachPath: string | null | undefined): void {
    if (!attachPath) return;
    const target = resolveExistingMediaPath(attachPath) ?? attachPath;
    rm(target, { force: true }).catch(() => {});

    const base = mediaFilenameFromPath(attachPath);
    if (base && isAudioFilename(base)) {
        rm(`${target}.mp4`, { force: true }).catch(() => {});
        const mediaDir = optionalMediaDirectory();
        if (mediaDir) {
            const sidecar = resolveSafeMediaFileInDir(`${base}.mp4`, mediaDir);
            if (sidecar && sidecar !== `${target}.mp4`) {
                rm(sidecar, { force: true }).catch(() => {});
            }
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
    return resolveSafeMediaFileInDir(filename, mediaDirectory());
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

    const accept = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

    for (const ua of [DISCORDBOT_USER_AGENT, TELEGRAMBOT_USER_AGENT]) {
        try {
            const res = await fetchUrlBytesCapped(url, MAX_HTML_RESOLVE_BYTES, 20_000, {
                "User-Agent": ua,
                Accept: accept
            });

            if (!res || res.status !== 200) {
                continue;
            }

            const { candidates } = extractHtmlMediaAndMeta(
                res.bytes.toString("utf8"),
                res.finalUrl
            );
            const found =
                candidates.gif ?? candidates.video ?? candidates.audio ?? candidates.image;
            if (found) return found;
        } catch {
            // Try next fallback User-Agent
        }
    }

    return null;
}
