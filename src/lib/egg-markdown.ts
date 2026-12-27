export type EggMarkdownInline =
    | { type: "text"; value: string }
    | { type: "bold"; children: EggMarkdownInline[] }
    | { type: "italic"; children: EggMarkdownInline[] }
    | { type: "underline"; children: EggMarkdownInline[] }
    | { type: "strike"; children: EggMarkdownInline[] }
    | { type: "spoiler"; id: number; children: EggMarkdownInline[] }
    | { type: "code"; value: string }
    | { type: "link"; url: string; children: EggMarkdownInline[] }
    | { type: "emoji"; name: string; id: string; animated: boolean }
    | { type: "timestamp"; unix: number; style: string }
    | { type: "break" };

export type EggMarkdownBlock =
    | { type: "paragraph"; children: EggMarkdownInline[] }
    | { type: "heading"; level: 1 | 2 | 3; children: EggMarkdownInline[] }
    | { type: "subtext"; children: EggMarkdownInline[] }
    | { type: "blockquote"; children: EggMarkdownBlock[] }
    | { type: "list"; ordered: boolean; items: EggMarkdownInline[][] }
    | { type: "codeblock"; lang: string | null; code: string };

interface ParseState {
    nextSpoilerId: number;
}

const MAX_INLINE_DEPTH = 6;
const MAX_BLOCK_DEPTH = 4;
const ESCAPABLE_CHARS = new Set([
    "\\",
    "*",
    "_",
    "~",
    "`",
    "|",
    "[",
    "]",
    "(",
    ")",
    "<",
    ">",
    "#",
    "-"
]);
const WORD_CHAR_RE = /[A-Za-z0-9_]/;
const EMOJI_RE = /^<(a)?:([A-Za-z0-9_]{1,32}):(\d{15,22})>/;
const TIMESTAMP_RE = /^<t:(-?\d{1,13})(?::([tTdDfFR]))?>/;

export function normalizeSafeHttpUrl(raw: string): string | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            return null;
        }
        return parsed.href;
    } catch {
        return null;
    }
}

export function formatUtcDiscordTimestamp(unix: number, style = "f"): string {
    const date = new Date(unix * 1000);
    if (!Number.isFinite(date.getTime())) {
        return `<t:${unix}>`;
    }
    const iso = date.toISOString();
    if (style === "d" || style === "D") {
        return iso.slice(0, 10);
    }
    return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

export function formatDiscordTimestamp(unix: number, style = "f"): string {
    const date = new Date(unix * 1000);
    if (!Number.isFinite(date.getTime())) {
        return `<t:${unix}>`;
    }

    switch (style) {
        case "t":
            return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        case "T":
            return date.toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit"
            });
        case "d":
            return date.toLocaleDateString();
        case "D":
            return date.toLocaleDateString([], { year: "numeric", month: "long", day: "numeric" });
        case "F":
            return date.toLocaleString([], { dateStyle: "full", timeStyle: "short" });
        case "R": {
            const diffSec = Math.round((date.getTime() - Date.now()) / 1000);
            const absSec = Math.abs(diffSec);
            const units: Array<[Intl.RelativeTimeFormatUnit, number]> = [
                ["year", 31_536_000],
                ["month", 2_592_000],
                ["day", 86_400],
                ["hour", 3600],
                ["minute", 60],
                ["second", 1]
            ];
            for (const [unit, size] of units) {
                if (absSec >= size || unit === "second") {
                    const value = Math.round(diffSec / size);
                    return new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(
                        value,
                        unit
                    );
                }
            }
            return date.toLocaleString();
        }
        case "f":
        default:
            return date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
    }
}

function pushText(nodes: EggMarkdownInline[], value: string) {
    if (!value) return;
    const prev = nodes[nodes.length - 1];
    if (prev && prev.type === "text") {
        prev.value += value;
    } else {
        nodes.push({ type: "text", value });
    }
}

function findBacktickClose(src: string, from: number, tickLen: number): number {
    let i = from;
    while (i < src.length) {
        if (src[i] === "`") {
            let run = 0;
            while (i + run < src.length && src[i + run] === "`") {
                run++;
            }
            if (run === tickLen) {
                return i;
            }
            i += run;
        } else {
            i++;
        }
    }
    return -1;
}

function parseMaskedLink(
    src: string,
    openBracketIdx: number
): { label: string; url: string; endIdx: number } | null {
    let i = openBracketIdx + 1;
    let bracketDepth = 1;

    while (i < src.length && bracketDepth > 0) {
        const ch = src[i];
        if (ch === "\\") {
            i += 2;
            continue;
        }
        if (ch === "`") {
            let run = 0;
            while (i + run < src.length && src[i + run] === "`") run++;
            const closeCode = findBacktickClose(src, i + run, run);
            i = closeCode >= 0 ? closeCode + run : i + run;
            continue;
        }
        if (ch === "[") bracketDepth++;
        else if (ch === "]") bracketDepth--;
        if (bracketDepth === 0) break;
        i++;
    }

    if (bracketDepth !== 0 || src[i] !== "]" || src[i + 1] !== "(") {
        return null;
    }

    const label = src.slice(openBracketIdx + 1, i);
    const destStart = i + 2;

    if (src[destStart] === "<") {
        const closeAngle = src.indexOf(">", destStart + 1);
        if (closeAngle < 0) return null;
        let closeParen = closeAngle + 1;
        while (closeParen < src.length && src[closeParen] === " ") closeParen++;
        if (src[closeParen] !== ")") return null;
        const rawUrl = src.slice(destStart + 1, closeAngle).trim();
        const safeUrl = normalizeSafeHttpUrl(rawUrl);
        if (!safeUrl) return null;
        return { label, url: safeUrl, endIdx: closeParen + 1 };
    }

    let j = destStart;
    let parenDepth = 1;
    while (j < src.length && parenDepth > 0) {
        const ch = src[j];
        if (ch === "\\") {
            j += 2;
            continue;
        }
        if (ch === "\n") return null;
        if (ch === "(") parenDepth++;
        else if (ch === ")") parenDepth--;
        if (parenDepth === 0) break;
        j++;
    }

    if (parenDepth !== 0 || src[j] !== ")") {
        return null;
    }

    const rawDest = src.slice(destStart, j).trim();
    const titleMatch = /^(.*?)\s+(?:"[^"]*"|'[^']*')$/.exec(rawDest);
    const rawUrl = titleMatch ? titleMatch[1] : rawDest;
    const safeUrl = normalizeSafeHttpUrl(rawUrl);
    if (!safeUrl) return null;

    return { label, url: safeUrl, endIdx: j + 1 };
}

function findMultiClosingDelimiter(src: string, from: number, delim: string): number {
    let i = from;
    while (i <= src.length - delim.length) {
        const ch = src[i];
        if (ch === "\\") {
            i += 2;
            continue;
        }
        if (ch === "`") {
            let run = 0;
            while (i + run < src.length && src[i + run] === "`") run++;
            const closeCode = findBacktickClose(src, i + run, run);
            i = closeCode >= 0 ? closeCode + run : i + run;
            continue;
        }
        if (src.startsWith(delim, i)) {
            if (delim === "***" || i > from) {
                return i;
            }
        }
        i++;
    }
    return -1;
}

function findSingleClosingDelimiter(
    src: string,
    from: number,
    char: "*" | "_",
    requireWordBoundary: boolean
): number {
    if (from >= src.length || /\s/.test(src[from])) return -1;

    let i = from;
    while (i < src.length) {
        const ch = src[i];
        if (ch === "\\") {
            i += 2;
            continue;
        }
        if (ch === "`") {
            let run = 0;
            while (i + run < src.length && src[i + run] === "`") run++;
            const closeCode = findBacktickClose(src, i + run, run);
            i = closeCode >= 0 ? closeCode + run : i + run;
            continue;
        }
        if (ch === char) {
            // Skip doubled delimiters (`**` / `__`) when scanning for a single delimiter
            if (src[i + 1] === char) {
                i += 2;
                continue;
            }
            if (i > from && !/\s/.test(src[i - 1])) {
                if (requireWordBoundary) {
                    const nextCh = src[i + 1] ?? "";
                    if (WORD_CHAR_RE.test(nextCh)) {
                        i++;
                        continue;
                    }
                }
                return i;
            }
        }
        i++;
    }
    return -1;
}

function trimBareUrl(raw: string): string {
    let url = raw;
    while (url.length > 0) {
        const last = url[url.length - 1];
        if (
            last === "." ||
            last === "," ||
            last === "!" ||
            last === "?" ||
            last === ":" ||
            last === ";" ||
            last === "'" ||
            last === '"'
        ) {
            url = url.slice(0, -1);
            continue;
        }
        if (last === ")") {
            const opens = (url.match(/\(/g) ?? []).length;
            const closes = (url.match(/\)/g) ?? []).length;
            if (closes > opens) {
                url = url.slice(0, -1);
                continue;
            }
        }
        break;
    }
    return url;
}

function parseInlineSegment(
    src: string,
    depth: number,
    state: ParseState,
    inLink = false
): EggMarkdownInline[] {
    if (!src) return [];
    if (depth >= MAX_INLINE_DEPTH) {
        return [{ type: "text", value: src }];
    }

    const out: EggMarkdownInline[] = [];
    let i = 0;

    while (i < src.length) {
        const ch = src[i];

        if (ch === "\n") {
            out.push({ type: "break" });
            i++;
            continue;
        }

        if (ch === "\\" && i + 1 < src.length && ESCAPABLE_CHARS.has(src[i + 1])) {
            pushText(out, src[i + 1]);
            i += 2;
            continue;
        }

        if (ch === "`") {
            let run = 0;
            while (i + run < src.length && src[i + run] === "`") run++;
            const closeIdx = findBacktickClose(src, i + run, run);
            if (closeIdx >= 0) {
                let code = src.slice(i + run, closeIdx);
                if (
                    code.length >= 2 &&
                    code.startsWith(" ") &&
                    code.endsWith(" ") &&
                    /\S/.test(code)
                ) {
                    code = code.slice(1, -1);
                }
                out.push({ type: "code", value: code });
                i = closeIdx + run;
                continue;
            }
            pushText(out, src.slice(i, i + run));
            i += run;
            continue;
        }

        if (ch === "[" && !inLink) {
            const link = parseMaskedLink(src, i);
            if (link) {
                out.push({
                    type: "link",
                    url: link.url,
                    children: parseInlineSegment(link.label, depth + 1, state, true)
                });
                i = link.endIdx;
                continue;
            }
            pushText(out, "[");
            i++;
            continue;
        }

        if (ch === "<") {
            const slice = src.slice(i);
            const emojiMatch = EMOJI_RE.exec(slice);
            if (emojiMatch) {
                out.push({
                    type: "emoji",
                    animated: emojiMatch[1] === "a",
                    name: emojiMatch[2],
                    id: emojiMatch[3]
                });
                i += emojiMatch[0].length;
                continue;
            }

            const tsMatch = TIMESTAMP_RE.exec(slice);
            if (tsMatch) {
                out.push({
                    type: "timestamp",
                    unix: Number(tsMatch[1]),
                    style: tsMatch[2] ?? "f"
                });
                i += tsMatch[0].length;
                continue;
            }

            if (!inLink) {
                const angleUrlMatch = /^<(https?:\/\/[^\s<>]+)>/i.exec(slice);
                if (angleUrlMatch) {
                    const safeUrl = normalizeSafeHttpUrl(angleUrlMatch[1]);
                    if (safeUrl) {
                        out.push({
                            type: "link",
                            url: safeUrl,
                            children: [{ type: "text", value: safeUrl }]
                        });
                        i += angleUrlMatch[0].length;
                        continue;
                    }
                }
            }
        }

        if (
            !inLink &&
            (ch === "h" || ch === "H") &&
            (i === 0 || /[\s([{"']/.test(src[i - 1])) &&
            /^https?:\/\//i.test(src.slice(i, i + 8))
        ) {
            const match = /^https?:\/\/[^\s<>\n]+/i.exec(src.slice(i));
            if (match) {
                const candidate = trimBareUrl(match[0]);
                const safeUrl = normalizeSafeHttpUrl(candidate);
                if (safeUrl) {
                    out.push({
                        type: "link",
                        url: safeUrl,
                        children: [{ type: "text", value: candidate }]
                    });
                    i += candidate.length;
                    continue;
                }
            }
        }

        if (src.startsWith("***", i)) {
            const closeIdx = findMultiClosingDelimiter(src, i + 3, "***");
            if (closeIdx > i + 3) {
                out.push({
                    type: "bold",
                    children: [
                        {
                            type: "italic",
                            children: parseInlineSegment(
                                src.slice(i + 3, closeIdx),
                                depth + 1,
                                state,
                                inLink
                            )
                        }
                    ]
                });
                i = closeIdx + 3;
                continue;
            }
        }

        if (src.startsWith("**", i)) {
            const closeIdx = findMultiClosingDelimiter(src, i + 2, "**");
            if (closeIdx > i + 2) {
                out.push({
                    type: "bold",
                    children: parseInlineSegment(
                        src.slice(i + 2, closeIdx),
                        depth + 1,
                        state,
                        inLink
                    )
                });
                i = closeIdx + 2;
                continue;
            }
        }

        if (src.startsWith("__", i)) {
            const closeIdx = findMultiClosingDelimiter(src, i + 2, "__");
            if (closeIdx > i + 2) {
                out.push({
                    type: "underline",
                    children: parseInlineSegment(
                        src.slice(i + 2, closeIdx),
                        depth + 1,
                        state,
                        inLink
                    )
                });
                i = closeIdx + 2;
                continue;
            }
        }

        if (src.startsWith("~~", i)) {
            const closeIdx = findMultiClosingDelimiter(src, i + 2, "~~");
            if (closeIdx > i + 2) {
                out.push({
                    type: "strike",
                    children: parseInlineSegment(
                        src.slice(i + 2, closeIdx),
                        depth + 1,
                        state,
                        inLink
                    )
                });
                i = closeIdx + 2;
                continue;
            }
        }

        if (src.startsWith("||", i)) {
            const closeIdx = findMultiClosingDelimiter(src, i + 2, "||");
            if (closeIdx > i + 2) {
                const spoilerId = state.nextSpoilerId++;
                out.push({
                    type: "spoiler",
                    id: spoilerId,
                    children: parseInlineSegment(
                        src.slice(i + 2, closeIdx),
                        depth + 1,
                        state,
                        inLink
                    )
                });
                i = closeIdx + 2;
                continue;
            }
        }

        if (ch === "*") {
            const closeIdx = findSingleClosingDelimiter(src, i + 1, "*", false);
            if (closeIdx > i + 1) {
                out.push({
                    type: "italic",
                    children: parseInlineSegment(
                        src.slice(i + 1, closeIdx),
                        depth + 1,
                        state,
                        inLink
                    )
                });
                i = closeIdx + 1;
                continue;
            }
        }

        if (ch === "_" && (i === 0 || !WORD_CHAR_RE.test(src[i - 1]))) {
            const closeIdx = findSingleClosingDelimiter(src, i + 1, "_", true);
            if (closeIdx > i + 1) {
                out.push({
                    type: "italic",
                    children: parseInlineSegment(
                        src.slice(i + 1, closeIdx),
                        depth + 1,
                        state,
                        inLink
                    )
                });
                i = closeIdx + 1;
                continue;
            }
        }

        pushText(out, ch);
        i++;
    }

    return out;
}

const FENCE_OPEN_RE = /^```([A-Za-z0-9_+-]*)\s*$/;
const FENCE_INLINE_RE = /^```(?:([A-Za-z0-9_+-]+)\s+)?(.+?)```\s*$/;
const HEADING_RE = /^(#{1,3})\s+(.+)$/;
const SUBTEXT_RE = /^-#\s+(.+)$/;
const QUOTE_MULTI_RE = /^>>>(?:\s(.*))?$/;
const QUOTE_LINE_RE = /^>\s?(.*)$/;
const UL_RE = /^\s*[-*]\s+(.+)$/;
const OL_RE = /^\s*\d+\.\s+(.+)$/;

function isBlockStartLine(line: string): boolean {
    return (
        FENCE_OPEN_RE.test(line) ||
        FENCE_INLINE_RE.test(line) ||
        HEADING_RE.test(line) ||
        SUBTEXT_RE.test(line) ||
        QUOTE_MULTI_RE.test(line) ||
        QUOTE_LINE_RE.test(line) ||
        UL_RE.test(line) ||
        OL_RE.test(line)
    );
}

function parseBlocksInternal(
    input: string,
    blockDepth: number,
    state: ParseState
): EggMarkdownBlock[] {
    const normalized = input.replace(/\r\n?/g, "\n");
    const lines = normalized.split("\n");
    const blocks: EggMarkdownBlock[] = [];
    let i = 0;

    while (i < lines.length) {
        const line = lines[i];

        if (!line.trim()) {
            i++;
            continue;
        }

        // Single-line fenced block: ```code```
        const inlineFence = FENCE_INLINE_RE.exec(line);
        if (inlineFence) {
            blocks.push({
                type: "codeblock",
                lang: inlineFence[1] ? inlineFence[1] : null,
                code: inlineFence[2]
            });
            i++;
            continue;
        }

        // Multi-line fenced code block
        const fenceOpen = FENCE_OPEN_RE.exec(line);
        if (fenceOpen) {
            const lang = fenceOpen[1] ? fenceOpen[1] : null;
            const codeLines: string[] = [];
            i++;
            while (i < lines.length && !/^```\s*$/.test(lines[i])) {
                codeLines.push(lines[i]);
                i++;
            }
            if (i < lines.length && /^```\s*$/.test(lines[i])) {
                i++;
            }
            blocks.push({
                type: "codeblock",
                lang,
                code: codeLines.join("\n")
            });
            continue;
        }

        // Discord multi-line blockquote (>>>) captures the remainder of the message
        const multiQuote = QUOTE_MULTI_RE.exec(line);
        if (multiQuote && blockDepth < MAX_BLOCK_DEPTH) {
            const restLines = [multiQuote[1] ?? "", ...lines.slice(i + 1)];
            blocks.push({
                type: "blockquote",
                children: parseBlocksInternal(restLines.join("\n"), blockDepth + 1, state)
            });
            break;
        }

        // Consecutive single-line blockquotes (>)
        if (QUOTE_LINE_RE.test(line) && blockDepth < MAX_BLOCK_DEPTH) {
            const quoteLines: string[] = [];
            while (i < lines.length) {
                const qm = QUOTE_LINE_RE.exec(lines[i]);
                if (!qm || QUOTE_MULTI_RE.test(lines[i])) break;
                quoteLines.push(qm[1]);
                i++;
            }
            blocks.push({
                type: "blockquote",
                children: parseBlocksInternal(quoteLines.join("\n"), blockDepth + 1, state)
            });
            continue;
        }

        const headingMatch = HEADING_RE.exec(line);
        if (headingMatch) {
            const level = headingMatch[1].length as 1 | 2 | 3;
            blocks.push({
                type: "heading",
                level,
                children: parseInlineSegment(headingMatch[2], 0, state)
            });
            i++;
            continue;
        }

        const subtextMatch = SUBTEXT_RE.exec(line);
        if (subtextMatch) {
            blocks.push({
                type: "subtext",
                children: parseInlineSegment(subtextMatch[1], 0, state)
            });
            i++;
            continue;
        }

        const ulMatch = UL_RE.exec(line);
        if (ulMatch) {
            const items: EggMarkdownInline[][] = [];
            while (i < lines.length) {
                const item = UL_RE.exec(lines[i]);
                if (!item) break;
                items.push(parseInlineSegment(item[1], 0, state));
                i++;
            }
            blocks.push({ type: "list", ordered: false, items });
            continue;
        }

        const olMatch = OL_RE.exec(line);
        if (olMatch) {
            const items: EggMarkdownInline[][] = [];
            while (i < lines.length) {
                const item = OL_RE.exec(lines[i]);
                if (!item) break;
                items.push(parseInlineSegment(item[1], 0, state));
                i++;
            }
            blocks.push({ type: "list", ordered: true, items });
            continue;
        }

        const paraLines: string[] = [];
        while (i < lines.length && lines[i].trim() && !isBlockStartLine(lines[i])) {
            paraLines.push(lines[i]);
            i++;
        }
        if (paraLines.length > 0) {
            blocks.push({
                type: "paragraph",
                children: parseInlineSegment(paraLines.join("\n"), 0, state)
            });
        } else {
            // Safeguard against unexpected stalls if block depth is capped
            blocks.push({
                type: "paragraph",
                children: parseInlineSegment(line, 0, state)
            });
            i++;
        }
    }

    return blocks;
}

export function parseEggMarkdown(input: string): EggMarkdownBlock[] {
    if (!input) return [];
    const state: ParseState = { nextSpoilerId: 0 };
    return parseBlocksInternal(input, 0, state);
}

export function parseEggMarkdownInline(
    input: string,
    opts: { preserveLineBreaks?: boolean } = {}
): EggMarkdownInline[] {
    if (!input) return [];
    const normalized = opts.preserveLineBreaks
        ? input.replace(/\r\n?/g, "\n")
        : input.replace(/\r?\n+/g, " ");
    const state: ParseState = { nextSpoilerId: 0 };
    return parseInlineSegment(normalized, 0, state);
}

function inlineToPlain(
    nodes: EggMarkdownInline[],
    opts: { utcTimestamps?: boolean } = {}
): string {
    let out = "";
    for (const node of nodes) {
        switch (node.type) {
            case "text":
                out += node.value;
                break;
            case "code":
                out += node.value;
                break;
            case "break":
                out += " ";
                break;
            case "emoji":
                out += `:${node.name}:`;
                break;
            case "timestamp":
                out += opts.utcTimestamps
                    ? formatUtcDiscordTimestamp(node.unix, node.style)
                    : formatDiscordTimestamp(node.unix, node.style);
                break;
            case "spoiler":
                out += "[spoiler]";
                break;
            case "bold":
            case "italic":
            case "underline":
            case "strike":
            case "link":
                out += inlineToPlain(node.children, opts);
                break;
        }
    }
    return out;
}

function blocksToPlain(
    blocks: EggMarkdownBlock[],
    opts: { utcTimestamps?: boolean } = {}
): string {
    const parts: string[] = [];
    for (const block of blocks) {
        switch (block.type) {
            case "paragraph":
            case "heading":
            case "subtext":
                parts.push(inlineToPlain(block.children, opts));
                break;
            case "blockquote":
                parts.push(blocksToPlain(block.children, opts));
                break;
            case "list":
                parts.push(block.items.map((item) => inlineToPlain(item, opts)).join(" "));
                break;
            case "codeblock":
                parts.push(block.code.replace(/\s+/g, " ").trim());
                break;
        }
    }
    return parts.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}

export function stripEggMarkdown(
    input: string,
    opts: { utcTimestamps?: boolean } = {}
): string {
    if (!input) return "";
    return blocksToPlain(parseEggMarkdown(input), opts);
}
