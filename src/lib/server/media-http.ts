import { lookup } from "node:dns/promises";
import { lookup as dnsLookupCallback } from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";

import { EXT_TO_MIME } from "./media-files";
import { MediaTooBigError, UPLOAD_LIMIT } from "./media-format";
import { isPrivateOrReservedIp } from "./media-ip";

export const MAX_HTML_RESOLVE_BYTES = 2 * 1024 * 1024;
export const SERVER_EGGS_USER_AGENT = "ServerEggsBot/3.0 (+https://eggs.hexa.blue)";
export const DISCORDBOT_USER_AGENT =
    "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)";
export const TELEGRAMBOT_USER_AGENT = "TelegramBot (like TwitterBot)";
export const BROWSER_USER_AGENT =
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MIME_TO_EXT: Record<string, string> = {
    ...Object.fromEntries(Object.entries(EXT_TO_MIME).map(([ext, mime]) => [mime, ext])),
    "audio/mp3": ".mp3",
    "audio/x-wav": ".wav",
    "audio/x-m4a": ".m4a"
};

function isBlockedHostname(hostname: string): boolean {
    const clean = hostname
        .replace(/^\[|\]$/g, "")
        .replace(/\.+$/, "")
        .toLowerCase();
    return (
        !clean ||
        clean === "localhost" ||
        clean.endsWith(".localhost") ||
        clean.endsWith(".local") ||
        clean.endsWith(".internal")
    );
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

    const hostname = parsed.hostname
        .replace(/^\[|\]$/g, "")
        .replace(/\.+$/, "")
        .toLowerCase();
    if (isBlockedHostname(hostname)) {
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

type PinnedLookup = (
    hostname: string,
    options: Record<string, unknown>,
    callback: (
        err: NodeJS.ErrnoException | null,
        address: string | Array<{ address: string; family: number }>,
        family?: number
    ) => void
) => void;

function createSsrfSafeLookup(): PinnedLookup {
    return (hostname, options, callback) => {
        const cleanHost = hostname.replace(/^\[|\]$/g, "").toLowerCase();
        if (net.isIP(cleanHost)) {
            if (isPrivateOrReservedIp(cleanHost)) {
                callback(new Error("Blocked private or reserved IP address."), "");
                return;
            }
            const family = net.isIP(cleanHost);
            if (options?.all) {
                callback(null, [{ address: cleanHost, family }]);
            } else {
                callback(null, cleanHost, family);
            }
            return;
        }

        dnsLookupCallback(cleanHost, { all: true, verbatim: true }, (err, addresses) => {
            if (err || !addresses || addresses.length === 0) {
                callback(err ?? new Error("DNS resolution failed."), "");
                return;
            }
            if (addresses.some((record) => isPrivateOrReservedIp(record.address))) {
                callback(new Error("Blocked private or reserved IP address."), "");
                return;
            }
            if (options?.all) {
                callback(null, addresses);
            } else {
                callback(null, addresses[0].address, addresses[0].family);
            }
        });
    };
}

function safeNodeRequest(
    rawUrl: string,
    opts: {
        method: "GET" | "HEAD";
        headers: Record<string, string>;
        maxBytes: number;
        timeoutMs: number;
        headersOnly?: boolean;
    }
): Promise<{
    status: number;
    location: string | null;
    contentType: string | null;
    bytes: Buffer;
} | null> {
    let parsed: URL;
    try {
        parsed = new URL(rawUrl);
    } catch {
        return Promise.resolve(null);
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return Promise.resolve(null);
    }
    const cleanHost = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (isBlockedHostname(cleanHost)) {
        return Promise.resolve(null);
    }
    if (net.isIP(cleanHost) && isPrivateOrReservedIp(cleanHost)) {
        return Promise.resolve(null);
    }

    const transport = parsed.protocol === "https:" ? https : http;
    const reqOpts: https.RequestOptions = {
        method: opts.method,
        hostname: cleanHost,
        port: parsed.port || undefined,
        path: `${parsed.pathname}${parsed.search}`,
        headers: opts.headers,
        lookup: createSsrfSafeLookup() as unknown as https.RequestOptions["lookup"],
        ...(parsed.protocol === "https:" && !net.isIP(cleanHost) ? { servername: cleanHost } : {})
    };

    return new Promise((resolve, reject) => {
        let settled = false;
        const finishResolve = (
            val: {
                status: number;
                location: string | null;
                contentType: string | null;
                bytes: Buffer;
            } | null
        ) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(val);
        };
        const finishReject = (err: Error) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(err);
        };

        const req = transport.request(reqOpts, (res) => {
            const status = res.statusCode ?? 0;
            const rawLoc = res.headers.location;
            const location = Array.isArray(rawLoc) ? (rawLoc[0] ?? null) : (rawLoc ?? null);
            const rawCt = res.headers["content-type"];
            const contentType = Array.isArray(rawCt) ? (rawCt[0] ?? null) : (rawCt ?? null);

            if (
                opts.method === "HEAD" ||
                opts.headersOnly ||
                (status >= 300 && status < 400) ||
                status !== 200
            ) {
                res.destroy();
                req.destroy();
                finishResolve({ status, location, contentType, bytes: Buffer.alloc(0) });
                return;
            }

            const lengthHeader = Number(res.headers["content-length"]);
            if (Number.isFinite(lengthHeader) && lengthHeader > opts.maxBytes) {
                res.destroy();
                req.destroy();
                finishReject(new MediaTooBigError());
                return;
            }

            const chunks: Buffer[] = [];
            let total = 0;

            res.on("data", (chunk: Buffer) => {
                total += chunk.byteLength;
                if (total > opts.maxBytes) {
                    res.destroy();
                    req.destroy();
                    finishReject(new MediaTooBigError());
                    return;
                }
                chunks.push(chunk);
            });
            res.on("end", () => {
                finishResolve({
                    status,
                    location,
                    contentType,
                    bytes: Buffer.concat(chunks, total)
                });
            });
            res.on("error", () => finishResolve(null));
        });

        const timer = setTimeout(
            () => {
                req.destroy();
                finishResolve(null);
            },
            Math.max(opts.timeoutMs, 1)
        );

        req.on("error", () => finishResolve(null));
        req.end();
    });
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
        const remaining = deadline - Date.now();
        if (remaining <= 0) return null;

        const res = await safeNodeRequest(currentUrl, {
            method: "GET",
            headers,
            maxBytes,
            timeoutMs: remaining
        });
        if (!res) return null;

        if (res.status >= 300 && res.status < 400) {
            if (!res.location) return null;
            try {
                currentUrl = new URL(res.location, currentUrl).toString();
            } catch {
                return null;
            }
            continue;
        }

        return {
            status: res.status,
            bytes: res.bytes,
            finalUrl: currentUrl,
            contentType: res.contentType
        };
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
        const remaining = deadline - Date.now();
        if (remaining <= 0) return null;

        let res;
        try {
            res = await safeNodeRequest(currentUrl, {
                method: "HEAD",
                headers,
                maxBytes: 0,
                timeoutMs: remaining
            });
            // Fall back to a headers-only aborted GET when origins reject HEAD (405/403).
            if (res && (res.status === 405 || res.status === 403)) {
                const retryRemaining = deadline - Date.now();
                if (retryRemaining > 0) {
                    res = await safeNodeRequest(currentUrl, {
                        method: "GET",
                        headers: { Range: "bytes=0-0", ...headers },
                        maxBytes: 0,
                        timeoutMs: retryRemaining,
                        headersOnly: true
                    });
                }
            }
        } catch {
            return null;
        }
        if (!res) return null;

        if (res.status >= 300 && res.status < 400) {
            if (hop === 4 || !res.location) return null;
            try {
                currentUrl = new URL(res.location, currentUrl).toString();
            } catch {
                return null;
            }
            continue;
        }

        if (res.status >= 200 && res.status < 400) {
            return currentUrl;
        }
        return null;
    }

    return null;
}

export async function downloadUrlToBuffer(
    url: string,
    maxBytes = UPLOAD_LIMIT
): Promise<{ bytes: Buffer; filename: string; mimeType: string | null } | null> {
    const result = await fetchUrlBytesCapped(url, maxBytes, 15_000, {
        "User-Agent": SERVER_EGGS_USER_AGENT
    });
    if (!result || result.status !== 200) return null;

    let filename = path.basename(new URL(result.finalUrl).pathname);
    if (!filename || !path.extname(filename)) {
        const mimeBase = result.contentType?.split(";", 1)[0].trim().toLowerCase() ?? "";
        const ext = MIME_TO_EXT[mimeBase] ?? ".mp4";
        filename = `media${ext}`;
    }

    return { bytes: result.bytes, filename, mimeType: result.contentType };
}
