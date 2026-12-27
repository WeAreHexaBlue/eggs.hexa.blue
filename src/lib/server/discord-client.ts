import { env } from "$env/dynamic/private";
import { escapeDiscordMarkdown } from "$lib/discord-markdown";

export const DISCORD_API = "https://discord.com/api/v10";
const ADMINISTRATOR = 1n << 3n;
const MANAGE_GUILD = 1n << 5n;
const CACHE_TTL = 60_000;
const GUILD_CACHE_TTL = 900_000; // 15 minutes
const MAX_CACHE_ENTRIES = 5_000;
const DISCORD_ID_RE = /^\d{1,20}$/;
const MAX_429_RETRIES = 2;
const MAX_RETRY_AFTER_MS = 5_000;

export function assertDiscordId(value: bigint | string): string {
    const id = value.toString().trim();
    if (!DISCORD_ID_RE.test(id)) {
        throw new Error(`Invalid Discord snowflake: ${id}`);
    }
    return id;
}

export function isValidDiscordId(value: bigint | string): boolean {
    return DISCORD_ID_RE.test(value.toString().trim());
}

function cacheSet<T>(map: Map<string, { value: T; at: number }>, key: string, value: T): void {
    if (map.has(key)) map.delete(key);
    if (map.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = map.keys().next().value;
        if (oldestKey !== undefined) map.delete(oldestKey);
    }
    map.set(key, { value, at: Date.now() });
}

export interface DiscordUserInfo {
    id: string;
    username: string;
    global_name?: string | null;
    avatar?: string | null;
}

export interface DiscordGuildInfo {
    id: string;
    name: string;
    owner_id?: string;
    icon?: string | null;
}

export interface DiscordRoleInfo {
    id: string;
    permissions: string;
}

const userCache = new Map<string, { value: DiscordUserInfo | null; at: number }>();
const guildCache = new Map<string, { value: DiscordGuildInfo | null; at: number }>();
const guildRolesCache = new Map<string, { value: DiscordRoleInfo[] | null; at: number }>();
const memberRolesCache = new Map<string, { value: string[] | null; at: number }>();

const userInFlight = new Map<string, Promise<DiscordUserInfo | null>>();
const guildInFlight = new Map<string, Promise<DiscordGuildInfo | null>>();

export function botHeaders(extra: Record<string, string> = {}): Record<string, string> {
    const token = env.DISCORD_TOKEN?.trim();
    if (!token) {
        throw new Error("DISCORD_TOKEN is not configured.");
    }
    return { Authorization: `Bot ${token}`, ...extra };
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function discordFetch(url: string, init: RequestInit = {}): Promise<Response> {
    let attempt = 0;
    while (true) {
        const res = await fetch(url, {
            ...init,
            signal: init.signal ?? AbortSignal.timeout(10_000)
        });
        if (res.status !== 429 || attempt >= MAX_429_RETRIES || init.signal?.aborted) {
            return res;
        }
        const retryHeader = res.headers.get("retry-after");
        let waitMs = 1000;
        if (retryHeader) {
            const parsed = Number(retryHeader);
            if (Number.isFinite(parsed) && parsed > 0) {
                waitMs = Math.min(Math.ceil(parsed * 1000), MAX_RETRY_AFTER_MS);
            }
        }
        attempt += 1;
        await sleep(waitMs);
    }
}

export function formatUserDisplay(
    user: DiscordUserInfo | null,
    opts: {
        includeUsername?: boolean;
        includeId?: boolean;
        fallbackId?: string;
        isSupporter?: boolean;
    }
): string {
    if (!user) {
        if (!opts.includeUsername && !opts.includeId) {
            return "Private User";
        }
        return `Unknown User ${opts.fallbackId ?? ""}`.trim();
    }

    const display =
        opts.includeUsername || opts.includeId
            ? user.global_name || user.username
            : user.global_name || "Private User";
    const base = `**${escapeDiscordMarkdown(display)}**`;
    const parts: string[] = [];

    if (opts.includeUsername && user.username) {
        parts.push(escapeDiscordMarkdown(user.username));
    }
    if (opts.includeId) {
        parts.push(user.id);
    }

    const formatted = parts.length > 0 ? `${base} (${parts.join(", ")})` : base;
    return opts.isSupporter ? `${formatted} 💎` : formatted;
}

export async function fetchDiscordUser(userId: bigint | string): Promise<DiscordUserInfo | null> {
    if (!env.DISCORD_TOKEN) return null;
    if (!isValidDiscordId(userId)) return null;

    const id = assertDiscordId(userId);
    const cached = userCache.get(id);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;

    const existing = userInFlight.get(id);
    if (existing) return existing;

    const task = (async (): Promise<DiscordUserInfo | null> => {
        try {
            const res = await discordFetch(`${DISCORD_API}/users/${id}`, { headers: botHeaders() });
            if (res.status === 404) {
                cacheSet(userCache, id, null);
                return null;
            }
            if (!res.ok) {
                console.warn(`[discord] GET /users/${id} returned ${res.status}`);
                return null;
            }
            const value = (await res.json()) as DiscordUserInfo;
            cacheSet(userCache, id, value);
            return value;
        } catch (err) {
            console.warn(`[discord] GET /users/${id} failed:`, err);
            return null;
        } finally {
            userInFlight.delete(id);
        }
    })();

    userInFlight.set(id, task);
    return task;
}

export async function fetchDiscordGuild(
    guildId: bigint | string
): Promise<DiscordGuildInfo | null> {
    if (!env.DISCORD_TOKEN) return null;
    if (!isValidDiscordId(guildId)) return null;

    const id = assertDiscordId(guildId);
    const cached = guildCache.get(id);
    if (cached && Date.now() - cached.at < GUILD_CACHE_TTL) return cached.value;

    const existing = guildInFlight.get(id);
    if (existing) return existing;

    const task = (async (): Promise<DiscordGuildInfo | null> => {
        try {
            const res = await discordFetch(`${DISCORD_API}/guilds/${id}`, {
                headers: botHeaders()
            });
            if (res.status === 404 || res.status === 403) {
                cacheSet(guildCache, id, null);
                return null;
            }
            if (!res.ok) {
                console.warn(`[discord] GET /guilds/${id} returned ${res.status}`);
                return null;
            }
            const value = (await res.json()) as DiscordGuildInfo;
            cacheSet(guildCache, id, value);
            return value;
        } catch (err) {
            console.warn(`[discord] GET /guilds/${id} failed:`, err);
            return null;
        } finally {
            guildInFlight.delete(id);
        }
    })();

    guildInFlight.set(id, task);
    return task;
}

export async function fetchGuildMemberRoles(
    guildId: bigint | string,
    userId: bigint | string
): Promise<string[] | null> {
    if (!env.DISCORD_TOKEN) return null;
    if (!isValidDiscordId(guildId) || !isValidDiscordId(userId)) return null;

    const gid = assertDiscordId(guildId);
    const uid = assertDiscordId(userId);
    const key = `${gid}:${uid}`;
    const cached = memberRolesCache.get(key);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;

    try {
        const res = await discordFetch(`${DISCORD_API}/guilds/${gid}/members/${uid}`, {
            headers: botHeaders()
        });
        if (res.status === 404) {
            cacheSet(memberRolesCache, key, null);
            return null;
        }
        if (!res.ok) {
            console.warn(`[discord] GET /guilds/${gid}/members/${uid} returned ${res.status}`);
            return null;
        }
        const member = (await res.json()) as { roles?: string[] };
        const value = Array.isArray(member.roles) ? member.roles : [];
        cacheSet(memberRolesCache, key, value);
        return value;
    } catch (err) {
        console.warn(`[discord] GET /guilds/${gid}/members/${uid} failed:`, err);
        return null;
    }
}

export async function isGlobalMod(discordUserId: bigint | string): Promise<boolean> {
    const devGuildId = env.DEVELOPER_GUILD_ID?.trim();
    const modRoleId = env.MOD_ROLE_ID?.trim();
    if (!devGuildId || !modRoleId || !env.DISCORD_TOKEN) return false;

    const roles = await fetchGuildMemberRoles(devGuildId, discordUserId);
    return roles ? roles.includes(modRoleId) : false;
}

export async function hasGuildManagePermission(
    discordUserId: bigint | string,
    guildId: bigint | string
): Promise<boolean> {
    if (!env.DISCORD_TOKEN) return false;
    if (!isValidDiscordId(discordUserId) || !isValidDiscordId(guildId)) return false;

    const uid = assertDiscordId(discordUserId);
    const gid = assertDiscordId(guildId);

    const [guildInfo, memberRoles] = await Promise.all([
        fetchDiscordGuild(gid),
        fetchGuildMemberRoles(gid, uid)
    ]);

    if (!guildInfo || !memberRoles) return false;
    if (guildInfo.owner_id === uid) return true;

    try {
        let roles: DiscordRoleInfo[] | null = null;
        const cachedRoles = guildRolesCache.get(gid);
        if (cachedRoles && Date.now() - cachedRoles.at < CACHE_TTL) {
            roles = cachedRoles.value;
        } else {
            const res = await discordFetch(`${DISCORD_API}/guilds/${gid}/roles`, {
                headers: botHeaders()
            });
            if (!res.ok) return false;

            const parsed = (await res.json()) as unknown;
            if (!Array.isArray(parsed)) return false;
            roles = parsed as DiscordRoleInfo[];
            cacheSet(guildRolesCache, gid, roles);
        }
        if (!roles) return false;

        const roleSet = new Set(memberRoles);
        roleSet.add(gid); // @everyone role has ID == guild ID

        for (const role of roles) {
            if (!roleSet.has(role.id)) continue;
            const perms = BigInt(role.permissions ?? "0");
            if (
                (perms & ADMINISTRATOR) === ADMINISTRATOR ||
                (perms & MANAGE_GUILD) === MANAGE_GUILD
            ) {
                return true;
            }
        }
    } catch {
        return false;
    }

    return false;
}

export async function logDevError(message: string): Promise<void> {
    console.warn(`[seggs] ${message}`);

    const channelId = env.DEVELOPER_LOG_CHANNEL?.trim();
    if (!channelId || !isValidDiscordId(channelId) || !env.DISCORD_TOKEN) return;

    const content = `⚠️ ${message}`.slice(0, 1950);

    try {
        await discordFetch(`${DISCORD_API}/channels/${channelId}/messages`, {
            method: "POST",
            headers: botHeaders({ "content-type": "application/json" }),
            body: JSON.stringify({ content, allowed_mentions: { parse: [] } })
        });
    } catch {
        // Best-effort logging
    }
}

export async function sendUserDm(
    userId: bigint | string,
    payload: string | Record<string, unknown>
): Promise<boolean> {
    if (!env.DISCORD_TOKEN || !isValidDiscordId(userId)) return false;

    try {
        const dmRes = await discordFetch(`${DISCORD_API}/users/@me/channels`, {
            method: "POST",
            headers: botHeaders({ "content-type": "application/json" }),
            body: JSON.stringify({ recipient_id: assertDiscordId(userId) })
        });
        if (!dmRes.ok) return false;

        const dm = (await dmRes.json()) as { id?: string };
        if (!dm.id || !isValidDiscordId(dm.id)) return false;

        const body = typeof payload === "string" ? { content: payload } : payload;
        const msgRes = await discordFetch(`${DISCORD_API}/channels/${dm.id}/messages`, {
            method: "POST",
            headers: botHeaders({ "content-type": "application/json" }),
            body: JSON.stringify(body)
        });
        return msgRes.ok;
    } catch {
        return false;
    }
}

export async function editChannelMessage(
    channelId: bigint | string,
    messageId: bigint | string,
    payload: Record<string, unknown>
): Promise<boolean> {
    if (!env.DISCORD_TOKEN || !isValidDiscordId(channelId) || !isValidDiscordId(messageId)) {
        return false;
    }

    const cid = assertDiscordId(channelId);
    const mid = assertDiscordId(messageId);
    try {
        const res = await discordFetch(`${DISCORD_API}/channels/${cid}/messages/${mid}`, {
            method: "PATCH",
            headers: botHeaders({ "content-type": "application/json" }),
            body: JSON.stringify(payload)
        });
        if (!res.ok) {
            console.warn(
                `[discord] PATCH /channels/${cid}/messages/${mid} failed (${res.status}): ${await res.text().catch(() => "")}`
            );
            return false;
        }
        return true;
    } catch {
        return false;
    }
}
