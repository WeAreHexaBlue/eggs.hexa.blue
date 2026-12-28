export const DISCORD_API_BASE = "https://discord.com/api/v10";
export const SUPPORTER_SET_TTL_MS = 5 * 60_000;
export const SUPPORTER_STALE_GRACE_MS = 30 * 60_000;
export const SUPPORTER_USER_TTL_MS = 60_000;
export const SUPPORTER_USER_CACHE_MAX = 5_000;
export const ENTITLEMENT_PAGE_SIZE = 100;
export const MAX_ENTITLEMENT_PAGES = 20;

export interface DiscordEntitlement {
    id: string;
    sku_id: string;
    user_id?: string | null;
    deleted?: boolean;
    starts_at?: string | null;
    ends_at?: string | null;
}

export interface SupporterConfig {
    appId: string;
    botToken: string;
    skuId: string;
}

export interface SupporterResolverOptions {
    getConfig: () => SupporterConfig | null;
    getOverrideIds?: () => ReadonlySet<string>;
    fetchImpl?: typeof fetch;
    now?: () => number;
    setTtlMs?: number;
    staleGraceMs?: number;
    userTtlMs?: number;
    maxPages?: number;
}

export interface SupporterResolver {
    isConfigured: () => boolean;
    getActiveSupporterIds: () => Promise<Set<string>>;
    isUserSupporter: (
        userId: bigint | string,
        opts?: { allowSingleFallback?: boolean }
    ) => Promise<boolean>;
    clear: () => void;
}

interface CachedSet {
    ids: Set<string>;
    fetchedAt: number;
    retryAfter?: number;
    truncated: boolean;
    stale: boolean;
    configKey: string;
}

interface CachedUser {
    active: boolean;
    fetchedAt: number;
}

const SNOWFLAKE_RE = /^\d+$/;
const POSITIVE_SNOWFLAKE_RE = /^[1-9]\d*$/;
const EMPTY_ID_SET: ReadonlySet<string> = new Set();

export function parseDevSupporterIds(raw: string | null | undefined): Set<string> {
    const ids = new Set<string>();
    if (!raw) return ids;
    for (const token of raw.split(/[\s,]+/)) {
        const trimmed = token.trim();
        if (POSITIVE_SNOWFLAKE_RE.test(trimmed)) {
            ids.add(trimmed);
        }
    }
    return ids;
}

function normalizeConfig(raw: SupporterConfig | null): SupporterConfig | null {
    if (!raw) return null;
    const appId = raw.appId.trim();
    const botToken = raw.botToken.trim();
    const skuId = raw.skuId.trim();
    if (!appId || !botToken || !skuId) return null;
    if (!SNOWFLAKE_RE.test(appId) || !SNOWFLAKE_RE.test(skuId)) return null;
    return { appId, botToken, skuId };
}

export function isEntitlementActive(
    entitlement: DiscordEntitlement,
    skuId: string,
    nowMs = Date.now()
): boolean {
    if (entitlement.sku_id !== skuId) return false;
    if (entitlement.deleted) return false;
    if (typeof entitlement.user_id !== "string" || !SNOWFLAKE_RE.test(entitlement.user_id)) {
        return false;
    }

    if (entitlement.starts_at != null) {
        const startsMs = Date.parse(entitlement.starts_at);
        if (Number.isFinite(startsMs) && startsMs > nowMs) {
            return false;
        }
    }

    if (entitlement.ends_at != null) {
        const endsMs = Date.parse(entitlement.ends_at);
        if (!Number.isFinite(endsMs) || endsMs <= nowMs) {
            return false;
        }
    }

    return true;
}

function setBoundedUserCache(
    map: Map<string, CachedUser>,
    key: string,
    value: CachedUser,
    maxEntries = SUPPORTER_USER_CACHE_MAX
): void {
    if (map.has(key)) map.delete(key);
    if (map.size >= maxEntries) {
        const oldestKey = map.keys().next().value;
        if (oldestKey !== undefined) map.delete(oldestKey);
    }
    map.set(key, value);
}

export function createSupporterResolver(opts: SupporterResolverOptions): SupporterResolver {
    const fetchImpl = opts.fetchImpl ?? fetch;
    const now = opts.now ?? Date.now;
    const setTtlMs = opts.setTtlMs ?? SUPPORTER_SET_TTL_MS;
    const staleGraceMs = opts.staleGraceMs ?? SUPPORTER_STALE_GRACE_MS;
    const userTtlMs = opts.userTtlMs ?? SUPPORTER_USER_TTL_MS;
    const maxPages = opts.maxPages ?? MAX_ENTITLEMENT_PAGES;

    let generation = 0;
    let cachedSet: CachedSet | null = null;
    let activeConfigKey: string | null = null;
    let inFlightSet: Promise<CachedSet | null> | null = null;
    const userCache = new Map<string, CachedUser>();
    const inFlightUsers = new Map<string, Promise<boolean>>();

    function clearState(): void {
        generation++;
        cachedSet = null;
        activeConfigKey = null;
        inFlightSet = null;
        userCache.clear();
        inFlightUsers.clear();
    }

    function syncConfig(cfg: SupporterConfig): string {
        const key = `${cfg.appId}:${cfg.skuId}`;
        if (activeConfigKey !== null && activeConfigKey !== key) {
            clearState();
        }
        activeConfigKey = key;
        return key;
    }

    async function refreshSet(cfg: SupporterConfig, configKey: string): Promise<CachedSet | null> {
        if (inFlightSet) return inFlightSet;

        const reqGen = generation;
        const promise = (async (): Promise<CachedSet | null> => {
            try {
                const ids = new Set<string>();
                let after: string | null = null;
                let truncated = false;

                for (let page = 1; page <= maxPages; page++) {
                    const params = new URLSearchParams({
                        sku_ids: cfg.skuId,
                        exclude_ended: "true",
                        limit: String(ENTITLEMENT_PAGE_SIZE)
                    });
                    if (after) params.set("after", after);

                    const res = await fetchImpl(
                        `${DISCORD_API_BASE}/applications/${cfg.appId}/entitlements?${params.toString()}`,
                        {
                            headers: { Authorization: `Bot ${cfg.botToken}` },
                            signal: AbortSignal.timeout(10_000)
                        }
                    );
                    if (!res.ok) {
                        throw new Error(`Discord entitlements HTTP ${res.status}`);
                    }

                    const items = (await res.json()) as unknown;
                    if (!Array.isArray(items)) {
                        throw new Error("Discord entitlements payload was not an array");
                    }

                    const currentMs = now();
                    for (const entry of items as DiscordEntitlement[]) {
                        if (isEntitlementActive(entry, cfg.skuId, currentMs) && entry.user_id) {
                            ids.add(entry.user_id);
                        }
                    }

                    if (items.length < ENTITLEMENT_PAGE_SIZE) {
                        break;
                    }

                    const lastId = (items[items.length - 1] as DiscordEntitlement | undefined)?.id;
                    if (!lastId || lastId === after) {
                        break;
                    }
                    after = lastId;

                    if (page === maxPages) {
                        truncated = true;
                    }
                }

                const nextSet: CachedSet = {
                    ids,
                    fetchedAt: now(),
                    truncated,
                    stale: false,
                    configKey
                };

                if (reqGen === generation) {
                    cachedSet = nextSet;
                }
                return nextSet;
            } catch {
                if (reqGen !== generation) return null;
                if (
                    cachedSet &&
                    cachedSet.configKey === configKey &&
                    now() - cachedSet.fetchedAt <= staleGraceMs
                ) {
                    cachedSet = { ...cachedSet, stale: true, retryAfter: now() + 30_000 };
                    return cachedSet;
                }
                cachedSet = null;
                return null;
            } finally {
                if (reqGen === generation) {
                    inFlightSet = null;
                }
            }
        })();

        inFlightSet = promise;
        return promise;
    }

    async function ensureSet(cfg: SupporterConfig, configKey: string): Promise<CachedSet | null> {
        const currentMs = now();
        if (cachedSet && cachedSet.configKey === configKey) {
            if (!cachedSet.stale && currentMs - cachedSet.fetchedAt < setTtlMs) {
                return cachedSet;
            }
            if (cachedSet.stale && cachedSet.retryAfter && currentMs < cachedSet.retryAfter) {
                return cachedSet;
            }
        }
        return refreshSet(cfg, configKey);
    }

    async function checkSingleUser(
        cfg: SupporterConfig,
        configKey: string,
        userId: string
    ): Promise<boolean> {
        const cached = userCache.get(userId);
        if (cached && now() - cached.fetchedAt < userTtlMs) {
            return cached.active;
        }

        const existing = inFlightUsers.get(userId);
        if (existing) return existing;

        const reqGen = generation;
        const promise = (async (): Promise<boolean> => {
            try {
                const params = new URLSearchParams({
                    sku_ids: cfg.skuId,
                    user_id: userId,
                    exclude_ended: "true",
                    limit: String(ENTITLEMENT_PAGE_SIZE)
                });
                const res = await fetchImpl(
                    `${DISCORD_API_BASE}/applications/${cfg.appId}/entitlements?${params.toString()}`,
                    {
                        headers: { Authorization: `Bot ${cfg.botToken}` },
                        signal: AbortSignal.timeout(10_000)
                    }
                );
                if (!res.ok) return false;

                const items = (await res.json()) as unknown;
                if (!Array.isArray(items)) return false;

                const currentMs = now();
                const active = (items as DiscordEntitlement[]).some(
                    (entry) =>
                        entry.user_id === userId && isEntitlementActive(entry, cfg.skuId, currentMs)
                );

                if (reqGen === generation) {
                    setBoundedUserCache(userCache, userId, { active, fetchedAt: currentMs });
                    if (active && cachedSet && cachedSet.configKey === configKey) {
                        cachedSet.ids.add(userId);
                    }
                }
                return active;
            } catch {
                return false;
            } finally {
                if (reqGen === generation) {
                    inFlightUsers.delete(userId);
                }
            }
        })();

        inFlightUsers.set(userId, promise);
        return promise;
    }

    function readOverrideIds(): ReadonlySet<string> {
        return opts.getOverrideIds?.() ?? EMPTY_ID_SET;
    }

    return {
        isConfigured(): boolean {
            return normalizeConfig(opts.getConfig()) !== null || readOverrideIds().size > 0;
        },

        async getActiveSupporterIds(): Promise<Set<string>> {
            const overrides = readOverrideIds();
            const cfg = normalizeConfig(opts.getConfig());
            if (!cfg) return new Set(overrides);
            const configKey = syncConfig(cfg);
            const set = await ensureSet(cfg, configKey);
            const ids = set ? new Set(set.ids) : new Set<string>();
            for (const id of overrides) {
                ids.add(id);
            }
            return ids;
        },

        async isUserSupporter(
            userId: bigint | string,
            options?: { allowSingleFallback?: boolean }
        ): Promise<boolean> {
            const id = userId.toString().trim();
            if (!SNOWFLAKE_RE.test(id)) return false;
            if (readOverrideIds().has(id)) return true;

            const cfg = normalizeConfig(opts.getConfig());
            if (!cfg) return false;

            const configKey = syncConfig(cfg);
            const fullSet = await ensureSet(cfg, configKey);
            if (fullSet && fullSet.ids.has(id)) {
                return true;
            }
            if (fullSet && !fullSet.truncated && !fullSet.stale && !options?.allowSingleFallback) {
                return false;
            }
            return checkSingleUser(cfg, configKey, id);
        },

        clear(): void {
            clearState();
        }
    };
}
