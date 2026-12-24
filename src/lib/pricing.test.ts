import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { currencyForLocale, formatSupporterPrice, SUPPORTER_PRICE_USD } from "./pricing";

describe("currencyForLocale", () => {
    it("maps English and invalid locales to USD", () => {
        assert.equal(currencyForLocale("en"), "USD");
        assert.equal(currencyForLocale("en-US"), "USD");
        assert.equal(currencyForLocale("not_a_locale!!!"), "USD");
    });

    it("maps regional locales using locale-currency", () => {
        assert.equal(currencyForLocale("it"), "EUR");
        assert.equal(currencyForLocale("de"), "EUR");
        assert.equal(currencyForLocale("en-GB"), "GBP");
        assert.equal(currencyForLocale("ja"), "JPY");
        assert.equal(currencyForLocale("pt-BR"), "BRL");
    });
});

describe("formatSupporterPrice", () => {
    it("formats exact USD integer without decimals or tilde", () => {
        assert.equal(formatSupporterPrice("en", SUPPORTER_PRICE_USD, "USD"), "$2");
        assert.equal(formatSupporterPrice("en-US", 2, "USD"), "$2");
    });

    it("formats EUR with approximate tilde prefix", () => {
        const formatted = formatSupporterPrice("it", 1.84, "EUR");
        assert.equal(formatted.startsWith("~"), true);
        assert.match(formatted, /€/);
        assert.match(formatted, /1,84/);
    });

    it("formats JPY with zero decimals and approximate tilde prefix", () => {
        const formatted = formatSupporterPrice("ja", 300, "JPY");
        assert.equal(formatted.startsWith("~"), true);
        assert.match(formatted, /300/);
        assert.equal(formatted.includes("."), false);
    });
});
