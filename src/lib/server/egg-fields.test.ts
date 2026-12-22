import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    EGG_TEXT_MAX_LENGTH,
    MEDIA_CREDIT_MAX_LENGTH,
    mergeEggBattleStatRows,
    normalizeMediaCredit,
    resolveEditedAttachmentClear,
    truncateEggText
} from "./egg-fields";

describe("egg-fields", () => {
    it("normalizes and truncates egg text", () => {
        assert.equal(truncateEggText(null), null);
        assert.equal(truncateEggText(undefined), null);
        assert.equal(truncateEggText("   \n\t "), null);
        assert.equal(truncateEggText("  hello egg  "), "hello egg");

        const exact = "a".repeat(EGG_TEXT_MAX_LENGTH);
        assert.equal(truncateEggText(exact), exact);

        const over = "a".repeat(EGG_TEXT_MAX_LENGTH + 5);
        assert.equal(truncateEggText(over), `${"a".repeat(EGG_TEXT_MAX_LENGTH)}…`);
    });

    it("normalizes and caps media credit at 300 characters", () => {
        assert.equal(normalizeMediaCredit(null), null);
        assert.equal(normalizeMediaCredit(undefined), null);
        assert.equal(normalizeMediaCredit("   \t\n "), null);

        const credit = "  [Artist](https://example.com/art)  ";
        assert.equal(normalizeMediaCredit(credit), "[Artist](https://example.com/art)");

        const exact = "c".repeat(MEDIA_CREDIT_MAX_LENGTH);
        assert.equal(normalizeMediaCredit(exact), exact);

        const over = "c".repeat(MEDIA_CREDIT_MAX_LENGTH + 25);
        const normalized = normalizeMediaCredit(over);
        assert.equal(normalized, `${"c".repeat(MEDIA_CREDIT_MAX_LENGTH - 1)}…`);
        assert.equal(normalized?.length, MEDIA_CREDIT_MAX_LENGTH);
    });

    it("merges battle W/L/T stat rows across side A and side B", () => {
        const merged = mergeEggBattleStatRows(
            [
                { eggId: 10, wins: 2, losses: "1", ties: 0 },
                { eggId: null, wins: 5, losses: 5, ties: 5 }
            ],
            [
                { eggId: 10, wins: "1", losses: 3, ties: "2" },
                { eggId: 20, wins: 0, losses: 1, ties: 4 }
            ]
        );

        assert.equal(merged.size, 2);
        assert.deepEqual(merged.get(10), { wins: 3, losses: 4, ties: 2 });
        assert.deepEqual(merged.get(20), { wins: 0, losses: 1, ties: 4 });
        assert.equal(merged.get(999), undefined);
    });

    it("resolves whether an edit clears an existing attachment", () => {
        assert.equal(
            resolveEditedAttachmentClear({
                requestedClear: true,
                hasFile: false,
                hasLink: false,
                existingAttachPath: "/media/a.webp",
                existingAttachLink: null
            }),
            true
        );
        assert.equal(
            resolveEditedAttachmentClear({
                requestedClear: true,
                hasFile: false,
                hasLink: false,
                existingAttachPath: null,
                existingAttachLink: "https://example.com/a.gif"
            }),
            true
        );
        assert.equal(
            resolveEditedAttachmentClear({
                requestedClear: true,
                hasFile: true,
                hasLink: false,
                existingAttachPath: "/media/a.webp",
                existingAttachLink: null
            }),
            false
        );
        assert.equal(
            resolveEditedAttachmentClear({
                requestedClear: true,
                hasFile: false,
                hasLink: true,
                existingAttachPath: null,
                existingAttachLink: "https://example.com/a.gif"
            }),
            false
        );
        assert.equal(
            resolveEditedAttachmentClear({
                requestedClear: true,
                hasFile: false,
                hasLink: false,
                existingAttachPath: null,
                existingAttachLink: null
            }),
            false
        );
    });
});
