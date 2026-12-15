import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    EGG_TEXT_MAX_LENGTH,
    MEDIA_CREDIT_MAX_LENGTH,
    normalizeMediaCredit,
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
});
