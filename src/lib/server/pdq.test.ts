import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { averageHashFromGray8x8, pdqHash256FromRgb } from "./pdq";

function makeSyntheticRgb(w: number, h: number, shift = 0): Uint8Array {
    const rgb = new Uint8Array(w * h * 3);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const u = x / w;
            const v = y / h;
            const r = Math.max(
                0,
                Math.min(
                    255,
                    Math.round(
                        128 + 50 * Math.sin(u * 13 + v * 7) + 40 * Math.cos(u * v * 25) + shift
                    )
                )
            );
            const g = Math.max(
                0,
                Math.min(
                    255,
                    Math.round(
                        128 +
                            50 * Math.cos(u * 9 - v * 17) +
                            30 * Math.sin((u - 0.5) ** 2 * 30 + (v - 0.5) ** 2 * 30) +
                            shift
                    )
                )
            );
            const b = Math.max(
                0,
                Math.min(
                    255,
                    Math.round(128 + 45 * Math.sin(u * 19 * v) + 35 * Math.cos(v * 11) + shift)
                )
            );
            const i = (y * w + x) * 3;
            rgb[i] = r;
            rgb[i + 1] = g;
            rgb[i + 2] = b;
        }
    }
    return rgb;
}

function hammingDistance(a64: string, b64: string): number {
    const a = Buffer.from(a64, "base64");
    const b = Buffer.from(b64, "base64");
    let dist = 0;
    for (let i = 0; i < 32; i++) {
        let diff = a[i] ^ b[i];
        while (diff) {
            dist += diff & 1;
            diff >>>= 1;
        }
    }
    return dist;
}

describe("pdqHash256FromRgb", () => {
    it("is deterministic, invariant to small shifts/resizes, and separates distinct images", () => {
        const tiny = new Uint8Array(4 * 4 * 3);
        const tinyHash = pdqHash256FromRgb(tiny, 4, 4);
        assert.equal(Buffer.from(tinyHash, "base64").length, 32);
        assert.equal(tinyHash, Buffer.alloc(32).toString("base64"));

        const img256 = makeSyntheticRgb(256, 256, 0);
        const img256Shifted = makeSyntheticRgb(256, 256, 8);
        const img128 = makeSyntheticRgb(128, 128, 0);
        const imgFlipped = new Uint8Array(img128).reverse();

        const hash256 = pdqHash256FromRgb(img256, 256, 256);
        assert.equal(Buffer.from(hash256, "base64").length, 32);
        assert.equal(hash256, pdqHash256FromRgb(img256, 256, 256));

        assert.equal(hammingDistance(hash256, pdqHash256FromRgb(img256Shifted, 256, 256)), 0);
        const resizeDist = hammingDistance(hash256, pdqHash256FromRgb(img128, 128, 128));
        assert.ok(resizeDist <= 31, `Expected PDQ resize distance <= 31, got ${resizeDist}`);

        const diffDist = hammingDistance(hash256, pdqHash256FromRgb(imgFlipped, 128, 128));
        assert.ok(diffDist > 40, `Expected flipped image distance > 40, got ${diffDist}`);
    });
});

describe("averageHashFromGray8x8", () => {
    it("computes 16-char hex perceptual hash matching average threshold", () => {
        const gray = new Uint8Array(64);
        for (let i = 0; i < 32; i++) gray[i] = 255;
        assert.equal(averageHashFromGray8x8(gray), "ffffffff00000000");

        const uniform = new Uint8Array(64).fill(128);
        assert.equal(averageHashFromGray8x8(uniform), "0000000000000000");
    });

    it("throws on wrong buffer length", () => {
        assert.throws(() => averageHashFromGray8x8(new Uint8Array(63)));
    });
});
