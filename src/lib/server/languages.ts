import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { env } from "$env/dynamic/private";

export interface BotLanguage {
    code: string;
    name: string;
}

export interface BotLocaleData {
    language_name?: string;
    lines: Record<string, unknown>;
    [key: string]: unknown;
}

export const DISCORD_APP_ID = "886686500845138041";

export const BRAND = {
    name: "Server Eggs",
    owner: "HexaBlue",
    footer: "{name} by {owner}",
    repository: "WeAreHexaBlue/ServerEggs",
    app_id: DISCORD_APP_ID,
    icons: {
        author: "icons/seggs.png",
        footer: "icons/hexablue.png",
        icon: "icons/seggs_bg.png"
    },
    emojis: {
        header: "<:egg:1535645170400370729>",
        footer: "<:HexaBlue:1544850025375465512>"
    },
    links: {
        github: "https://github.com/WeAreHexaBlue/ServerEggs",
        kofi: "https://ko-fi.com/hexablue",
        weblate: "https://hosted.weblate.org/projects/seggs",
        support: "https://discord.gg/G9vfEZGZnT",
        dm: `https://discord.com/users/${DISCORD_APP_ID}`,
        store: `https://discord.com/discovery/applications/${DISCORD_APP_ID}/store`,
        website: "https://eggs.hexa.blue"
    }
} as const;

export function brandValues(): Record<string, string> {
    const raw: Record<string, string> = {
        name: BRAND.name,
        owner: BRAND.owner,
        footer: BRAND.footer,
        repository: BRAND.repository,
        app_id: BRAND.app_id
    };

    const resolved: Record<string, string> = {};
    for (const [key, val] of Object.entries(raw)) {
        let text = val;
        for (const [k, v] of Object.entries(raw)) {
            text = text.replaceAll(`{${k}}`, v);
        }
        resolved[key] = text;
    }

    return resolved;
}

export function iconUrl(name: keyof typeof BRAND.icons): string {
    const file = BRAND.icons[name];
    return `https://github.com/${BRAND.repository}/blob/main/${file}?raw=true`;
}

/** How long a directory scan is reused before checking the bot's lang folder again. */
const CACHE_TTL = 60_000;

let cache: { languages: BotLanguage[]; at: number } | null = null;
let pending: Promise<BotLanguage[]> | null = null;

let localeCache: { locales: Record<string, BotLocaleData>; at: number } | null = null;
let localePending: Promise<Record<string, BotLocaleData>> | null = null;

function languageDirectory(): string {
    const directory = env.BOT_LANG_DIR?.trim();

    if (!directory) {
        throw new Error(
            "BOT_LANG_DIR is not set. Point it at the bot's lang directory (for example /srv/ServerEggs/lang)."
        );
    }

    return directory;
}

async function readLanguages(): Promise<BotLanguage[]> {
    const directory = languageDirectory();
    let files: string[];

    try {
        files = (await readdir(directory)).filter((file) => file.endsWith(".json"));
    } catch (error) {
        throw new Error(`Could not read the bot language directory at ${directory}.`, {
            cause: error
        });
    }

    if (files.length === 0) {
        throw new Error(`No bot language files found in ${directory}.`);
    }

    const languages = await Promise.all(
        files.map(async (file) => {
            const code = file.slice(0, -".json".length);

            if (!code) {
                throw new Error(`Invalid bot language filename: ${file}`);
            }

            let data: unknown;

            try {
                data = JSON.parse(await readFile(path.join(directory, file), "utf8"));
            } catch (error) {
                throw new Error(`Could not read the bot language file ${file}.`, { cause: error });
            }

            const languageName =
                data && typeof data === "object"
                    ? (data as { language_name?: unknown }).language_name
                    : undefined;

            return {
                code,
                name:
                    typeof languageName === "string" && languageName.length > 0
                        ? languageName
                        : code
            };
        })
    );

    return languages.sort((a, b) => a.code.localeCompare(b.code));
}

/**
 * Languages the bot can reply in, read from its `lang` directory.
 * Cached briefly so new locale files show up without a dashboard restart.
 */
export async function getBotLanguages(): Promise<BotLanguage[]> {
    if (cache && Date.now() - cache.at < CACHE_TTL) return cache.languages;

    pending ??= readLanguages().finally(() => {
        pending = null;
    });

    const languages = await pending;

    cache = { languages, at: Date.now() };

    return languages;
}

export function langBase(code: string | null | undefined): string {
    if (!code) return "en";
    return code.split("-", 1)[0] || "en";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

const FORBIDDEN_MERGE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function deepMerge(
    base: Record<string, unknown>,
    override: Record<string, unknown>
): Record<string, unknown> {
    const merged: Record<string, unknown> = structuredClone(base);

    for (const [key, value] of Object.entries(override)) {
        if (FORBIDDEN_MERGE_KEYS.has(key) || value === "") continue;
        if (isPlainObject(merged[key]) && isPlainObject(value)) {
            merged[key] = deepMerge(merged[key], value);
        } else {
            merged[key] = structuredClone(value);
        }
    }

    return merged;
}

function mapStrings(obj: unknown, fn: (val: unknown) => unknown): unknown {
    if (Array.isArray(obj)) return obj.map((item) => mapStrings(item, fn));
    if (isPlainObject(obj)) {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(obj)) {
            out[k] = mapStrings(v, fn);
        }
        return out;
    }
    return fn(obj);
}

function resolveLangRef(value: unknown, root: Record<string, unknown>, seen: Set<string>): unknown {
    if (typeof value !== "string" || !value.startsWith("$")) return value;
    if (seen.has(value)) return value;

    const nextSeen = new Set(seen);
    nextSeen.add(value);

    let node: unknown = root;
    for (const part of value.slice(1).split(".")) {
        if (!isPlainObject(node) || !(part in node)) return value;
        node = node[part];
    }

    return resolveLangRef(node, root, nextSeen);
}

const TOKEN_RE = /\{([a-z][a-z0-9]*)_([a-z0-9][a-z0-9_-]*)\}/g;

function resolveTokens(value: unknown, localeData: Record<string, unknown>): unknown {
    const brand = brandValues();
    const links: Record<string, string> = BRAND.links;

    return mapStrings(value, (node) => {
        if (typeof node !== "string" || !node.includes("{")) return node;

        return node.replace(TOKEN_RE, (full, prefix: string, name: string) => {
            if (prefix === "brand") return brand[name] ?? full;
            if (prefix === "link") return links[name] ?? full;
            if (prefix === "command" || prefix === "param" || prefix === "choice") {
                const resolved = localeData[name];
                return typeof resolved === "string" ? resolved : full;
            }
            return full;
        });
    });
}

async function readLocales(): Promise<Record<string, BotLocaleData>> {
    const directory = env.BOT_LANG_DIR?.trim();
    if (!directory) return {};

    let files: string[];
    try {
        files = (await readdir(directory)).filter((file) => file.endsWith(".json")).sort();
    } catch {
        return {};
    }

    const rawEntries = await Promise.all(
        files.map(async (file): Promise<[string, Record<string, unknown>] | null> => {
            try {
                const parsed = JSON.parse(await readFile(path.join(directory, file), "utf8"));
                if (isPlainObject(parsed)) {
                    return [file.slice(0, -".json".length), parsed];
                }
            } catch {
                // Skip malformed file
            }
            return null;
        })
    );
    const raw: Record<string, Record<string, unknown>> = {};
    for (const entry of rawEntries) {
        if (entry) raw[entry[0]] = entry[1];
    }

    const fallback = raw.en;
    if (!fallback) return {};

    const resolved: Record<string, BotLocaleData> = {};
    for (const [code, data] of Object.entries(raw)) {
        const merged = code === "en" ? structuredClone(fallback) : deepMerge(fallback, data);
        const lines = isPlainObject(merged.lines) ? merged.lines : {};
        const refResolved = mapStrings(lines, (v) => resolveLangRef(v, lines, new Set())) as Record<
            string,
            unknown
        >;
        merged.lines = resolveTokens(refResolved, merged) as Record<string, unknown>;
        resolved[code] = merged as BotLocaleData;
    }

    return resolved;
}

const EMPTY_LOCALE_CACHE_TTL = 10_000;

export async function getAllBotLocaleData(): Promise<Record<string, BotLocaleData>> {
    if (localeCache) {
        const ttl =
            Object.keys(localeCache.locales).length > 0 ? CACHE_TTL : EMPTY_LOCALE_CACHE_TTL;
        if (Date.now() - localeCache.at < ttl) return localeCache.locales;
    }

    localePending ??= readLocales().finally(() => {
        localePending = null;
    });

    const locales = await localePending;
    localeCache = { locales, at: Date.now() };
    return locales;
}

export function pickLocale(
    locales: Record<string, BotLocaleData>,
    code?: string | null
): BotLocaleData | null {
    if (code && locales[code]) return locales[code];
    if (code && code.includes("-")) {
        const short = langBase(code);
        if (locales[short]) return locales[short];
    }
    return locales.en ?? null;
}

export function formatTemplate(template: string, vars: Record<string, string | number>): string {
    return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) =>
        key in vars ? String(vars[key]) : match
    );
}
