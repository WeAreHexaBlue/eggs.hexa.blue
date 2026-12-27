import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    normalizeSafeHttpUrl,
    parseEggMarkdown,
    parseEggMarkdownInline,
    stripEggMarkdown
} from "./egg-markdown";

describe("egg-markdown safety and links", () => {
    it("allows http/https URLs and rejects unsafe protocols", () => {
        assert.equal(
            normalizeSafeHttpUrl("https://example.com/path?a=1"),
            "https://example.com/path?a=1"
        );
        assert.equal(normalizeSafeHttpUrl("http://example.com"), "http://example.com/");
        assert.equal(normalizeSafeHttpUrl("javascript:alert(1)"), null);
        assert.equal(normalizeSafeHttpUrl("data:text/html,<script>"), null);
        assert.equal(normalizeSafeHttpUrl("vbscript:msgbox(1)"), null);
    });

    it("parses masked hyperlinks with balanced parentheses and nested bold labels", () => {
        const blocks = parseEggMarkdown(
            "Read [**Wikipedia**](https://en.wikipedia.org/wiki/Egg_(food)) now"
        );
        assert.equal(blocks.length, 1);
        assert.equal(blocks[0].type, "paragraph");
        if (blocks[0].type === "paragraph") {
            const link = blocks[0].children.find((n) => n.type === "link");
            assert.ok(link && link.type === "link");
            if (link && link.type === "link") {
                assert.equal(link.url, "https://en.wikipedia.org/wiki/Egg_(food)");
                assert.equal(link.children[0].type, "bold");
            }
        }
    });

    it("does not turn javascript: masked links into clickable links", () => {
        const blocks = parseEggMarkdown("[click me](javascript:alert(1))");
        assert.equal(blocks[0].type, "paragraph");
        if (blocks[0].type === "paragraph") {
            assert.equal(
                blocks[0].children.some((n) => n.type === "link"),
                false
            );
        }
    });

    it("parses bare autolinks while trimming trailing sentence punctuation", () => {
        const inlines = parseEggMarkdownInline("Visit https://example.com/test_(1). Thanks!");
        const link = inlines.find((n) => n.type === "link");
        assert.ok(link && link.type === "link");
        if (link && link.type === "link") {
            assert.equal(link.url, "https://example.com/test_(1)");
        }
    });

    it("parses case-insensitive autolinks and prevents nested link nodes", () => {
        const upper = parseEggMarkdownInline("See HTTPS://example.com/UPPER now");
        const upperLink = upper.find((n) => n.type === "link");
        assert.ok(upperLink && upperLink.type === "link");
        if (upperLink && upperLink.type === "link") {
            assert.equal(upperLink.url, "https://example.com/UPPER");
        }

        const nested = parseEggMarkdownInline(
            "[[inner](https://inner.example)](https://outer.example)"
        );
        const hasNestedLink = (
            nodes: ReturnType<typeof parseEggMarkdownInline>,
            insideLink = false
        ): boolean =>
            nodes.some((node) => {
                if (node.type === "link") {
                    if (insideLink) return true;
                    return hasNestedLink(node.children, true);
                }
                if ("children" in node) {
                    return hasNestedLink(node.children, insideLink);
                }
                return false;
            });
        assert.equal(hasNestedLink(nested), false);
    });
});

describe("egg-markdown Discord inline formatting", () => {
    it("parses bold, italic, underline, strike, spoiler, and inline code", () => {
        const blocks = parseEggMarkdown(
            "**bold** *em1* _em2_ ***both*** __under__ ~~strike~~ ||secret|| `code`"
        );
        assert.equal(blocks[0].type, "paragraph");
        if (blocks[0].type === "paragraph") {
            const types = blocks[0].children.map((c) => c.type);
            assert.deepEqual(types, [
                "bold",
                "text",
                "italic",
                "text",
                "italic",
                "text",
                "bold",
                "text",
                "underline",
                "text",
                "strike",
                "text",
                "spoiler",
                "text",
                "code"
            ]);
        }
    });

    it("preserves snake_case underscores and respects backslash escapes", () => {
        const snake = parseEggMarkdownInline(
            "some_snake_case_identifier and \\*\\*not bold\\*\\* and \\*not italic\\*"
        );
        assert.deepEqual(snake, [
            {
                type: "text",
                value: "some_snake_case_identifier and **not bold** and *not italic*"
            }
        ]);
    });

    it("parses custom Discord emojis and timestamps", () => {
        const inlines = parseEggMarkdownInline(
            "<:egg:1535645170400370729> <a:spin:123456789012345678> <t:1700000000:R>"
        );
        assert.equal(inlines[0].type, "emoji");
        if (inlines[0].type === "emoji") {
            assert.equal(inlines[0].animated, false);
            assert.equal(inlines[0].name, "egg");
        }
        assert.equal(inlines[2].type, "emoji");
        if (inlines[2].type === "emoji") {
            assert.equal(inlines[2].animated, true);
        }
        assert.equal(inlines[4].type, "timestamp");
        assert.equal(
            parseEggMarkdownInline("line1\nline2", { preserveLineBreaks: true }).some(
                (n) => n.type === "break"
            ),
            true
        );
        assert.equal(
            parseEggMarkdownInline("line1\nline2").some((n) => n.type === "break"),
            false
        );
    });
});

describe("egg-markdown blocks and plain-text stripping", () => {
    it("parses headings, subtext, blockquotes, lists, and fenced code blocks", () => {
        const input = [
            "# Title",
            "-# tiny caption",
            "> quoted line",
            "- first",
            "- second",
            "```ts",
            "const **x** = 1;",
            "```"
        ].join("\n");
        const blocks = parseEggMarkdown(input);
        assert.deepEqual(
            blocks.map((b) => b.type),
            ["heading", "subtext", "blockquote", "list", "codeblock"]
        );
        const codeblock = blocks[4];
        if (codeblock.type === "codeblock") {
            assert.equal(codeblock.lang, "ts");
            assert.equal(codeblock.code, "const **x** = 1;");
        }
    });

    it("strips markdown cleanly for metadata and select labels", () => {
        const plain = stripEggMarkdown(
            "**Hello** [world](https://example.com) ||hidden|| <:egg:1535645170400370729>"
        );
        assert.equal(plain, "Hello world [spoiler] :egg:");
        assert.equal(
            stripEggMarkdown("At <t:1700000000:d> and <t:1700000000:f>", { utcTimestamps: true }),
            "At 2023-11-14 and 2023-11-14 22:13 UTC"
        );
    });
});
