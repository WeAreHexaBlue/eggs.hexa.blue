import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { mergeEntityLocalizations, normalizeLocaleTag } from "./localizations";

describe("localizations helpers", () => {
    it("canonicalizes valid locale tags and rejects malformed ones", () => {
        assert.equal(normalizeLocaleTag("en_us"), "en-US");
        assert.equal(normalizeLocaleTag("pt_br"), "pt-BR");
        assert.equal(normalizeLocaleTag("it"), "it");
        assert.equal(normalizeLocaleTag(""), null);
        assert.equal(normalizeLocaleTag("123"), null);
        assert.equal(normalizeLocaleTag("../en"), null);
    });

    it("merges, updates, and deletes localization entries case-insensitively", () => {
        const initial = {
            "pt-BR": { name: "Antigo", description: "Desc antiga" },
            it: { name: "Vecchio" }
        };
        const merged = mergeEntityLocalizations(initial, {
            pt_br: { name: "Novo" },
            it: null,
            fr: { name: "Nouveau", description: "Desc" }
        });
        assert.deepEqual(merged, {
            "pt-BR": { name: "Novo", description: "Desc antiga" },
            fr: { name: "Nouveau", description: "Desc" }
        });
    });

    it("enforces configurable maxDescriptionLength", () => {
        assert.throws(
            () =>
                mergeEntityLocalizations(
                    {},
                    { it: { description: "x".repeat(201) } },
                    { maxDescriptionLength: 200 }
                ),
            /at most 200/
        );
        const ok = mergeEntityLocalizations(
            {},
            { it: { description: "x".repeat(250) } },
            { maxDescriptionLength: 300 }
        );
        assert.equal(ok.it.description?.length, 250);
    });
});
