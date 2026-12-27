import { randomUUID } from "node:crypto";
import { unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, count, eq, isNull, type SQL } from "drizzle-orm";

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
import { matchEggEvent } from "$lib/server/events";
import { getGuildBoostSummary } from "$lib/server/services/boosts";
import { getCachedEvents } from "$lib/server/services/event-cache";
import { fetchEggBattleStats } from "$lib/server/services/egg-battle-stats";
import {
    detectMediaFormat,
    downloadUrlToBuffer,
    getContentType,
    mediaFilenameFromPath,
    mimeForFilename,
    readMediaFile,
    removeCachedEggAudioLink,
    runMediaCommand,
    safeRemoveMedia,
    UPLOAD_LIMIT,
    type MediaContentType
} from "$lib/server/media";
import { shouldScanMediaForCsam } from "$lib/server/media-files";
import { pdqHash256FromRgb } from "$lib/server/pdq";

const HARMFUL_CLASSIFICATIONS = new Set(["csam", "harmful-abusive-material"]);
const VIDEO_FRAME_BYTES = 256 * 256 * 3;
const MAX_VIDEO_FRAME_STDOUT_BYTES = 30 * VIDEO_FRAME_BYTES + 1024;

export function hasArachnidCredentials(): boolean {
    return Boolean(env.ARACHNID_USER?.trim() && env.ARACHNID_PASSWORD?.trim());
}

export function csamScanNeeded(
    filename: string | null | undefined,
    mimeType?: string | null,
    contentType?: MediaContentType | null
): boolean {
    if (!hasArachnidCredentials()) return false;
    return shouldScanMediaForCsam(filename, mimeType, contentType);
}

async function extractVideoRawFrames(tmpPath: string): Promise<Buffer> {
    try {
        const { code, stdout, stderr } = await runMediaCommand(
            "ffmpeg",
            [
                "-nostdin",
                "-v",
                "error",
                "-protocol_whitelist",
                "file,pipe",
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
            60_000,
            { maxStdoutBytes: MAX_VIDEO_FRAME_STDOUT_BYTES }
        );
        if (code !== 0) {
            const msg = stderr.toString("utf8").trim();
            if (msg) await logDevError(`ERROR: FFmpeg extraction failed: ${msg}`);
            return Buffer.alloc(0);
        }
        return stdout;
    } catch {
        return Buffer.alloc(0);
    }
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

export type CsamScanResult = { status: "clean" | "harmful" | "too_big" | "error" };

async function runCsamRequest(
    endpoint: string,
    authHeader: string,
    label: string,
    getClassifications: (payload: Record<string, unknown>) => string[],
    opts: { timeoutMs: number; body: BodyInit; headers: Record<string, string> }
): Promise<CsamScanResult> {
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
                    return { status: "harmful" };
                }
            }
            return { status: "clean" };
        }

        await logDevError(
            `ERROR: Arachnid Shield ${label} Error: HTTP ${res.status} ${await res.text()}`
        );
        return { status: "error" };
    } catch (error) {
        await logDevError(`ERROR: Arachnid Shield connection error: ${String(error)}`);
        return { status: "error" };
    } finally {
        clearTimeout(timer);
    }
}

export async function scanCsam(
    scanBytes: Buffer,
    filename: string,
    opts?: { contentType?: MediaContentType | null; mimeType?: string | null }
): Promise<CsamScanResult> {
    const detected = detectMediaFormat(scanBytes);
    let contentType =
        opts?.contentType ?? detected?.contentType ?? getContentType(filename, opts?.mimeType);

    if (contentType === "audio" && detected?.contentType === "image") {
        contentType = "image";
    }

    if (!contentType) {
        await logDevError(
            "ERROR: Could not determine media content type for CSAM scan; failing closed."
        );
        return { status: "error" };
    }

    if (
        (contentType === "audio" || contentType === "video") &&
        scanBytes.byteLength > UPLOAD_LIMIT
    ) {
        const mb = (scanBytes.byteLength / 1024 / 1024).toFixed(1);
        await logDevError(
            `ERROR: Rejected upload: media size ${mb}MB exceeds limit of ${Math.floor(UPLOAD_LIMIT / 1024 / 1024)}MB`
        );
        return { status: "too_big" };
    }

    if (contentType === "audio") {
        return { status: "clean" };
    }

    const user = env.ARACHNID_USER?.trim();
    const password = env.ARACHNID_PASSWORD?.trim();
    if (!user || !password) {
        await logDevError("[Warning] Arachnid Shield credentials missing. Skipping CSAM scan.");
        return { status: "clean" };
    }

    const authHeader = `Basic ${Buffer.from(`${user}:${password}`, "utf8").toString("base64")}`;

    if (contentType === "video") {
        const hashes = await extractVideoPdqHashes(scanBytes);
        if (hashes.length === 0) {
            await logDevError(
                "ERROR: Could not extract frame hashes from video; failing scan closed."
            );
            return { status: "error" };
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

    const imageContentType =
        detected?.mime ??
        (opts?.mimeType && getContentType("x", opts.mimeType) === "image"
            ? opts.mimeType.split(";", 1)[0].trim().toLowerCase()
            : mimeForFilename(filename));

    return runCsamRequest(
        "https://shield.projectarachnid.com/v1/media",
        authHeader,
        "Media",
        (data) => [typeof data.classification === "string" ? data.classification : ""],
        {
            timeoutMs: 20_000,
            body: Uint8Array.from(scanBytes),
            headers: { "Content-Type": imageContentType }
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
    extraLogGuildId?: bigint | null;
    actorId?: bigint | null;
    creatorId?: bigint | null;
    originId?: bigint | null;
    isEdit?: boolean;
    contentType?: MediaContentType | null;
    mimeType?: string | null;
}

function buildScanMatchConditions(eggId: number, opts: ScanFinishOptions): SQL[] {
    const conditions: SQL[] = [eq(egg.id, eggId), eq(egg.pendingScan, true)];
    if (opts.expectedHash !== undefined) {
        conditions.push(
            opts.expectedHash === null
                ? isNull(egg.attachHash)
                : eq(egg.attachHash, opts.expectedHash)
        );
    }
    if (opts.expectedLink !== undefined) {
        conditions.push(
            opts.expectedLink === null
                ? isNull(egg.attachLink)
                : eq(egg.attachLink, opts.expectedLink)
        );
    }
    return conditions;
}

export async function finishCsamScan(
    eggId: number,
    scanBytes: Buffer,
    filename: string,
    opts: ScanFinishOptions = {}
): Promise<void> {
    let result: CsamScanResult;
    try {
        result = await scanCsam(scanBytes, filename, {
            contentType: opts.contentType,
            mimeType: opts.mimeType
        });
    } catch (error) {
        await logDevError(`ERROR: Background CSAM scan failed for Egg #${eggId}: ${String(error)}`);
        return;
    }

    if (result.status === "error") {
        await logDevError(
            `WARN: CSAM scan inconclusive for Egg #${eggId}; leaving pending_scan=true for retry.`
        );
        return;
    }

    const [eggRow] = await db.select().from(egg).where(eq(egg.id, eggId)).limit(1);
    const matchWhere = and(...buildScanMatchConditions(eggId, opts));

    if (result.status === "harmful") {
        const offenderId = opts.actorId ?? eggRow?.creatorId ?? opts.creatorId ?? null;
        if (offenderId !== null) {
            await db.update(duser).set({ banned: true }).where(eq(duser.id, offenderId));
        }
        await logDevError(
            `CRITICAL: Harmful media rejected on Egg #${eggId} (uploader=${offenderId?.toString() ?? "unknown"}).`
        );

        const deleted = await db.transaction(async (tx) => {
            const [locked] = await tx
                .select({ id: egg.id, attachPath: egg.attachPath })
                .from(egg)
                .where(matchWhere)
                .limit(1)
                .for("update");
            if (!locked) return null;
            await tx.delete(eggboardEntry).where(eq(eggboardEntry.eggId, eggId));
            await tx.delete(egg).where(eq(egg.id, eggId));
            return locked;
        });

        if (deleted) {
            safeRemoveMedia(deleted.attachPath);
            removeCachedEggAudioLink(eggId);
        }

        await notifyScanUploader(offenderId, eggRow?.originId ?? opts.originId ?? null, "illegal");
        return;
    }

    if (!eggRow || !eggRow.pendingScan) return;

    if (opts.expectedHash !== undefined && eggRow.attachHash !== opts.expectedHash) return;
    if (opts.expectedLink !== undefined && eggRow.attachLink !== opts.expectedLink) return;

    if (result.status === "too_big") {
        const deleted = await db.transaction(async (tx) => {
            const [locked] = await tx
                .select({ id: egg.id, attachPath: egg.attachPath })
                .from(egg)
                .where(matchWhere)
                .limit(1)
                .for("update");
            if (!locked) return null;
            await tx.delete(eggboardEntry).where(eq(eggboardEntry.eggId, eggId));
            await tx.delete(egg).where(eq(egg.id, eggId));
            return locked;
        });

        if (deleted) {
            safeRemoveMedia(deleted.attachPath);
            removeCachedEggAudioLink(eggId);
            await notifyScanUploader(eggRow.creatorId, eggRow.originId, "too_big");
        }
        return;
    }

    const [clearedEgg] = await db
        .update(egg)
        .set({ pendingScan: false })
        .where(matchWhere)
        .returning();
    if (!clearedEgg) return;

    const logGuildIds = new Set<bigint>();
    if (opts.guildId) logGuildIds.add(opts.guildId);
    if (opts.extraLogGuildId) logGuildIds.add(opts.extraLogGuildId);

    const [logGuildRows, pendingBoardEntries] = await Promise.all([
        logGuildIds.size > 0
            ? Promise.all(
                  [...logGuildIds].map((gid) =>
                      db
                          .select()
                          .from(guild)
                          .where(eq(guild.id, gid))
                          .limit(1)
                          .then((rows) => rows[0] ?? null)
                  )
              )
            : Promise.resolve([]),
        db
            .select()
            .from(eggboardEntry)
            .where(and(eq(eggboardEntry.eggId, eggRow.id), isNull(eggboardEntry.boardMessageId)))
    ]);

    const guildsWithLog = logGuildRows.filter(
        (g): g is NonNullable<typeof g> => g !== null && g.logch !== null
    );
    if (guildsWithLog.length === 0 && pendingBoardEntries.length === 0) {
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
            : (guildsWithLog.find((g) => g.id === eggRow.originId) ??
              (await db
                  .select()
                  .from(guild)
                  .where(eq(guild.id, eggRow.originId))
                  .limit(1)
                  .then((rows) => rows[0] ?? null)))
    ]);
    const battleStats = battleStatsMap.get(eggRow.id);
    const cachedEvents = await getCachedEvents();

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
        event: matchEggEvent({ tags: eggRow.tags, created_at: eggRow.createdAt }, cachedEvents),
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

    for (const targetGuild of guildsWithLog) {
        const allowManageButtons =
            !opts.isEdit || eggRow.originId === null || targetGuild.id === eggRow.originId;
        await postGuildModLog(
            { logch: targetGuild.logch, lang: targetGuild.lang },
            logEggPayload,
            opts.actorId ?? eggRow.creatorId,
            Boolean(opts.isEdit),
            { allowManageButtons }
        );
    }

    for (const entry of pendingBoardEntries) {
        const boardGuildRow =
            guildsWithLog.find((g) => g.id === entry.guildId) ??
            (await db
                .select()
                .from(guild)
                .where(eq(guild.id, entry.guildId))
                .limit(1)
                .then((rows) => rows[0] ?? null));

        if (!boardGuildRow?.eggboardChannelId) {
            await db.delete(eggboardEntry).where(eq(eggboardEntry.id, entry.id));
            continue;
        }

        // Claim the entry before posting to avoid duplicate board messages on races.
        const [claimed] = await db
            .update(eggboardEntry)
            .set({ boardMessageId: -1n })
            .where(and(eq(eggboardEntry.id, entry.id), isNull(eggboardEntry.boardMessageId)))
            .returning();
        if (!claimed) continue;

        const boostSummary = await getGuildBoostSummary(boardGuildRow.id);
        try {
            const boardMsgId = await postEggboardMessage({
                guildId: boardGuildRow.id,
                guildLang: boardGuildRow.lang,
                viewJoinButton: boardGuildRow.viewJoinButton,
                boardChannelId: boardGuildRow.eggboardChannelId,
                sourceChannelId: entry.sourceChannelId,
                sourceMessageId: entry.sourceMessageId,
                reactionCount: entry.reactionCount,
                emoji: boostSummary.effective_eggboard_emoji,
                egg: logEggPayload
            });

            await db
                .update(eggboardEntry)
                .set({
                    boardChannelId: boardGuildRow.eggboardChannelId,
                    boardMessageId: boardMsgId
                })
                .where(eq(eggboardEntry.id, entry.id));
        } catch (err) {
            await db
                .update(eggboardEntry)
                .set({ boardMessageId: null })
                .where(and(eq(eggboardEntry.id, entry.id), eq(eggboardEntry.boardMessageId, -1n)));
            throw err;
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
                let scanContentType: MediaContentType | null = null;
                let scanMimeType: string | null = null;

                if (row.attachPath) {
                    const resolvedBytes = await readMediaFile(row.attachPath);
                    if (resolvedBytes) {
                        filename = mediaFilenameFromPath(row.attachPath) ?? "media";
                        scanBytes = resolvedBytes;
                        scanContentType = getContentType(filename);
                    }
                } else if (row.attachLink) {
                    const declaredKind = getContentType(row.attachLink);
                    const fetched = await downloadUrlToBuffer(row.attachLink);
                    if (fetched) {
                        const detected = detectMediaFormat(fetched.bytes);
                        scanBytes = fetched.bytes;
                        scanContentType =
                            declaredKind === "image" || declaredKind === "video"
                                ? declaredKind
                                : (detected?.contentType ??
                                  getContentType(fetched.filename, fetched.mimeType));
                        scanMimeType = detected?.mime ?? fetched.mimeType;
                        filename = detected ? `media${detected.ext}` : fetched.filename;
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
                    isEdit: false,
                    contentType: scanContentType,
                    mimeType: scanMimeType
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
