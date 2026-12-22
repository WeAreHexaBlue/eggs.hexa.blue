export const MAX_EGG_TAGS = 3;
export const MAX_TAG_LENGTH = 24;

const VALID_TAG_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;

export function normalizeTag(raw: string | null | undefined): string | null {
    if (!raw) return null;
    const cleaned = raw
        .trim()
        .replace(/^#+/, "")
        .toLowerCase()
        .replace(/[\s_]+/g, "-")
        .replace(/[^a-z0-9-]/g, "")
        .replace(/-+/g, "-")
        .replace(/^-+|-+$/g, "");

    if (!cleaned || cleaned.length > MAX_TAG_LENGTH) return null;
    return VALID_TAG_RE.test(cleaned) ? cleaned : null;
}

export function splitRawTags(raw: string | readonly string[] | null | undefined): string[] {
    if (!raw) return [];
    if (Array.isArray(raw)) {
        return raw.map((item) => String(item ?? "").trim()).filter(Boolean);
    }
    return String(raw)
        .split(/[\s,]+/)
        .map((token) => token.trim())
        .filter(Boolean);
}

export function parseTagInput(raw: string | readonly string[] | null | undefined): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const token of splitRawTags(raw)) {
        const normalized = normalizeTag(token);
        if (!normalized || seen.has(normalized)) continue;
        seen.add(normalized);
        out.push(normalized);
        if (out.length >= MAX_EGG_TAGS) break;
    }
    return out;
}

export function validateTagsStrict(
    raw: string | readonly string[] | null | undefined
): { ok: true; tags: string[] } | { ok: false; error: string } {
    const tokens = splitRawTags(raw);
    const out: string[] = [];
    const seen = new Set<string>();
    for (const token of tokens) {
        const normalized = normalizeTag(token);
        if (!normalized) {
            return {
                ok: false,
                error: `Invalid tag "${token}". Use lowercase letters, numbers, and hyphens (max ${MAX_TAG_LENGTH} chars).`
            };
        }
        if (seen.has(normalized)) continue;
        seen.add(normalized);
        out.push(normalized);
    }
    if (out.length > MAX_EGG_TAGS) {
        return {
            ok: false,
            error: `An Egg can have at most ${MAX_EGG_TAGS} tags.`
        };
    }
    return { ok: true, tags: out };
}
