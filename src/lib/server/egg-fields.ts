export const EGG_TEXT_MAX_LENGTH = 4000;
export const MEDIA_CREDIT_MAX_LENGTH = 300;

export function truncateEggText(text: string | null | undefined): string | null {
    if (text === undefined || text === null) return null;
    const trimmed = text.trim();
    if (!trimmed) return null;
    return trimmed.length > EGG_TEXT_MAX_LENGTH
        ? `${trimmed.slice(0, EGG_TEXT_MAX_LENGTH)}…`
        : trimmed;
}

export function normalizeMediaCredit(credit: string | null | undefined): string | null {
    if (credit === undefined || credit === null) return null;
    const trimmed = credit.trim();
    if (!trimmed) return null;
    return trimmed.length > MEDIA_CREDIT_MAX_LENGTH
        ? `${trimmed.slice(0, MEDIA_CREDIT_MAX_LENGTH - 1)}…`
        : trimmed;
}
