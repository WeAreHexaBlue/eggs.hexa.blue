import net from "node:net";

import { db } from "$lib/server/db";
import { embedhost } from "$lib/server/db/bot-schema";
import { extractHtmlMediaAndMeta, SUPPORTED_FILETYPE_REGEX } from "$lib/server/embed-preview-parse";
import {
    DISCORDBOT_USER_AGENT,
    fetchUrlBytesCapped,
    isSafeExternalUrl,
    MAX_HTML_RESOLVE_BYTES,
    TELEGRAMBOT_USER_AGENT
} from "./media-http";

const DOMAIN_LABEL_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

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

export function isValidEmbedHostname(host: string): boolean {
    if (!host || host.length > 253) return false;
    if (net.isIP(host)) return false;
    const labels = host.split(".");
    if (labels.length < 2) return false;
    if (!labels.every((label) => DOMAIN_LABEL_RE.test(label))) return false;
    const tld = labels[labels.length - 1];
    return tld.length >= 2 && /[a-z]/.test(tld);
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
    const lowered = url.toLowerCase();
    if (!lowered.startsWith("http://") && !lowered.startsWith("https://")) {
        return null;
    }

    if (!(await isSafeExternalUrl(url))) {
        return null;
    }

    if (await isNativeEmbed(url)) {
        return url;
    }

    if (SUPPORTED_FILETYPE_REGEX.test(url)) {
        return url;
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

            const ct = res.contentType?.split(";", 1)[0].trim().toLowerCase() ?? "";
            if (ct.startsWith("image/") || ct.startsWith("video/") || ct.startsWith("audio/")) {
                return res.finalUrl;
            }
            if (ct && !ct.includes("html") && !ct.includes("xml") && !ct.includes("text/")) {
                continue;
            }

            const { candidates } = extractHtmlMediaAndMeta(
                res.bytes.toString("utf8"),
                res.finalUrl
            );
            const found =
                candidates.gif ?? candidates.video ?? candidates.audio ?? candidates.image;
            if (found && (await isSafeExternalUrl(found))) return found;
        } catch {
            // Try next fallback User-Agent
        }
    }

    return null;
}
