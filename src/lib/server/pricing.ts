import { building } from "$app/environment";
import { Convert } from "easy-currencies";
import { currencyForLocale, formatSupporterPrice, SUPPORTER_PRICE_USD } from "$lib/pricing";

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const FAILURE_BACKOFF_MS = 15 * 60 * 1000;

let cachedRates: Record<string, number> | null = null;
let cacheExpiresAt = 0;
let inflight: Promise<Record<string, number> | null> | null = null;

function shouldSkipNetworkFetch(): boolean {
    return building || process.env.NODE_ENV === "test" || Boolean(process.env.BUN_TEST);
}

async function getUsdRates(): Promise<Record<string, number> | null> {
    if (shouldSkipNetworkFetch()) {
        return null;
    }

    const now = Date.now();
    if (now < cacheExpiresAt) {
        return cachedRates;
    }

    if (inflight) {
        return inflight;
    }

    inflight = (async () => {
        try {
            const converted = await Convert().from("USD").fetch();
            cachedRates = converted.rates ?? null;
            cacheExpiresAt = Date.now() + (cachedRates ? CACHE_TTL_MS : FAILURE_BACKOFF_MS);
            return cachedRates;
        } catch {
            cacheExpiresAt = Date.now() + FAILURE_BACKOFF_MS;
            return cachedRates;
        } finally {
            inflight = null;
        }
    })();

    return inflight;
}

export async function getSupporterPrice(
    locale: string,
    amountUsd = SUPPORTER_PRICE_USD
): Promise<string> {
    const currency = currencyForLocale(locale);
    if (currency === "USD") {
        return formatSupporterPrice(locale, amountUsd, "USD");
    }

    const rates = await getUsdRates();
    const rate = rates?.[currency];
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) {
        return formatSupporterPrice(locale, amountUsd, "USD");
    }

    return formatSupporterPrice(locale, amountUsd * rate, currency);
}
