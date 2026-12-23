const CUSTOM_EMOJI_RE = /<a?:(\w+):\d+>/g;
const LINK_RE = /\[([^\]]*)\]\(([^)]*)\)/g;
const AUTOLINK_RE = /<(\w+:\/\/[^>]+)>/g;

export const FUZZY_MIN_WORD = 4;
export const FUZZY_CUTOFF = 0.7;
export const FUZZY_LIMIT = 50;
export const FUZZY_THRESHOLD = 0.2;

export const MAX_SEARCH_QUERY_LEN = 150;
const MAX_FUZZY_QUERY_WORDS = 12;
const MAX_FUZZY_TEXT_WORDS = 120;

export function escapeLikePattern(text: string): string {
    return text.replace(/[\\%_]/g, "\\$&");
}

function foldAccents(text: string): string {
    return text.normalize("NFD").replace(/\p{Mn}/gu, "");
}

export function normalizeSearchText(text: string): string {
    const cleaned = text
        .replace(CUSTOM_EMOJI_RE, "$1")
        .replace(LINK_RE, "$1 $2")
        .replace(AUTOLINK_RE, "$1");

    return foldAccents(cleaned).toLowerCase();
}

export function expandSearchTerms(text: string): Set<string> {
    const terms = new Set<string>([text]);

    for (const match of text.matchAll(CUSTOM_EMOJI_RE)) {
        if (match[1]) terms.add(match[1]);
    }

    return terms;
}

const ACCENT_RANGES: Array<[number, number]> = [
    [0x00c0, 0x024f],
    [0x1e00, 0x1eff]
];

const ACCENT_VARIANTS = new Map<string, Set<string>>();
for (const [start, end] of ACCENT_RANGES) {
    for (let code = start; code <= end; code++) {
        const ch = String.fromCharCode(code);
        const decomposed = ch.normalize("NFD");
        if (decomposed.length > 1) {
            const base = decomposed[0];
            let set = ACCENT_VARIANTS.get(base);
            if (!set) {
                set = new Set();
                ACCENT_VARIANTS.set(base, set);
            }
            set.add(ch);
        }
    }
}

const ACCENT_BASE = new Map<string, string>();
for (const [base, variants] of ACCENT_VARIANTS.entries()) {
    for (const variant of variants) {
        ACCENT_BASE.set(variant, base);
    }
}

function escapePosixRegexChar(ch: string): string {
    return ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function accentRegexPattern(text: string): string {
    let out = "";
    for (const ch of text.normalize("NFC")) {
        const base = ACCENT_BASE.get(ch) ?? ch;
        const variants = ACCENT_VARIANTS.get(base);
        if (variants) {
            const chars = Array.from(new Set([...variants, base]))
                .sort()
                .join("");
            out += `[${chars}]`;
        } else {
            out += escapePosixRegexChar(ch);
        }
    }
    return out;
}

/**
 * Computes Gestalt pattern matching similarity (`difflib.SequenceMatcher.ratio` equivalent).
 */
function sequenceSimilarity(a: string, b: string): number {
    if (a.length === 0 && b.length === 0) return 1;
    if (a.length === 0 || b.length === 0) return 0;

    function longestMatch(
        aStart: number,
        aEnd: number,
        bStart: number,
        bEnd: number
    ): [number, number, number] {
        let bestI = aStart;
        let bestJ = bStart;
        let bestSize = 0;

        let j2len = new Map<number, number>();
        for (let i = aStart; i < aEnd; i++) {
            const newJ2len = new Map<number, number>();
            for (let j = bStart; j < bEnd; j++) {
                if (a[i] === b[j]) {
                    const k = (j2len.get(j - 1) ?? 0) + 1;
                    newJ2len.set(j, k);
                    if (k > bestSize) {
                        bestI = i - k + 1;
                        bestJ = j - k + 1;
                        bestSize = k;
                    }
                }
            }
            j2len = newJ2len;
        }

        return [bestI, bestJ, bestSize];
    }

    function matchingChars(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
        const [i, j, size] = longestMatch(aStart, aEnd, bStart, bEnd);
        if (size === 0) return 0;
        let total = size;
        if (aStart < i && bStart < j) {
            total += matchingChars(aStart, i, bStart, j);
        }
        if (i + size < aEnd && j + size < bEnd) {
            total += matchingChars(i + size, aEnd, j + size, bEnd);
        }
        return total;
    }

    return (2 * matchingChars(0, a.length, 0, b.length)) / (a.length + b.length);
}

export function fuzzyWordScore(query: string, text: string): number {
    const qwords = (
        foldAccents(query)
            .toLowerCase()
            .match(/[a-z0-9']+/g) ?? []
    )
        .filter((w) => w.length >= FUZZY_MIN_WORD)
        .slice(0, MAX_FUZZY_QUERY_WORDS)
        .map((w) => w.slice(0, 64));
    if (qwords.length === 0) return 0;

    const twords = (text.toLowerCase().match(/[a-z0-9']+/g) ?? [])
        .slice(0, MAX_FUZZY_TEXT_WORDS)
        .map((w) => w.slice(0, 64));
    if (twords.length === 0) return 0;

    let best = 0;
    for (const q of qwords) {
        for (const t of twords) {
            const ratio = sequenceSimilarity(q, t);
            if (ratio > best) best = ratio;
        }
    }
    return best;
}
