import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, count, eq, isNull } from "drizzle-orm";

import { env } from "$env/dynamic/private";
import { db } from "$lib/server/db";
import { duser, egg, eggboardEntry, guild, userCollectedEggs } from "$lib/server/db/bot-schema";
import {
    logDevError,
    postEggboardMessage,
    postGuildModLog,
    sendUserDm,
    type LogEggPayload
} from "$lib/server/discord";
import { getAllBotLocaleData, pickLocale } from "$lib/server/languages";
import { fetchEggBattleStats } from "$lib/server/services/egg-battle-stats";
import {
    downloadUrlToBuffer,
    getContentType,
    mediaFilenameFromPath,
    mimeForFilename,
    readMediaFile,
    safeRemoveMedia,
    UPLOAD_LIMIT
} from "$lib/server/media";
import { pdqHash256FromRgb } from "$lib/server/pdq";

const HARMFUL_CLASSIFICATIONS = new Set(["csam", "harmful-abusive-material"]);
const VIDEO_FRAME_BYTES = 256 * 256 * 3;

export function hasArachnidCredentials(): boolean {
    return Boolean(env.ARACHNID_USER?.trim() && env.ARACHNID_PASSWORD?.trim());
}

export function csamScanNeeded(filename: string | null | undefined): boolean {
    if (!filename || !hasArachnidCredentials()) return false;
    const type = getContentType(filename);
    return type === "image" || type === "video";
}

function extractVideoRawFrames(tmpPath: string): Promise<Buffer> {
    return new Promise((resolve) => {
        const child = spawn(
            "ffmpeg",
            [
                "-v",
                "error",
                "-i",
                tmpPath,
                "-vf",
                "fps=0.5,scale=256:256",
                "-vframes",
                "30",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "rgb24",
                "pipe:1"
            ],
            { stdio: ["ignore", "pipe", "pipe"] }
        );

        const stdout: Buffer[] = [];
        const stderr: Buffer[] = [];
        const timer = setTimeout(() => {
            child.kill("SIGKILL");
            resolve(Buffer.alloc(0));
        }, 60_000);

        child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
        child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
        child.on("error", () => {
            clearTimeout(timer);
            resolve(Buffer.alloc(0));
        });
        child.on("close", async (code) => {
            clearTimeout(timer);
            if (code !== 0) {
                const msg = Buffer.concat(stderr).toString("utf8").trim();
                if (msg) await logDevError(`ERROR: FFmpeg extraction failed: ${msg}`);
                resolve(Buffer.alloc(0));
                return;
            }
            resolve(Buffer.concat(stdout));
        });
    });
}

export async function extractVideoPdqHashes(vidBytes: Buffer): Promise<string[]> {
    const tmpPath = path.join(tmpdir(), `seggs-pdq-${randomUUID()}.tmp`);

    try {
        await writeFile(tmpPath, vidBytes);
        const raw = await extractVideoRawFrames(tmpPath);
        if (raw.byteLength < VIDEO_FRAME_BYTES) return [];

        const hashes: string[] = [];
        const frameCount = Math.floor(raw.byteLength / VIDEO_FRAME_BYTES);
        for (let i = 0; i < frameCount; i++) {
            const slice = raw.subarray(i * VIDEO_FRAME_BYTES, (i + 1) * VIDEO_FRAME_BYTES);
            hashes.push(pdqHash256FromRgb(slice, 256, 256));
        }
        return hashes;
    } catch (error) {
        await logDevError(`ERROR: Failed extracting PDQ hashes: ${String(error)}`);
        return [];
    } finally {
        await unlink(tmpPath).catch(() => {});
    }
}

async function runCsamRequest(
    endpoint: string,
    authHeader: string,
    label: string,
    getClassifications: (payload: Record<string, unknown>) => string[],
    opts: { timeoutMs: number; body: BodyInit; headers: Record<string, string> }
): Promise<{ harmful: boolean; tooLong: boolean }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs);

    try {
        const res = await fetch(endpoint, {
            method: "POST",
            headers: { Authorization: authHeader, ...opts.headers },
            body: opts.body,
            signal: controller.signal
        });

        if (res.status === 200) {
            const payload = (await res.json()) as Record<string, unknown>;
            for (const cls of getClassifications(payload)) {
                if (HARMFUL_CLASSIFICATIONS.has(cls)) {
                    await logDevError(`CRITICAL: HARMFUL CONTENT DETECTED: ${cls}`);
                    return { harmful: true, tooLong: false };
                }
            }
            return { harmful: false, tooLong: false };
        }

        await logDevError(
            `ERROR: Arachnid Shield ${label} Error: HTTP ${res.status} ${await res.text()}`
        );
        return { harmful: false, tooLong: false };
    } catch (error) {
        await logDevError(`ERROR: Arachnid Shield connection error: ${String(error)}`);
        return { harmful: false, tooLong: false };
    } finally {
        clearTimeout(timer);
    }
}

export async function scanCsam(
    scanBytes: Buffer,
    filename: string
): Promise<{ harmful: boolean; tooLong: boolean }> {
    const contentType = getContentType(filename);

    if (
        (contentType === "audio" || contentType === "video") &&
        scanBytes.byteLength > UPLOAD_LIMIT
    ) {
        const mb = (scanBytes.byteLength / 1024 / 1024).toFixed(1);
        await logDevError(
            `ERROR: Rejected upload: media size ${mb}MB exceeds limit of ${Math.floor(UPLOAD_LIMIT / 1024 / 1024)}MB`
        );
        return { harmful: false, tooLong: true };
    }

    if (contentType === "audio") {
        return { harmful: false, tooLong: false };
    }

    const user = env.ARACHNID_USER?.trim();
    const password = env.ARACHNID_PASSWORD?.trim();
    if (!user || !password) {
        await logDevError("[Warning] Arachnid Shield credentials missing. Skipping CSAM scan.");
        return { harmful: false, tooLong: false };
    }

    const authHeader = `Basic ${Buffer.from(`${user}:${password}`, "utf8").toString("base64")}`;

    if (contentType === "video") {
        const hashes = await extractVideoPdqHashes(scanBytes);
        if (hashes.length === 0) {
            await logDevError("WARN: Could not extract frame hashes from video.");
            return { harmful: false, tooLong: false };
        }

        return runCsamRequest(
            "https://shield.projectarachnid.com/v1/pdq",
            authHeader,
            "PDQ",
            (data) => {
                const scanned = data.scanned_hashes;
                if (!scanned || typeof scanned !== "object") return [];
                return Object.values(scanned as Record<string, { classification?: string }>).map(
                    (entry) => entry?.classification ?? ""
                );
            },
            {
                timeoutMs: 900_000,
                body: JSON.stringify({ hashes }),
                headers: { "Content-Type": "application/json" }
            }
        );
    }

    return runCsamRequest(
        "https://shield.projectarachnid.com/v1/media",
        authHeader,
        "Media",
        (data) => [typeof data.classification === "string" ? data.classification : ""],
        {
            timeoutMs: 20_000,
            body: Uint8Array.from(scanBytes),
            headers: { "Content-Type": mimeForFilename(filename) }
        }
    );
}

async function notifyScanUploader(
    creatorId: bigint | null,
    originId: bigint | null,
    key: "illegal" | "too_big"
): Promise<void> {
    if (!creatorId) return;

    const [userRow] = await db
        .select({ lang: duser.lang })
        .from(duser)
        .where(eq(duser.id, creatorId))
        .limit(1);
    const [guildRow] = originId
        ? await db.select({ lang: guild.lang }).from(guild).where(eq(guild.id, originId)).limit(1)
        : [];

    const lang = userRow?.lang || guildRow?.lang || "en";
    const locales = await getAllBotLocaleData();
    const locale = pickLocale(locales, lang);
    const createEdit = (locale?.lines?.eggs as Record<string, unknown> | undefined)?.create_edit as
        Record<string, string> | undefined;

    const fallback =
        key === "illegal"
            ? "**ILLEGAL CONTENT DETECTED**. You have now been **banned** from creating **Egg**s."
            : "Your attachment is **too large**! The limit is **20 MB**.";

    await sendUserDm(creatorId, createEdit?.[key] ?? fallback);
}

export interface ScanFinishOptions {
    expectedHash?: string | null;
    expectedLink?: string | null;
    guildId?: bigint | null;
    actorId?: bigint | null;
    isEdit?: boolean;
}

export async function finishCsamScan(
    eggId: number,
    scanBytes: Buffer,
    filename: string,
    opts: ScanFinishOptions = {}
): Promise<void> {
    let result: { harmful: boolean; tooLong: boolean };
    try {
        result = await scanCsam(scanBytes, filename);
    } catch (error) {
        await logDevError(`ERROR: Background CSAM scan failed for Egg #${eggId}: ${String(error)}`);
        return;
    }

    const [eggRow] = await db.select().from(egg).where(eq(egg.id, eggId)).limit(1);
    if (!eggRow || !eggRow.pendingScan) return;

    if (opts.expectedHash !== undefined && eggRow.attachHash !== opts.expectedHash) return;
    if (opts.expectedLink !== undefined && eggRow.attachLink !== opts.expectedLink) return;

    if (result.harmful || result.tooLong) {
        safeRemoveMedia(eggRow.attachPath);
        await db.delete(eggboardEntry).where(eq(eggboardEntry.eggId, eggId));
        await db.delete(egg).where(eq(egg.id, eggId));

        if (result.harmful && eggRow.creatorId !== null) {
            await db.update(duser).set({ banned: true }).where(eq(duser.id, eggRow.creatorId));
        }

        await notifyScanUploader(
            eggRow.creatorId,
            eggRow.originId,
            result.harmful ? "illegal" : "too_big"
        );
        return;
    }

    await db.update(egg).set({ pendingScan: false }).where(eq(egg.id, eggId));

    const [guildRow, pendingBoardEntries] = await Promise.all([
        opts.guildId
            ? db
                  .select()
                  .from(guild)
                  .where(eq(guild.id, opts.guildId))
                  .limit(1)
                  .then((rows) => rows[0] ?? null)
            : Promise.resolve(null),
        db
            .select()
            .from(eggboardEntry)
            .where(and(eq(eggboardEntry.eggId, eggRow.id), isNull(eggboardEntry.boardMessageId)))
    ]);

    if (!guildRow?.logch && pendingBoardEntries.length === 0) {
        return;
    }

    const [creatorRow, [collRow], battleStatsMap, originRow] = await Promise.all([
        eggRow.creatorId
            ? db
                  .select({ public: duser.public })
                  .from(duser)
                  .where(eq(duser.id, eggRow.creatorId))
                  .limit(1)
                  .then((rows) => rows[0])
            : Promise.resolve(undefined),
        db
            .select({ c: count() })
            .from(userCollectedEggs)
            .where(eq(userCollectedEggs.eggId, eggRow.id)),
        fetchEggBattleStats([eggRow.id]),
        eggRow.originId === null
            ? Promise.resolve(null)
            : guildRow && eggRow.originId === guildRow.id
              ? Promise.resolve(guildRow)
              : db
                    .select()
                    .from(guild)
                    .where(eq(guild.id, eggRow.originId))
                    .limit(1)
                    .then((rows) => rows[0] ?? null)
    ]);
    const battleStats = battleStatsMap.get(eggRow.id);

    const logEggPayload: LogEggPayload = {
        id: eggRow.id,
        text: eggRow.text,
        attachPath: eggRow.attachPath,
        attachLink: eggRow.attachLink,
        mediaCredit: eggRow.mediaCredit,
        embedPreview: eggRow.embedPreview ?? null,
        rating: eggRow.rating,
        secret: eggRow.secret,
        eggboard: eggRow.eggboard,
        creatorId: eggRow.creatorId,
        creatorPublic: creatorRow?.public ?? true,
        originId: eggRow.originId,
        originDescription: originRow?.description ?? null,
        originInvite: originRow?.invite ?? null,
        collectionsCount: Number(collRow?.c ?? 0),
        voteScore: eggRow.voteScore,
        battleWinsCount: battleStats?.wins ?? 0,
        battleLossesCount: battleStats?.losses ?? 0,
        battleTiesCount: battleStats?.ties ?? 0
    };

    if (guildRow?.logch) {
        await postGuildModLog(
            { logch: guildRow.logch, lang: guildRow.lang },
            logEggPayload,
            opts.actorId ?? eggRow.creatorId,
            Boolean(opts.isEdit)
        );
    }

    for (const entry of pendingBoardEntries) {
        const boardGuildRow =
            guildRow && entry.guildId === guildRow.id
                ? guildRow
                : await db
                      .select()
                      .from(guild)
                      .where(eq(guild.id, entry.guildId))
                      .limit(1)
                      .then((rows) => rows[0] ?? null);

        if (!boardGuildRow?.eggboardChannelId) {
            await db.delete(eggboardEntry).where(eq(eggboardEntry.id, entry.id));
            continue;
        }

        const boardMsgId = await postEggboardMessage({
            guildId: boardGuildRow.id,
            guildLang: boardGuildRow.lang,
            viewJoinButton: boardGuildRow.viewJoinButton,
            boardChannelId: boardGuildRow.eggboardChannelId,
            sourceChannelId: entry.sourceChannelId,
            sourceMessageId: entry.sourceMessageId,
            reactionCount: entry.reactionCount,
            egg: logEggPayload
        });

        if (boardMsgId !== null) {
            await db
                .update(eggboardEntry)
                .set({
                    boardChannelId: boardGuildRow.eggboardChannelId,
                    boardMessageId: boardMsgId
                })
                .where(eq(eggboardEntry.id, entry.id));
        }
    }
}

export function scheduleCsamScan(
    eggId: number,
    scanBytes: Buffer,
    filename: string,
    opts: ScanFinishOptions = {}
): void {
    void finishCsamScan(eggId, scanBytes, filename, opts).catch((err) => {
        void logDevError(`ERROR: Detached CSAM scan crashed for Egg #${eggId}: ${String(err)}`);
    });
}

let resumeRunning = false;

export async function resumePendingScans(): Promise<{ processed: number }> {
    if (resumeRunning || !hasArachnidCredentials()) {
        return { processed: 0 };
    }

    resumeRunning = true;
    let processed = 0;

    try {
        const pendingEggs = await db.select().from(egg).where(eq(egg.pendingScan, true));

        for (const row of pendingEggs) {
            try {
                let scanBytes: Buffer | null = null;
                let filename = "media";

                if (row.attachPath) {
                    const resolvedBytes = await readMediaFile(row.attachPath);
                    if (resolvedBytes) {
                        filename = mediaFilenameFromPath(row.attachPath) ?? "media";
                        scanBytes = resolvedBytes;
                    }
                } else if (row.attachLink) {
                    const fetched = await downloadUrlToBuffer(row.attachLink);
                    if (fetched) {
                        scanBytes = fetched.bytes;
                        filename = fetched.filename;
                    }
                }

                if (!scanBytes) {
                    await logDevError(
                        `ERROR: Could not resume CSAM scan for Egg #${row.id}: no media available`
                    );
                    continue;
                }

                await finishCsamScan(row.id, scanBytes, filename, {
                    expectedHash: row.attachHash,
                    expectedLink: row.attachLink,
                    guildId: row.originId,
                    actorId: row.creatorId,
                    isEdit: false
                });
                processed++;
            } catch (error) {
                await logDevError(
                    `ERROR: Could not resume CSAM scan for Egg #${row.id}: ${String(error)}`
                );
            }
        }
    } finally {
        resumeRunning = false;
    }

    return { processed };
}
