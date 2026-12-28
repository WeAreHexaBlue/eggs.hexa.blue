import { and, eq } from "drizzle-orm";

import { db } from "$lib/server/db";
import { egg, eggboardEntry } from "$lib/server/db/bot-schema";
import { ApiError } from "$lib/server/api/http";
import {
    checkEggboardEligibility,
    normalizeEggboardThreshold,
    resolveEggboardRating,
    shouldPromoteEggboardSecret
} from "$lib/server/eggboard";
import { normalizeRatings, parseChannelRatingsJson } from "$lib/server/guild-settings";
import {
    createEggWithScanHandle,
    deleteEggById,
    getEggRowById,
    getHydratedEggById,
    type SerializedEgg
} from "$lib/server/services/eggs";
import { findGuildRow, getOrCreateGuildRow } from "$lib/server/services/guilds";
import { checkEggboardSecretMilestone } from "$lib/server/services/notifications";
import { getOrCreateUser } from "$lib/server/services/users";

export type EggboardEntryRow = typeof eggboardEntry.$inferSelect;

export interface SerializedEggboardEntry {
    id: string;
    guild_id: string;
    source_channel_id: string;
    source_message_id: string;
    board_channel_id: string;
    board_message_id: string | null;
    egg_id: number | null;
    reaction_count: number;
    created_at: string;
}

export function serializeEggboardEntry(row: EggboardEntryRow): SerializedEggboardEntry {
    return {
        id: row.id.toString(),
        guild_id: row.guildId.toString(),
        source_channel_id: row.sourceChannelId.toString(),
        source_message_id: row.sourceMessageId.toString(),
        board_channel_id: row.boardChannelId.toString(),
        board_message_id:
            row.boardMessageId !== null && row.boardMessageId !== -1n
                ? row.boardMessageId.toString()
                : null,
        egg_id: row.eggId,
        reaction_count: row.reactionCount,
        created_at: row.createdAt
    };
}

async function promoteEggboardSecretIfEligible(opts: {
    eggId: number;
    guildId: bigint;
    reactionCount: number;
    threshold: number;
    secretEnabled: boolean;
}): Promise<boolean> {
    if (!shouldPromoteEggboardSecret(opts.reactionCount, opts.threshold, opts.secretEnabled)) {
        return false;
    }
    const promoted = await db
        .update(egg)
        .set({ secret: true })
        .where(
            and(
                eq(egg.id, opts.eggId),
                eq(egg.secret, false),
                eq(egg.eggboard, true),
                eq(egg.originId, opts.guildId)
            )
        )
        .returning({ id: egg.id });
    if (promoted.length > 0) {
        void checkEggboardSecretMilestone(opts.eggId);
        return true;
    }
    return false;
}

export async function getEggboardEntry(
    guildId: bigint,
    sourceMessageId: bigint
): Promise<{ entry: SerializedEggboardEntry; egg: SerializedEgg | null } | null> {
    const [row] = await db
        .select()
        .from(eggboardEntry)
        .where(
            and(
                eq(eggboardEntry.guildId, guildId),
                eq(eggboardEntry.sourceMessageId, sourceMessageId)
            )
        )
        .limit(1);

    if (!row) return null;

    const hydratedEgg =
        row.eggId !== null ? await getHydratedEggById(row.eggId, { skipPreview: true }) : null;

    return {
        entry: serializeEggboardEntry(row),
        egg: hydratedEgg
    };
}

const LINK_FALLBACK_CODES = new Set([
    "invalid_url",
    "could_not_scan",
    "too_big",
    "supported_only",
    "convert_failed"
]);

const FILE_FALLBACK_CODES = new Set(["supported_only", "too_big", "convert_failed"]);

export interface RecordEggboardInput {
    guildId: bigint;
    sourceChannelId: bigint;
    parentChannelId?: bigint | null;
    sourceMessageId: bigint;
    boardChannelId: bigint;
    sourceIsNsfw: boolean;
    boardIsNsfw: boolean;
    creatorId: bigint;
    reactionCount: number;
    rawText?: string | null;
    strippedText?: string | null;
    link?: string | null;
    file?: { bytes: Buffer; filename: string; mimeType?: string | null } | null;
}

export async function recordEggboardMessage(opts: RecordEggboardInput): Promise<{
    created: boolean;
    entry: SerializedEggboardEntry;
    egg: SerializedEgg | null;
}> {
    const guildRow = await getOrCreateGuildRow(opts.guildId);
    const eligibility = checkEggboardEligibility({
        eggboardChannelId: guildRow.eggboardChannelId,
        sourceChannelId: opts.sourceChannelId,
        authorIsBot: false,
        authorIsWebhook: false,
        sourceIsNsfw: opts.sourceIsNsfw,
        boardIsNsfw: opts.boardIsNsfw,
        alreadyRecorded: false,
        reactionCount: opts.reactionCount,
        threshold: 0
    });
    if (!eligibility.eligible) {
        if (eligibility.reason === "disabled") {
            throw new ApiError(400, "eggboard_disabled", "Eggboard is not enabled in this server.");
        }
        if (eligibility.reason === "same_channel") {
            throw new ApiError(
                400,
                "same_channel",
                "Cannot Eggboard messages from the Eggboard itself."
            );
        }
        if (eligibility.reason === "nsfw_to_sfw_board") {
            throw new ApiError(
                403,
                "nsfw_to_sfw_board",
                "Cannot post NSFW messages to an SFW Eggboard channel."
            );
        }
    }

    const threshold = normalizeEggboardThreshold(guildRow.eggboardThreshold);
    const shouldBeSecret = shouldPromoteEggboardSecret(
        opts.reactionCount,
        threshold,
        guildRow.eggboardSecretEnabled
    );

    const existing = await getEggboardEntry(opts.guildId, opts.sourceMessageId);
    if (existing) {
        if (existing.entry.reaction_count !== opts.reactionCount) {
            const [updated] = await db
                .update(eggboardEntry)
                .set({ reactionCount: opts.reactionCount })
                .where(
                    and(
                        eq(eggboardEntry.guildId, opts.guildId),
                        eq(eggboardEntry.sourceMessageId, opts.sourceMessageId)
                    )
                )
                .returning();
            if (updated) {
                existing.entry = serializeEggboardEntry(updated);
            }
        }
        if (existing.egg && !existing.egg.secret && existing.egg.eggboard) {
            const promoted = await promoteEggboardSecretIfEligible({
                eggId: existing.egg.id,
                guildId: opts.guildId,
                reactionCount: opts.reactionCount,
                threshold,
                secretEnabled: guildRow.eggboardSecretEnabled
            });
            if (promoted) {
                existing.egg = (await getHydratedEggById(existing.egg.id, {
                    skipPreview: true
                })) ?? {
                    ...existing.egg,
                    secret: true
                };
            }
        }
        return { created: false, entry: existing.entry, egg: existing.egg };
    }

    const rated = resolveEggboardRating({
        channelRatings: parseChannelRatingsJson(guildRow.channelRatingsRaw),
        sourceChannelId: opts.sourceChannelId.toString(),
        parentChannelId: opts.parentChannelId?.toString() ?? null,
        sourceIsNsfw: opts.sourceIsNsfw,
        boardIsNsfw: opts.boardIsNsfw,
        guildRatings: normalizeRatings(guildRow.ratings)
    });
    if (!rated.ok) {
        throw new ApiError(
            403,
            rated.reason,
            rated.reason === "nsfw_to_sfw_board"
                ? "Cannot post NSFW messages to an SFW Eggboard channel."
                : "Message rating is not allowed in the source or Eggboard channel."
        );
    }

    const userRow = await getOrCreateUser(opts.creatorId);
    if (userRow.banned) {
        throw new ApiError(403, "banned", "Author is banned from creating Eggs.");
    }

    const cleanRawText = opts.rawText?.trim() || null;
    const cleanStrippedText = opts.strippedText?.trim() || null;
    const cleanLink = opts.link?.trim() || null;

    let targetEgg: SerializedEgg;
    let startScan: (() => void) | undefined;
    let reusedExisting = false;

    const createOrReuse = async (attempt: {
        text: string | null;
        file: typeof opts.file;
        link: string | null;
    }): Promise<void> => {
        try {
            const created = await createEggWithScanHandle({
                creatorId: opts.creatorId,
                originId: opts.guildId,
                channelId: opts.sourceChannelId,
                isNsfw: opts.sourceIsNsfw,
                text: attempt.text,
                file: attempt.file,
                link: attempt.link,
                rating: rated.rating,
                secret: shouldBeSecret,
                eggboard: true
            });
            targetEgg = created.egg;
            startScan = created.startScan;
        } catch (err) {
            if (
                err instanceof ApiError &&
                err.code === "duplicate" &&
                typeof err.extra?.egg_id === "number"
            ) {
                const dupId = err.extra.egg_id;
                const existingRow = await getEggRowById(dupId);
                if (!existingRow) throw err;
                if (existingRow.secret) {
                    throw new ApiError(
                        409,
                        "duplicate_secret",
                        "Cannot post a secret Egg to the Eggboard."
                    );
                }

                if (
                    existingRow.originId === opts.guildId &&
                    existingRow.creatorId === opts.creatorId
                ) {
                    const patchFields: { eggboard?: boolean; secret?: boolean } = {};
                    if (!existingRow.eggboard) patchFields.eggboard = true;
                    if (shouldBeSecret && !existingRow.secret) patchFields.secret = true;
                    if (patchFields.eggboard !== undefined || patchFields.secret !== undefined) {
                        await db.update(egg).set(patchFields).where(eq(egg.id, existingRow.id));
                        if (patchFields.secret) {
                            void checkEggboardSecretMilestone(existingRow.id);
                        }
                    }
                }

                const hydrated = await getHydratedEggById(existingRow.id);
                if (!hydrated) throw err;

                targetEgg = hydrated;
                reusedExisting = true;
                return;
            }
            throw err;
        }
    };

    try {
        await createOrReuse({
            text: cleanStrippedText,
            file: opts.file ?? null,
            link: cleanLink
        });
    } catch (err) {
        const canFallbackLink =
            Boolean(cleanLink && !opts.file && cleanRawText) &&
            err instanceof ApiError &&
            LINK_FALLBACK_CODES.has(err.code);
        const canFallbackFile =
            Boolean(opts.file && cleanRawText) &&
            err instanceof ApiError &&
            FILE_FALLBACK_CODES.has(err.code);

        if (canFallbackLink || canFallbackFile) {
            await createOrReuse({
                text: cleanRawText,
                file: null,
                link: null
            });
        } else {
            throw err;
        }
    }

    let inserted: EggboardEntryRow | undefined;
    try {
        [inserted] = await db
            .insert(eggboardEntry)
            .values({
                guildId: opts.guildId,
                sourceChannelId: opts.sourceChannelId,
                sourceMessageId: opts.sourceMessageId,
                boardChannelId: opts.boardChannelId,
                boardMessageId: null,
                eggId: targetEgg!.id,
                reactionCount: opts.reactionCount,
                createdAt: new Date().toISOString()
            })
            .onConflictDoNothing({
                target: [eggboardEntry.guildId, eggboardEntry.sourceMessageId]
            })
            .returning();
    } catch (err) {
        if (!reusedExisting) {
            await deleteEggById(targetEgg!.id).catch(() => undefined);
        }
        throw err;
    }

    if (!inserted) {
        const winner = await getEggboardEntry(opts.guildId, opts.sourceMessageId);
        if (!reusedExisting && winner?.egg?.id !== targetEgg!.id) {
            await deleteEggById(targetEgg!.id);
        }
        if (!winner) {
            throw new ApiError(500, "internal_error", "Eggboard entry vanished after conflict.");
        }
        return { created: false, entry: winner.entry, egg: winner.egg };
    }

    if (reusedExisting && targetEgg!.pending_scan) {
        // Re-check in case the original CSAM scan finished before eggboardEntry was inserted
        const refreshed = await getHydratedEggById(targetEgg!.id);
        if (!refreshed) {
            await db.delete(eggboardEntry).where(eq(eggboardEntry.id, inserted.id));
            throw new ApiError(403, "illegal", "Egg was rejected by safety scan.");
        }
        targetEgg = refreshed;
    }

    startScan?.();

    return {
        created: true,
        entry: serializeEggboardEntry(inserted),
        egg: targetEgg!
    };
}

export async function updateEggboardEntry(
    guildId: bigint,
    sourceMessageId: bigint,
    patch: { boardMessageId?: bigint | null; reactionCount?: number }
): Promise<{
    entry: SerializedEggboardEntry;
    egg: SerializedEgg | null;
    promoted_secret: boolean;
}> {
    const updated = await db.transaction(async (tx) => {
        const [existing] = await tx
            .select()
            .from(eggboardEntry)
            .where(
                and(
                    eq(eggboardEntry.guildId, guildId),
                    eq(eggboardEntry.sourceMessageId, sourceMessageId)
                )
            )
            .for("update")
            .limit(1);

        if (!existing) {
            throw new ApiError(404, "not_found", "Eggboard entry not found.");
        }

        const entrySet: { boardMessageId?: bigint | null; reactionCount?: number } = {};
        if (patch.boardMessageId !== undefined) {
            entrySet.boardMessageId = patch.boardMessageId;
        }
        if (patch.reactionCount !== undefined) {
            entrySet.reactionCount = patch.reactionCount;
        }

        if (Object.keys(entrySet).length === 0) {
            return existing;
        }

        const [row] = await tx
            .update(eggboardEntry)
            .set(entrySet)
            .where(eq(eggboardEntry.id, existing.id))
            .returning();
        return row ?? existing;
    });

    let promotedSecret = false;
    if (patch.reactionCount !== undefined && updated.eggId !== null) {
        const guildRow = await findGuildRow(guildId);
        if (guildRow) {
            promotedSecret = await promoteEggboardSecretIfEligible({
                eggId: updated.eggId,
                guildId,
                reactionCount: patch.reactionCount,
                threshold: normalizeEggboardThreshold(guildRow.eggboardThreshold),
                secretEnabled: guildRow.eggboardSecretEnabled
            });
        }
    }

    const hydratedEgg =
        updated.eggId !== null
            ? await getHydratedEggById(updated.eggId, { skipPreview: true })
            : null;

    return {
        entry: serializeEggboardEntry(updated),
        egg: hydratedEgg,
        promoted_secret: promotedSecret
    };
}
