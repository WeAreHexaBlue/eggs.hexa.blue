import { and, count, eq, isNull, type SQL } from "drizzle-orm";

import { db } from "$lib/server/db";
import { duser, egg, eggboardEntry, guild, userCollectedEggs } from "$lib/server/db/bot-schema";
import {
    logDevError,
    postEggboardMessage,
    postGuildModLog,
    sendUserDm,
    toLogEggPayload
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
    MediaTooBigError,
    readMediaFile,
    removeCachedEggAudioLink,
    safeRemoveMedia,
    type MediaContentType
} from "$lib/server/media";
import { hasArachnidCredentials, scanCsam, type CsamScanResult } from "./scan-arachnid";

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

async function deleteEggForFailedScan(
    eggId: number,
    matchWhere: SQL | undefined
): Promise<{ id: number; attachPath: string | null } | null> {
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
    return deleted;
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
        const offenderId =
            opts.actorId ??
            eggRow?.pendingScanActorId ??
            eggRow?.creatorId ??
            opts.creatorId ??
            null;
        if (offenderId !== null) {
            await db.update(duser).set({ banned: true }).where(eq(duser.id, offenderId));
        }
        await logDevError(
            `CRITICAL: Harmful media rejected on Egg #${eggId} (uploader=${offenderId?.toString() ?? "unknown"}).`
        );

        await deleteEggForFailedScan(eggId, matchWhere);
        await notifyScanUploader(offenderId, eggRow?.originId ?? opts.originId ?? null, "illegal");
        return;
    }

    if (!eggRow || !eggRow.pendingScan) return;

    if (opts.expectedHash !== undefined && eggRow.attachHash !== opts.expectedHash) return;
    if (opts.expectedLink !== undefined && eggRow.attachLink !== opts.expectedLink) return;

    if (result.status === "too_big") {
        const deleted = await deleteEggForFailedScan(eggId, matchWhere);
        if (deleted) {
            const targetUserId = eggRow.pendingScanActorId ?? eggRow.creatorId;
            await notifyScanUploader(targetUserId, eggRow.originId, "too_big");
        }
        return;
    }

    const [clearedEgg] = await db
        .update(egg)
        .set({
            pendingScan: false,
            pendingScanActorId: null,
            pendingScanIsEdit: false
        })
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
            .where(
                and(eq(eggboardEntry.eggId, clearedEgg.id), isNull(eggboardEntry.boardMessageId))
            )
    ]);

    const guildsWithLog = logGuildRows.filter(
        (g): g is NonNullable<typeof g> => g !== null && g.logch !== null
    );
    if (guildsWithLog.length === 0 && pendingBoardEntries.length === 0) {
        return;
    }

    const [creatorRow, [collRow], battleStatsMap, originRow] = await Promise.all([
        clearedEgg.creatorId
            ? db
                  .select({ public: duser.public })
                  .from(duser)
                  .where(eq(duser.id, clearedEgg.creatorId))
                  .limit(1)
                  .then((rows) => rows[0])
            : Promise.resolve(undefined),
        db
            .select({ c: count() })
            .from(userCollectedEggs)
            .where(eq(userCollectedEggs.eggId, clearedEgg.id)),
        fetchEggBattleStats([clearedEgg.id]),
        clearedEgg.originId === null
            ? Promise.resolve(null)
            : (guildsWithLog.find((g) => g.id === clearedEgg.originId) ??
              (await db
                  .select()
                  .from(guild)
                  .where(eq(guild.id, clearedEgg.originId))
                  .limit(1)
                  .then((rows) => rows[0] ?? null)))
    ]);
    const battleStats = battleStatsMap.get(clearedEgg.id);
    const cachedEvents = await getCachedEvents();

    const logEggPayload = toLogEggPayload(clearedEgg, {
        creatorPublic: creatorRow?.public ?? true,
        originDescription: originRow?.description ?? null,
        originInvite: originRow?.invite ?? null,
        collectionsCount: Number(collRow?.c ?? 0),
        battleStats,
        event: matchEggEvent(
            { tags: clearedEgg.tags, created_at: clearedEgg.createdAt },
            cachedEvents
        )
    });

    const isEdit = opts.isEdit ?? eggRow.pendingScanIsEdit ?? false;
    const actorId = opts.actorId ?? eggRow.pendingScanActorId ?? clearedEgg.creatorId;

    for (const targetGuild of guildsWithLog) {
        const allowManageButtons =
            !isEdit || clearedEgg.originId === null || targetGuild.id === clearedEgg.originId;
        await postGuildModLog(
            { logch: targetGuild.logch, lang: targetGuild.lang },
            logEggPayload,
            actorId,
            Boolean(isEdit),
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

            if (boardMsgId === null) {
                await logDevError(
                    `ERROR: Failed to post Eggboard message for Egg #${clearedEgg.id} in guild ${boardGuildRow.id}; resetting entry for retry.`
                );
            }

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
    if (resumeRunning) {
        return { processed: 0 };
    }

    resumeRunning = true;
    let processed = 0;

    try {
        // Recover any Eggboard entries left stuck at the -1n posting sentinel from a crash.
        await db
            .update(eggboardEntry)
            .set({ boardMessageId: null })
            .where(eq(eggboardEntry.boardMessageId, -1n));

        if (!hasArachnidCredentials()) {
            return { processed: 0 };
        }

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
                    let fetched: Awaited<ReturnType<typeof downloadUrlToBuffer>> = null;
                    try {
                        fetched = await downloadUrlToBuffer(row.attachLink);
                    } catch (err) {
                        if (err instanceof MediaTooBigError) {
                            const matchWhere = and(
                                eq(egg.id, row.id),
                                eq(egg.pendingScan, true),
                                eq(egg.attachLink, row.attachLink)
                            );
                            const deleted = await deleteEggForFailedScan(row.id, matchWhere);
                            if (deleted) {
                                await notifyScanUploader(
                                    row.pendingScanActorId ?? row.creatorId,
                                    row.originId,
                                    "too_big"
                                );
                            }
                            processed++;
                            continue;
                        }
                        throw err;
                    }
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
                    actorId: row.pendingScanActorId ?? row.creatorId,
                    isEdit: row.pendingScanIsEdit,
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
