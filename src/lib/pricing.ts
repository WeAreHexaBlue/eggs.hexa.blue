import { getCurrency } from "locale-currency";

export const SUPPORTER_PRICE_USD = 2;

export function currencyForLocale(locale: string): string {
    try {
        const maximized = new Intl.Locale(locale).maximize();
        return getCurrency(maximized.baseName) ?? getCurrency(maximized.region ?? "") ?? "USD";
    } catch {
        return "USD";
    }
}

export function formatSupporterPrice(locale: string, amount: number, currency: string): string {
    const stripUsdDecimals = currency === "USD" && Number.isInteger(amount);
    const formatted = new Intl.NumberFormat(locale, {
        style: "currency",
        currency,
        ...(stripUsdDecimals ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {})
    }).format(amount);

    return currency === "USD" ? formatted : `~${formatted}`;
}
