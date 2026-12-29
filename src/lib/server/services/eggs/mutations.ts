import { and, count, eq, isNull, or, sql, type SQL } from "drizzle-orm";

import { db } from "$lib/server/db";
import {
    egg,
    userCollectedEggs,
    userFavoriteEggs,
    userShowcaseEggs,
    type EggEmbedPreview,
    type Rating
} from "$lib/server/db/bot-schema";
import { ApiError } from "$lib/server/api/http";
import { postGuildModLog, toLogEggPayload } from "$lib/server/discord";
import {
    normalizeMediaCredit,
    resolveEditedAttachmentClear,
    truncateEggText
} from "$lib/server/egg-fields";
import { validateBotLanguageCode } from "$lib/server/language-validation";
import { langBase } from "$lib/server/languages";
import {
    detectMediaFormat,
    downloadUrlToBuffer,
    getContentType,
    MediaBusyError,
    MediaStorageError,
    MediaTooBigError,
    processAttachment,
    removeCachedEggAudioLink,
    resolveMediaUrl,
    safeRemoveMedia,
    UnsupportedMediaError,
    UPLOAD_LIMIT,
    type MediaContentType
} from "$lib/server/media";
import { fetchEmbedPreview } from "$lib/server/embed-preview";
import { csamScanNeeded, scheduleCsamScan } from "$lib/server/scan";
import { validateTagsStrict } from "$lib/server/tags";
import {
    channelRatingsFor,
    defaultChannelRatingFor,
    findGuildRow,
    getOrCreateGuildRow
} from "$lib/server/services/guilds";
import { getOrCreateUser } from "$lib/server/services/users";
import { parseChannelRatingsJson } from "$lib/server/guild-settings";
import { ensureEggEmbedPreview } from "./embed-preview";
import { getEggRowById, hydrateEggs, type SerializedEgg } from "./hydration";

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Shared transaction helper to remove an Egg from a user's collection and enforce
 * showcase/favorites ownership invariants (unpinning non-secret AND secret Eggs when
 * the user is not the creator, and unfavoriting secret Eggs when not the creator).
 */
export async function uncollectEggInTx(tx: DbTx, userId: bigint, eggId: number): Promise<boolean> {
    const deleted = await tx
        .delete(userCollectedEggs)
        .where(and(eq(userCollectedEggs.userId, userId), eq(userCollectedEggs.eggId, eggId)))
        .returning({ eggId: userCollectedEggs.eggId });

    if (deleted.length === 0) {
        return false;
    }

    const [meta] = await tx
        .select({ secret: egg.secret, creatorId: egg.creatorId })
        .from(egg)
        .where(eq(egg.id, eggId))
        .limit(1);

    if (meta && meta.creatorId !== userId) {
        await tx
            .delete(userShowcaseEggs)
            .where(and(eq(userShowcaseEggs.userId, userId), eq(userShowcaseEggs.eggId, eggId)));
        if (meta.secret) {
            await tx
                .delete(userFavoriteEggs)
                .where(and(eq(userFavoriteEggs.userId, userId), eq(userFavoriteEggs.eggId, eggId)));
        }
    }

    return true;
}

function mapMediaProcessingError(err: unknown): never {
    if (err instanceof ApiError) throw err;
    if (err instanceof MediaBusyError) {
        throw new ApiError(503, "media_busy", err.message);
    }
    if (err instanceof MediaTooBigError) {
        throw new ApiError(400, "too_big", "Attachment exceeds 20 MB limit.");
    }
    if (err instanceof UnsupportedMediaError) {
        throw new ApiError(400, "supported_only", "Unsupported media format.");
    }
    if (err instanceof MediaStorageError) {
        console.error("[media] Storage error during media processing:", err);
        throw new ApiError(500, "internal_error", "Media storage is currently unavailable.");
    }
    console.error("[media] Unexpected media processing error:", err);
    throw new ApiError(400, "convert_failed", "Failed to convert attachment.");
}

async function prepareEggMedia(opts: {
    file?: { bytes: Buffer; filename: string; mimeType?: string | null } | null;
    link?: string | null;
}): Promise<{
    attachPath: string | null;
    attachHash: string | null;
    attachLink: string | null;
    embedPreview: EggEmbedPreview | null;
    scanBytes: Buffer | null;
    scanFilename: string | null;
    scanContentType: MediaContentType | null;
    scanMimeType: string | null;
    needsScan: boolean;
}> {
    if (opts.file && opts.link) {
        throw new ApiError(400, "toomanyattach", "Cannot use both file and link.");
    }

    let attachPath: string | null = null;
    let attachHash: string | null = null;
    let attachLink: string | null = null;
    let embedPreview: EggEmbedPreview | null = null;
    let scanBytes: Buffer | null = null;
    let scanFilename: string | null = null;
    let scanContentType: MediaContentType | null = null;
    let scanMimeType: string | null = null;

    if (opts.file) {
        const contentType = getContentType(opts.file.filename, opts.file.mimeType);
        if (!opts.file.mimeType || !contentType) {
            throw new ApiError(400, "supported_only", "Unsupported media format.");
        }
        if (opts.file.bytes.byteLength > UPLOAD_LIMIT) {
            throw new ApiError(400, "too_big", "Attachment exceeds 20 MB limit.");
        }

        try {
            const processed = await processAttachment(
                opts.file.bytes,
                opts.file.filename,
                opts.file.mimeType
            );
            if (!processed) {
                throw new ApiError(400, "convert_failed", "Failed to convert attachment.");
            }
            attachPath = processed.attachPath;
            attachHash = processed.attachHash;

            if (processed.contentType === "audio" && processed.coverBytes) {
                // CSAM-scan extracted embedded album art (attached_pic) as an image.
                scanBytes = processed.coverBytes;
                scanContentType = "image";
                scanMimeType = "image/png";
                scanFilename = "cover.png";
            } else {
                scanBytes = opts.file.bytes;
                scanContentType = processed.contentType;
                scanMimeType = processed.detectedMime;
                scanFilename = `upload${processed.detectedExt}`;
            }
        } catch (err) {
            mapMediaProcessingError(err);
        }
    } else if (opts.link) {
        attachLink = await resolveMediaUrl(opts.link);
        if (!attachLink) {
            throw new ApiError(400, "invalid_url", "URL does not resolve to supported media.");
        }

        const linkKind = getContentType(attachLink);
        if (linkKind === "audio") {
            let downloaded: { bytes: Buffer; filename: string; mimeType: string | null } | null;
            try {
                downloaded = await downloadUrlToBuffer(attachLink, UPLOAD_LIMIT);
            } catch (err) {
                if (err instanceof MediaTooBigError) {
                    throw new ApiError(400, "too_big", "Attachment exceeds 20 MB limit.");
                }
                throw new ApiError(400, "could_not_scan", "Could not download URL media.");
            }
            if (!downloaded) {
                throw new ApiError(400, "could_not_scan", "Could not download URL media.");
            }

            try {
                const processed = await processAttachment(
                    downloaded.bytes,
                    downloaded.filename,
                    downloaded.mimeType ?? "audio/mpeg"
                );
                if (!processed) {
                    throw new ApiError(400, "convert_failed", "Failed to convert attachment.");
                }
                attachPath = processed.attachPath;
                attachHash = processed.attachHash;
                attachLink = null;
                if (processed.coverBytes) {
                    scanBytes = processed.coverBytes;
                    scanContentType = "image";
                    scanMimeType = "image/png";
                    scanFilename = "cover.png";
                }
            } catch (err) {
                mapMediaProcessingError(err);
            }
        } else if (linkKind === "image" || linkKind === "video") {
            let downloaded: { bytes: Buffer; filename: string; mimeType: string | null } | null;
            try {
                downloaded = await downloadUrlToBuffer(attachLink, UPLOAD_LIMIT);
            } catch (err) {
                if (err instanceof MediaTooBigError) {
                    throw new ApiError(400, "too_big", "Attachment exceeds 20 MB limit.");
                }
                throw new ApiError(400, "could_not_scan", "Could not download URL media.");
            }
            if (!downloaded) {
                throw new ApiError(400, "could_not_scan", "Could not download URL media.");
            }
            const detected = detectMediaFormat(downloaded.bytes);
            if (
                !detected ||
                (detected.contentType !== "image" && detected.contentType !== "video")
            ) {
                throw new ApiError(
                    400,
                    "supported_only",
                    "URL does not resolve to supported image or video media."
                );
            }
            scanBytes = downloaded.bytes;
            scanContentType = detected.contentType;
            scanMimeType = detected.mime;
            scanFilename = `media${detected.ext}`;
        } else {
            embedPreview = await fetchEmbedPreview(attachLink).catch(() => null);
        }
    }

    const needsScan = Boolean(
        scanBytes &&
        scanFilename &&
        scanContentType &&
        csamScanNeeded(scanFilename, scanMimeType, scanContentType)
    );
    return {
        attachPath,
        attachHash,
        attachLink,
        embedPreview,
        scanBytes,
        scanFilename,
        scanContentType,
        scanMimeType,
        needsScan
    };
}

async function findDuplicateEgg(
    executor: typeof db | DbTx,
    opts: {
        excludeId?: number;
        text: string | null;
        attachHash: string | null;
        attachLink: string | null;
    }
): Promise<number | null> {
    const checks: SQL[] = [];
    if (opts.attachHash) {
        checks.push(eq(egg.attachHash, opts.attachHash));
    }
    if (opts.attachLink) {
        checks.push(eq(egg.attachLink, opts.attachLink));
    }
    if (checks.length === 0 && opts.text !== null) {
        checks.push(and(eq(egg.text, opts.text), isNull(egg.attachHash), isNull(egg.attachLink))!);
    }
    if (checks.length === 0) return null;

    const combined = checks.length === 1 ? checks[0] : or(...checks)!;
    const where = opts.excludeId ? and(combined, sql`${egg.id} <> ${opts.excludeId}`) : combined;

    const [existing] = await executor.select({ id: egg.id }).from(egg).where(where).limit(1);
    return existing?.id ?? null;
}

export interface CreateEggInput {
    creatorId: bigint;
    originId: bigint;
    channelId?: bigint | null;
    isNsfw?: boolean;
    text?: string | null;
    file?: { bytes: Buffer; filename: string; mimeType?: string | null } | null;
    link?: string | null;
    mediaCredit?: string | null;
    rating?: Rating | null;
    secret?: boolean | null;
    eggboard?: boolean | null;
    lang?: string | null;
    tags?: string | readonly string[] | null;
}

export async function createEgg(input: CreateEggInput): Promise<{
    egg: SerializedEgg;
    creator_egg_count: number;
}> {
    const { startScan, ...result } = await createEggWithScanHandle(input);
    startScan?.();
    return result;
}

export async function createEggWithScanHandle(input: CreateEggInput): Promise<{
    egg: SerializedEgg;
    creator_egg_count: number;
    startScan?: () => void;
}> {
    const cleanText = truncateEggText(input.text);
    const cleanLink = input.link?.trim() || null;
    const cleanMediaCredit = normalizeMediaCredit(input.mediaCredit);

    if (cleanText === null && !input.file && !cleanLink) {
        throw new ApiError(400, "empty_create", "Cannot create an empty Egg.");
    }
    if (input.file && cleanLink) {
        throw new ApiError(400, "toomanyattach", "Cannot use both file and link.");
    }

    const guildRow = await getOrCreateGuildRow(input.originId);
    let rating = input.rating ?? null;
    if (!rating) {
        rating =
            defaultChannelRatingFor(
                parseChannelRatingsJson(guildRow.channelRatingsRaw),
                input.channelId
            ) ?? "SAFE";
    }

    const allowedRatings = channelRatingsFor(guildRow, Boolean(input.isNsfw));
    if (!allowedRatings.includes(rating)) {
        throw new ApiError(403, "rating_not_allowed", "Rating is not allowed in this channel.");
    }

    let finalLang = langBase(guildRow.lang);
    if (input.lang) {
        finalLang = await validateBotLanguageCode(input.lang, { guildRow });
    }

    const userRow = await getOrCreateUser(input.creatorId);
    if (userRow.banned) {
        throw new ApiError(403, "banned", "You are banned from creating Eggs.");
    }

    let validatedTags: string[] = [];
    if (input.tags !== undefined && input.tags !== null) {
        const tagCheck = validateTagsStrict(input.tags);
        if (!tagCheck.ok) {
            throw new ApiError(400, "invalid_tags", tagCheck.error);
        }
        validatedTags = tagCheck.tags;
    }

    const media = await prepareEggMedia({ file: input.file, link: cleanLink });
    let committed = false;

    try {
        const dupId = await findDuplicateEgg(db, {
            text: cleanText,
            attachHash: media.attachHash,
            attachLink: media.attachLink
        });
        if (dupId !== null) {
            safeRemoveMedia(media.attachPath);
            throw new ApiError(409, "duplicate", `Duplicate of Egg #${dupId}.`, {
                egg_id: dupId
            });
        }

        const nowIso = new Date().toISOString();
        const [created] = await db
            .insert(egg)
            .values({
                text: cleanText,
                attachPath: media.attachPath,
                attachHash: media.attachHash,
                attachLink: media.attachLink,
                mediaCredit: cleanMediaCredit,
                embedPreview: media.embedPreview,
                lang: finalLang,
                rating,
                secret: Boolean(input.secret),
                eggboard: Boolean(input.eggboard),
                pendingScan: media.needsScan,
                pendingScanActorId: media.needsScan ? input.creatorId : null,
                pendingScanIsEdit: false,
                tags: validatedTags,
                creatorId: input.creatorId,
                originId: input.originId,
                createdAt: nowIso,
                editedAt: nowIso
            })
            .returning();
        committed = true;

        const [[countRow], hydrated] = await Promise.all([
            db.select({ c: count() }).from(egg).where(eq(egg.creatorId, input.creatorId)),
            hydrateEggs([created])
        ]);

        const serialized = hydrated[0];
        let startScan: (() => void) | undefined;

        if (media.needsScan && media.scanBytes && media.scanFilename) {
            const scanBytes = media.scanBytes;
            const scanFilename = media.scanFilename;
            startScan = () =>
                scheduleCsamScan(created.id, scanBytes, scanFilename, {
                    expectedHash: created.attachHash,
                    expectedLink: created.attachLink,
                    guildId: input.originId,
                    actorId: input.creatorId,
                    creatorId: input.creatorId,
                    originId: input.originId,
                    isEdit: false,
                    contentType: media.scanContentType,
                    mimeType: media.scanMimeType
                });
        } else if (guildRow.logch) {
            void postGuildModLog(
                { logch: guildRow.logch, lang: guildRow.lang },
                toLogEggPayload(created, {
                    creatorPublic: serialized.creator_public,
                    originDescription: serialized.origin_description,
                    originInvite: serialized.origin_invite,
                    collectionsCount: serialized.collections_count,
                    battleStats: {
                        wins: serialized.battle_wins_count,
                        losses: serialized.battle_losses_count,
                        ties: serialized.battle_ties_count
                    },
                    event: serialized.event
                }),
                input.creatorId,
                false
            );
        }

        return {
            egg: serialized,
            creator_egg_count: Number(countRow?.c ?? 0),
            startScan
        };
    } catch (error) {
        if (!committed) safeRemoveMedia(media.attachPath);
        throw error;
    }
}

export interface EditEggInput {
    actorId: bigint;
    canManageOverride?: boolean;
    isGlobalMod?: boolean;
    bypassChannelRatingCheck?: boolean;
    notifyLog?: boolean;
    guildId?: bigint | null;
    isNsfw?: boolean;
    text?: string | null;
    hasText?: boolean;
    file?: { bytes: Buffer; filename: string; mimeType?: string | null } | null;
    link?: string | null;
    clearAttachment?: boolean;
    mediaCredit?: string | null;
    hasMediaCredit?: boolean;
    rating?: Rating | null;
    secret?: boolean | null;
    lang?: string | null;
    tags?: string | readonly string[] | null;
    hasTags?: boolean;
}

export async function editEgg(id: number, input: EditEggInput): Promise<SerializedEgg> {
    const hasLink = input.link !== undefined && input.link !== null && input.link.trim() !== "";
    const hasFile = Boolean(input.file);
    const requestedClearAttachment = Boolean(input.clearAttachment) && !hasFile && !hasLink;
    const hasText = Boolean(input.hasText || (input.text !== undefined && input.text !== null));
    const hasMediaCredit = Boolean(
        input.hasMediaCredit || (input.mediaCredit !== undefined && input.mediaCredit !== null)
    );
    const hasTags = Boolean(input.hasTags || (input.tags !== undefined && input.tags !== null));

    if (
        !hasText &&
        !hasFile &&
        !hasLink &&
        !requestedClearAttachment &&
        !hasMediaCredit &&
        !hasTags &&
        input.secret === undefined &&
        input.rating === undefined &&
        input.lang === undefined
    ) {
        throw new ApiError(400, "empty_edit", "You did not specify any edits.");
    }

    if (hasFile && hasLink) {
        throw new ApiError(400, "toomanyattach", "Cannot use both file and link.");
    }

    const guildRow = input.guildId ? await getOrCreateGuildRow(input.guildId) : null;

    if (input.rating !== undefined && input.rating !== null && !input.bypassChannelRatingCheck) {
        const allowed = channelRatingsFor(guildRow, Boolean(input.isNsfw));
        if (!allowed.includes(input.rating)) {
            throw new ApiError(403, "rating_not_allowed", "Rating is not allowed in this channel.");
        }
    }

    let finalLang: string | undefined;
    if (input.lang !== undefined && input.lang !== null && input.lang !== "") {
        finalLang = await validateBotLanguageCode(input.lang, {
            guildRow,
            enforceGuildLang: !input.isGlobalMod
        });
    }

    const userRow = await getOrCreateUser(input.actorId);
    if (userRow.banned && !input.isGlobalMod) {
        throw new ApiError(403, "banned", "You are banned from editing Eggs.");
    }

    let validatedTags: string[] | undefined;
    if (hasTags) {
        const tagCheck = validateTagsStrict(input.tags);
        if (!tagCheck.ok) {
            throw new ApiError(400, "invalid_tags", tagCheck.error);
        }
        validatedTags = tagCheck.tags;
    }

    // Preliminary existence/auth check before slow media downloads/FFmpeg.
    const preflight = await getEggRowById(id);
    if (!preflight) {
        throw new ApiError(404, "not_found", `Egg #${id} does not exist.`, { egg_id: id });
    }
    if (!input.canManageOverride && preflight.creatorId !== input.actorId) {
        if (preflight.secret || preflight.pendingScan) {
            throw new ApiError(404, "not_found", `Egg #${id} does not exist.`, { egg_id: id });
        }
        throw new ApiError(403, "cannot", "You don't have permission to manage this Egg.");
    }

    const cleanLink = hasLink ? input.link!.trim() : null;
    const media =
        hasFile || hasLink ? await prepareEggMedia({ file: input.file, link: cleanLink }) : null;

    let committed = false;
    try {
        const txResult = await db.transaction(async (tx) => {
            const [existing] = await tx
                .select()
                .from(egg)
                .where(eq(egg.id, id))
                .limit(1)
                .for("update");
            if (!existing) {
                throw new ApiError(404, "not_found", `Egg #${id} does not exist.`, { egg_id: id });
            }
            if (!input.canManageOverride && existing.creatorId !== input.actorId) {
                if (existing.secret || existing.pendingScan) {
                    throw new ApiError(404, "not_found", `Egg #${id} does not exist.`, {
                        egg_id: id
                    });
                }
                throw new ApiError(403, "cannot", "You don't have permission to manage this Egg.");
            }

            const clearAttachment = resolveEditedAttachmentClear({
                requestedClear: requestedClearAttachment,
                hasFile,
                hasLink,
                existingAttachPath: existing.attachPath,
                existingAttachLink: existing.attachLink
            });

            if (
                !hasText &&
                !hasFile &&
                !hasLink &&
                !clearAttachment &&
                !hasMediaCredit &&
                !hasTags &&
                input.secret === undefined &&
                input.rating === undefined &&
                input.lang === undefined
            ) {
                throw new ApiError(400, "empty_edit", "You did not specify any edits.");
            }

            const nextText = hasText ? truncateEggText(input.text) : existing.text;
            const nextMediaCredit = hasMediaCredit
                ? normalizeMediaCredit(input.mediaCredit)
                : existing.mediaCredit;
            const nextAttachPath = clearAttachment
                ? null
                : media
                  ? media.attachPath
                  : existing.attachPath;
            const nextAttachHash = clearAttachment
                ? null
                : media
                  ? media.attachHash
                  : existing.attachHash;
            const nextAttachLink = clearAttachment
                ? null
                : media
                  ? media.attachLink
                  : existing.attachLink;
            const nextEmbedPreview = clearAttachment
                ? null
                : media
                  ? media.embedPreview
                  : existing.embedPreview;
            const nextPendingScan = clearAttachment
                ? false
                : media
                  ? media.needsScan
                  : existing.pendingScan;
            const nextPendingScanActorId = media?.needsScan
                ? input.actorId
                : clearAttachment
                  ? null
                  : existing.pendingScanActorId;
            const nextPendingScanIsEdit = media?.needsScan
                ? true
                : clearAttachment
                  ? false
                  : existing.pendingScanIsEdit;

            if (nextText === null && !nextAttachPath && !nextAttachLink) {
                throw new ApiError(400, "empty_create", "An Egg cannot become completely empty.");
            }

            const dupId = await findDuplicateEgg(tx, {
                excludeId: id,
                text: nextText,
                attachHash: nextAttachHash,
                attachLink: nextAttachLink
            });
            if (dupId !== null) {
                throw new ApiError(409, "duplicate", `Duplicate of Egg #${dupId}.`, {
                    egg_id: dupId
                });
            }

            const [updated] = await tx
                .update(egg)
                .set({
                    text: nextText,
                    attachPath: nextAttachPath,
                    attachHash: nextAttachHash,
                    attachLink: nextAttachLink,
                    mediaCredit: nextMediaCredit,
                    embedPreview: nextEmbedPreview,
                    pendingScan: nextPendingScan,
                    pendingScanActorId: nextPendingScanActorId,
                    pendingScanIsEdit: nextPendingScanIsEdit,
                    rating: input.rating ?? existing.rating,
                    secret:
                        input.secret !== undefined && input.secret !== null
                            ? input.secret
                            : existing.secret,
                    lang: finalLang ?? existing.lang,
                    tags: validatedTags ?? existing.tags ?? [],
                    editedAt: new Date().toISOString()
                })
                .where(eq(egg.id, id))
                .returning();

            return { updated, oldAttachPath: existing.attachPath, clearAttachment };
        });

        committed = true;
        const { updated, oldAttachPath, clearAttachment } = txResult;

        if ((media || clearAttachment) && oldAttachPath && oldAttachPath !== updated.attachPath) {
            safeRemoveMedia(oldAttachPath);
        }
        if (media || clearAttachment) {
            removeCachedEggAudioLink(id);
        }

        const enriched = await ensureEggEmbedPreview(updated);
        const [serialized] = await hydrateEggs([enriched]);

        const logGuildIds = new Set<bigint>();
        if (input.notifyLog !== false) {
            if (updated.originId !== null) logGuildIds.add(updated.originId);
            if (input.guildId) logGuildIds.add(input.guildId);
        }

        if (media?.needsScan && media.scanBytes && media.scanFilename) {
            const ids = [...logGuildIds];
            scheduleCsamScan(updated.id, media.scanBytes, media.scanFilename, {
                expectedHash: updated.attachHash,
                expectedLink: updated.attachLink,
                guildId: ids[0] ?? null,
                extraLogGuildId: ids[1] ?? null,
                actorId: input.actorId,
                creatorId: updated.creatorId,
                originId: updated.originId,
                isEdit: true,
                contentType: media.scanContentType,
                mimeType: media.scanMimeType
            });
        } else if (!updated.pendingScan && logGuildIds.size > 0) {
            const logEggPayload = toLogEggPayload(updated, {
                creatorPublic: serialized.creator_public,
                originDescription: serialized.origin_description,
                originInvite: serialized.origin_invite,
                collectionsCount: serialized.collections_count,
                battleStats: {
                    wins: serialized.battle_wins_count,
                    losses: serialized.battle_losses_count,
                    ties: serialized.battle_ties_count
                },
                event: serialized.event
            });

            for (const targetGid of logGuildIds) {
                const logGuildRow =
                    guildRow?.id === targetGid ? guildRow : await findGuildRow(targetGid);
                if (!logGuildRow?.logch) continue;
                const allowManageButtons =
                    updated.originId === null || targetGid === updated.originId;
                void postGuildModLog(
                    { logch: logGuildRow.logch, lang: logGuildRow.lang },
                    logEggPayload,
                    input.actorId,
                    true,
                    { allowManageButtons }
                );
            }
        }

        return serialized;
    } catch (error) {
        if (!committed && media) safeRemoveMedia(media.attachPath);
        throw error;
    }
}

export async function deleteEggById(id: number): Promise<boolean> {
    const [deleted] = await db
        .delete(egg)
        .where(eq(egg.id, id))
        .returning({ attachPath: egg.attachPath });
    if (!deleted) return false;

    safeRemoveMedia(deleted.attachPath);
    removeCachedEggAudioLink(id);
    return true;
}
