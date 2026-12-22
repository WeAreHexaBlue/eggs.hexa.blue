import { env } from "$env/dynamic/private";
import {
    createSupporterResolver,
    parseDevSupporterIds,
    type SupporterConfig
} from "./supporter-cache";

function readSupporterConfig(): SupporterConfig | null {
    const appId = env.DISCORD_CLIENT_ID ?? "";
    const botToken = env.DISCORD_TOKEN ?? "";
    const skuId = env.USER_SUPPORTER_SKU_ID ?? "";
    if (!appId.trim() || !botToken.trim() || !skuId.trim()) {
        return null;
    }
    return { appId, botToken, skuId };
}

const resolver = createSupporterResolver({
    getConfig: readSupporterConfig,
    getOverrideIds: () => parseDevSupporterIds(env.DEV_SUPPORTER_IDS)
});

export function isSupporterConfigured(): boolean {
    return resolver.isConfigured();
}

export async function getActiveSupporterIds(): Promise<Set<string>> {
    return resolver.getActiveSupporterIds();
}

export async function isUserSupporter(
    userId: bigint | string,
    opts?: { allowSingleFallback?: boolean }
): Promise<boolean> {
    return resolver.isUserSupporter(userId, opts);
}
