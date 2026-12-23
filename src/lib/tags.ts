export const MAX_EGG_TAGS = 3;
export const MAX_TAG_LENGTH = 24;
export const MAX_TAG_QUERY_TERMS = 12;
export const MAX_TAG_QUERY_TOKENS = 24;

const VALID_TAG_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;

export interface TagQuery {
    include: string[];
    anyOf: string[];
    exclude: string[];
    invalid: string[];
}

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

export function parseTagQuery(raw: string | readonly string[] | null | undefined): TagQuery {
    const include: string[] = [];
    const anyOf: string[] = [];
    const exclude: string[] = [];
    const invalid: string[] = [];
    const seenInclude = new Set<string>();
    const seenAnyOf = new Set<string>();
    const seenExclude = new Set<string>();
    const seenInvalid = new Set<string>();
    let validCount = 0;

    for (const token of splitRawTags(raw).slice(0, MAX_TAG_QUERY_TOKENS)) {
        let bucket: "include" | "anyOf" | "exclude" = "include";
        let body = token;
        if (token.startsWith("~")) {
            bucket = "anyOf";
            body = token.slice(1);
        } else if (token.startsWith("-")) {
            bucket = "exclude";
            body = token.slice(1);
        }

        const normalized = normalizeTag(body);
        if (!normalized) {
            if (!seenInvalid.has(token)) {
                seenInvalid.add(token);
                invalid.push(token);
            }
            continue;
        }

        if (validCount >= MAX_TAG_QUERY_TERMS) continue;

        if (bucket === "include") {
            if (seenInclude.has(normalized)) continue;
            seenInclude.add(normalized);
            include.push(normalized);
        } else if (bucket === "anyOf") {
            if (seenAnyOf.has(normalized)) continue;
            seenAnyOf.add(normalized);
            anyOf.push(normalized);
        } else {
            if (seenExclude.has(normalized)) continue;
            seenExclude.add(normalized);
            exclude.push(normalized);
        }
        validCount += 1;
    }

    return { include, anyOf, exclude, invalid };
}

export function hasTagQueryTerms(q: TagQuery): boolean {
    return q.include.length > 0 || q.anyOf.length > 0 || q.exclude.length > 0;
}

export function formatTagQuery(q: TagQuery): string {
    return [
        ...q.include,
        ...q.anyOf.map((tag) => `~${tag}`),
        ...q.exclude.map((tag) => `-${tag}`)
    ].join(" ");
}

export function matchesTagQuery(tags: readonly string[], q: TagQuery): boolean {
    if (!hasTagQueryTerms(q)) {
        return q.invalid.length === 0;
    }
    const set = new Set(tags);
    for (const req of q.include) {
        if (!set.has(req)) return false;
    }
    if (q.anyOf.length > 0 && !q.anyOf.some((alt) => set.has(alt))) {
        return false;
    }
    for (const ex of q.exclude) {
        if (set.has(ex)) return false;
    }
    return true;
}
