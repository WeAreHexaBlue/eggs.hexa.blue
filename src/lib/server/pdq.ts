/**
 * Pure TypeScript implementations of image/video perceptual hashes matching the
 * existing Server Eggs database hashes (`imagehash.average_hash` and Meta PDQ).
 */

const PDQ_NUM_JAROSZ_XY_PASSES = 2;
const MIN_HASHABLE_DIM = 5;

const DCT_MATRIX_64 = (() => {
    const numRows = 16;
    const numCols = 64;
    const scale = Math.sqrt(2.0 / numCols);
    const out = new Float32Array(numRows * numCols);

    for (let i = 0; i < numRows; i++) {
        for (let j = 0; j < numCols; j++) {
            out[i * numCols + j] = Math.fround(
                scale * Math.cos((Math.PI / 2.0 / numCols) * (i + 1) * (2 * j + 1))
            );
        }
    }

    return out;
})();

function computeJaroszFilterWindowSize(oldDimension: number, newDimension: number): number {
    return Math.trunc((oldDimension + 2 * newDimension - 1) / (2 * newDimension));
}

function box1DFloat(
    invec: Float32Array,
    inOffset: number,
    outvec: Float32Array,
    outOffset: number,
    vectorLength: number,
    stride: number,
    fullWindowSize: number
): void {
    const halfWindowSize = Math.trunc((fullWindowSize + 2) / 2);

    const phase1Nreps = halfWindowSize - 1;
    const phase2Nreps = fullWindowSize - halfWindowSize + 1;
    const phase3Nreps = vectorLength - fullWindowSize;
    const phase4Nreps = halfWindowSize - 1;

    let li = 0;
    let ri = 0;
    let oi = 0;
    let sum = 0;
    let currentWindowSize = 0;

    for (let i = 0; i < phase1Nreps; i++) {
        sum = Math.fround(sum + invec[inOffset + ri]);
        currentWindowSize++;
        ri += stride;
    }

    for (let i = 0; i < phase2Nreps; i++) {
        sum = Math.fround(sum + invec[inOffset + ri]);
        currentWindowSize++;
        outvec[outOffset + oi] = Math.fround(sum / currentWindowSize);
        ri += stride;
        oi += stride;
    }

    for (let i = 0; i < phase3Nreps; i++) {
        sum = Math.fround(sum + invec[inOffset + ri]);
        sum = Math.fround(sum - invec[inOffset + li]);
        outvec[outOffset + oi] = Math.fround(sum / currentWindowSize);
        li += stride;
        ri += stride;
        oi += stride;
    }

    for (let i = 0; i < phase4Nreps; i++) {
        sum = Math.fround(sum - invec[inOffset + li]);
        currentWindowSize--;
        outvec[outOffset + oi] = Math.fround(sum / currentWindowSize);
        li += stride;
        oi += stride;
    }
}

function jaroszFilterFloat(
    buffer1: Float32Array,
    buffer2: Float32Array,
    numRows: number,
    numCols: number,
    windowSizeAlongRows: number,
    windowSizeAlongCols: number,
    nreps: number
): void {
    for (let pass = 0; pass < nreps; pass++) {
        for (let i = 0; i < numRows; i++) {
            box1DFloat(buffer1, i * numCols, buffer2, i * numCols, numCols, 1, windowSizeAlongRows);
        }

        for (let j = 0; j < numCols; j++) {
            box1DFloat(buffer2, j, buffer1, j, numRows, numCols, windowSizeAlongCols);
        }
    }
}

function decimateFloat(
    input: Float32Array,
    inNumRows: number,
    inNumCols: number,
    out: Float32Array,
    outNumRows: number,
    outNumCols: number
): void {
    for (let outi = 0; outi < outNumRows; outi++) {
        const ini = Math.trunc(((outi + 0.5) * inNumRows) / outNumRows);
        for (let outj = 0; outj < outNumCols; outj++) {
            const inj = Math.trunc(((outj + 0.5) * inNumCols) / outNumCols);
            out[outi * outNumCols + outj] = input[ini * inNumCols + inj];
        }
    }
}

function dct64To16(A: Float32Array, T: Float32Array, B: Float32Array): void {
    for (let i = 0; i < 16; i++) {
        const pdOff = i * 64;
        for (let j = 0; j < 64; j++) {
            let sumk = 0;
            for (let k = 0; k < 64; k++) {
                sumk = Math.fround(sumk + DCT_MATRIX_64[pdOff + k] * A[k * 64 + j]);
            }
            T[i * 64 + j] = sumk;
        }
    }

    for (let i = 0; i < 16; i++) {
        const ptOff = i * 64;
        for (let j = 0; j < 16; j++) {
            const pdOff = j * 64;
            let sumk = 0;
            for (let k = 0; k < 64; k++) {
                sumk = Math.fround(sumk + T[ptOff + k] * DCT_MATRIX_64[pdOff + k]);
            }
            B[i * 16 + j] = sumk;
        }
    }
}

function torbenMedian(m: Float32Array, n: number): number {
    let min = m[0];
    let max = m[0];
    for (let i = 1; i < n; i++) {
        if (m[i] < min) min = m[i];
        if (m[i] > max) max = m[i];
    }

    const half = Math.trunc((n + 1) / 2);
    let guess = min;
    let maxltguess = min;
    let mingtguess = max;
    let less = 0;
    let equal = 0;

    for (let iter = 0; iter < 64; iter++) {
        guess = Math.fround((min + max) / 2);
        less = 0;
        let greater = 0;
        equal = 0;
        maxltguess = min;
        mingtguess = max;

        for (let i = 0; i < n; i++) {
            if (m[i] < guess) {
                less++;
                if (m[i] > maxltguess) maxltguess = m[i];
            } else if (m[i] > guess) {
                greater++;
                if (m[i] < mingtguess) mingtguess = m[i];
            } else {
                equal++;
            }
        }

        if (less <= half && greater <= half) break;
        if (less > greater) max = maxltguess;
        else min = mingtguess;
    }

    if (less >= half) return maxltguess;
    if (less + equal >= half) return guess;
    return mingtguess;
}

/**
 * Computes Meta's 256-bit PDQ perceptual hash from an RGB24 pixel buffer and
 * returns the 32-byte base64 representation expected by Arachnid Shield `/v1/pdq`
 * (matching Python `pdqhash.compute` + `numpy.packbits` + `base64.b64encode`).
 */
export function pdqHash256FromRgb(rgb: Uint8Array, numRows: number, numCols: number): string {
    const outBytes = new Uint8Array(32);

    if (numRows < MIN_HASHABLE_DIM || numCols < MIN_HASHABLE_DIM) {
        return Buffer.from(outBytes).toString("base64");
    }

    const total = numRows * numCols;
    const fullBuffer1 = new Float32Array(total);
    const fullBuffer2 = new Float32Array(total);

    for (let i = 0; i < total; i++) {
        const off = i * 3;
        fullBuffer1[i] = Math.fround(
            Math.fround(0.299) * rgb[off] +
                Math.fround(0.587) * rgb[off + 1] +
                Math.fround(0.114) * rgb[off + 2]
        );
    }

    const buffer64x64 = new Float32Array(64 * 64);
    if (numRows === 64 && numCols === 64) {
        buffer64x64.set(fullBuffer1);
    } else {
        const winRows = computeJaroszFilterWindowSize(numCols, 64);
        const winCols = computeJaroszFilterWindowSize(numRows, 64);
        jaroszFilterFloat(
            fullBuffer1,
            fullBuffer2,
            numRows,
            numCols,
            winRows,
            winCols,
            PDQ_NUM_JAROSZ_XY_PASSES
        );
        decimateFloat(fullBuffer1, numRows, numCols, buffer64x64, 64, 64);
    }

    const buffer16x64 = new Float32Array(16 * 64);
    const buffer16x16 = new Float32Array(16 * 16);
    dct64To16(buffer64x64, buffer16x64, buffer16x16);

    const median = torbenMedian(buffer16x16, 256);

    // Pack bits in big-endian order matching pdqhash.compute(arr)[0] + np.packbits():
    // vec[idx] corresponds to k = 255 - idx (i = k >> 4, j = k & 15).
    for (let byteIdx = 0; byteIdx < 32; byteIdx++) {
        let byteVal = 0;
        for (let bit = 0; bit < 8; bit++) {
            const k = 255 - (byteIdx * 8 + bit);
            if (buffer16x16[k] > median) {
                byteVal |= 1 << (7 - bit);
            }
        }
        outBytes[byteIdx] = byteVal;
    }

    return Buffer.from(outBytes).toString("base64");
}

/**
 * Computes a 64-bit `average_hash` hex string (16 chars) from an 8x8 grayscale
 * buffer, matching Python `str(imagehash.average_hash(img))`.
 */
export function averageHashFromGray8x8(gray64: Uint8Array): string {
    if (gray64.length !== 64) {
        throw new Error(`Expected 64 grayscale bytes, got ${gray64.length}.`);
    }

    let sum = 0;
    for (let i = 0; i < 64; i++) {
        sum += gray64[i];
    }
    const avg = sum / 64;

    let hex = "";
    for (let nibble = 0; nibble < 16; nibble++) {
        const base = nibble * 4;
        const val =
            ((gray64[base] > avg ? 1 : 0) << 3) |
            ((gray64[base + 1] > avg ? 1 : 0) << 2) |
            ((gray64[base + 2] > avg ? 1 : 0) << 1) |
            (gray64[base + 3] > avg ? 1 : 0);
        hex += val.toString(16);
    }

    return hex;
}
