import { asc, eq, inArray } from "drizzle-orm";

import { env } from "$env/dynamic/private";
import { db } from "$lib/server/db";
import { duser, egg, report, type Rating } from "$lib/server/db/bot-schema";
import { isPgUniqueViolation } from "$lib/server/db/helpers";
import {
    editChannelMessage,
    postReportLog,
    sendUserDm,
    toLogEggPayload
} from "$lib/server/discord";
import { escapeDiscordMarkdown } from "$lib/server/discord-egg-blocks";
import { formatTemplate, getAllBotLocaleData, pickLocale } from "$lib/server/languages";
import { removeCachedEggAudioLink, safeRemoveMedia } from "$lib/server/media";
import {
    canViewerAccessEgg,
    getEggRowById,
    getHydratedEggById
} from "$lib/server/services/eggs";
import { getOrCreateUser } from "$lib/server/services/users";
import { ApiError } from "$lib/server/api/http";

export type ReportAction = "ignore" | "rating" | "lang" | "delete" | "delete_ban";

export async function createReport(opts: {
    eggId: number;
    reporterId: bigint;
    reason?: string | null;
    canBypassSecret?: boolean;
}): Promise<{
    id: string;
    egg_id: number;
    reporter_id: string;
    reason: string | null;
    log_message_id: string | null;
}> {
    const reporter = await getOrCreateUser(opts.reporterId);
    if (reporter.banned) {
        throw new ApiError(403, "banned", "You are banned from submitting reports.");
    }

    const rawEgg = await getEggRowById(opts.eggId);
    if (!rawEgg || rawEgg.pendingScan) {
        throw new ApiError(404, "not_found", `Egg #${opts.eggId} does not exist.`, {
            egg_id: opts.eggId
        });
    }

    const allowed = await canViewerAccessEgg(rawEgg, {
        viewerUserId: opts.reporterId,
        isGlobalMod: Boolean(opts.canBypassSecret),
        allowOpenBattle: false
    });
    if (!allowed) {
        throw new ApiError(404, "not_found", `Egg #${opts.eggId} does not exist.`, {
            egg_id: opts.eggId
        });
    }

    const eggInfo = await getHydratedEggById(opts.eggId);
    if (!eggInfo || eggInfo.pending_scan) {
        throw new ApiError(404, "not_found", `Egg #${opts.eggId} does not exist.`, {
            egg_id: opts.eggId
        });
    }

    const cleanReason = opts.reason?.trim().slice(0, 200) || null;

    let created: typeof report.$inferSelect;
    try {
        const rows = await db
            .insert(report)
            .values({
                eggId: opts.eggId,
                reporterId: opts.reporterId,
                reason: cleanReason,
                createdAt: new Date().toISOString()
            })
            .returning();
        created = rows[0];
    } catch (err) {
        if (isPgUniqueViolation(err)) {
            throw new ApiError(409, "already", "You already reported this Egg.", {
                egg_id: opts.eggId
            });
        }
        throw err;
    }

    const logMsgId = await postReportLog(
        { id: created.id, reason: created.reason },
        toLogEggPayload(rawEgg, {
            creatorPublic: eggInfo.creator_public,
            originDescription: eggInfo.origin_description,
            originInvite: eggInfo.origin_invite,
            collectionsCount: eggInfo.collections_count,
            battleStats: {
                wins: eggInfo.battle_wins_count,
                losses: eggInfo.battle_losses_count,
                ties: eggInfo.battle_ties_count
            },
            event: eggInfo.event
        }),
        opts.reporterId
    );

    if (logMsgId !== null) {
        await db.update(report).set({ logMessageId: logMsgId }).where(eq(report.id, created.id));
    }

    return {
        id: created.id.toString(),
        egg_id: created.eggId,
        reporter_id: created.reporterId.toString(),
        reason: created.reason,
        log_message_id: logMsgId !== null ? logMsgId.toString() : null
    };
}

export async function getReportById(reportId: bigint) {
    const [found] = await db.select().from(report).where(eq(report.id, reportId)).limit(1);

    if (!found) return null;

    const eggInfo = await getHydratedEggById(found.eggId);
    if (!eggInfo) return null;

    return {
        report: {
            id: found.id.toString(),
            egg_id: found.eggId,
            reporter_id: found.reporterId.toString(),
            reason: found.reason,
            log_message_id: found.logMessageId !== null ? found.logMessageId.toString() : null,
            created_at: found.createdAt
        },
        egg: eggInfo
    };
}

export async function getOldestReport() {
    const [oldest] = await db.select().from(report).orderBy(asc(report.createdAt)).limit(1);
    if (!oldest) return null;

    const guildId = env.DEVELOPER_GUILD_ID?.trim() || null;
    const channelId = env.REPORT_CHANNEL?.trim() || null;

    return {
        id: oldest.id.toString(),
        egg_id: oldest.eggId,
        reporter_id: oldest.reporterId.toString(),
        reason: oldest.reason,
        log_message_id: oldest.logMessageId !== null ? oldest.logMessageId.toString() : null,
        created_at: oldest.createdAt,
        report_channel_id: channelId,
        jump_url:
            guildId && channelId && oldest.logMessageId !== null
                ? `https://discord.com/channels/${guildId}/${channelId}/${oldest.logMessageId.toString()}`
                : null
    };
}

async function editReportDiscordMessage(logMessageId: bigint, content: string): Promise<void> {
    const channelId = env.REPORT_CHANNEL?.trim();
    if (!channelId) return;

    await editChannelMessage(channelId, logMessageId, {
        flags: 1 << 15,
        attachments: [],
        allowed_mentions: { parse: [] },
        components: [{ type: 10, content }]
    });
}

export async function resolveReports(opts: {
    reportId?: bigint | null;
    eggId?: number | null;
    action: ReportAction;
    rating?: Rating;
    lang?: string;
}) {
    let targetEggId = opts.eggId ?? null;
    let sourceReport: typeof report.$inferSelect | undefined;

    if (opts.reportId) {
        const [found] = await db.select().from(report).where(eq(report.id, opts.reportId)).limit(1);
        sourceReport = found;
        if (!targetEggId && found) {
            targetEggId = found.eggId;
        }
    }

    if (!targetEggId) {
        throw new ApiError(404, "not_found", "Target report or Egg not found.");
    }

    const [targetEgg] = await db.select().from(egg).where(eq(egg.id, targetEggId)).limit(1);

    if (!targetEgg && opts.action !== "ignore") {
        throw new ApiError(404, "not_found", `Egg #${targetEggId} does not exist.`, {
            egg_id: targetEggId
        });
    }

    const { deletedReports, deletedEggAttachPath } = await db.transaction(async (tx) => {
        const deleted = await tx.delete(report).where(eq(report.eggId, targetEggId)).returning({
            id: report.id,
            reporterId: report.reporterId,
            reason: report.reason,
            logMessageId: report.logMessageId
        });

        if (deleted.length === 0) {
            return { deletedReports: deleted, deletedEggAttachPath: null };
        }

        let attachPath: string | null = null;
        if (opts.action === "rating" && opts.rating) {
            await tx.update(egg).set({ rating: opts.rating }).where(eq(egg.id, targetEggId));
        } else if (opts.action === "lang" && opts.lang) {
            await tx.update(egg).set({ lang: opts.lang }).where(eq(egg.id, targetEggId));
        } else if (opts.action === "delete" || opts.action === "delete_ban") {
            if (
                opts.action === "delete_ban" &&
                targetEgg?.creatorId !== null &&
                targetEgg?.creatorId !== undefined
            ) {
                await tx
                    .update(duser)
                    .set({ banned: true })
                    .where(eq(duser.id, targetEgg.creatorId));
            }
            const [removedEgg] = await tx
                .delete(egg)
                .where(eq(egg.id, targetEggId))
                .returning({ attachPath: egg.attachPath });
            attachPath = removedEgg?.attachPath ?? null;
        }

        return { deletedReports: deleted, deletedEggAttachPath: attachPath };
    });

    if (deletedReports.length === 0) {
        throw new ApiError(404, "not_found", "This report has already been resolved.");
    }

    let creatorIdStr = "unknown";
    if (opts.action === "delete" || opts.action === "delete_ban") {
        if (
            opts.action === "delete_ban" &&
            targetEgg?.creatorId !== null &&
            targetEgg?.creatorId !== undefined
        ) {
            creatorIdStr = targetEgg.creatorId.toString();
        }
        safeRemoveMedia(deletedEggAttachPath);
        removeCachedEggAudioLink(targetEggId);
    }

    const reporterIds = [...new Set(deletedReports.map((r) => r.reporterId))];
    const reporterLangRows =
        reporterIds.length > 0
            ? await db
                  .select({ id: duser.id, lang: duser.lang })
                  .from(duser)
                  .where(inArray(duser.id, reporterIds))
            : [];
    const reporterLangMap = new Map(reporterLangRows.map((r) => [r.id, r.lang]));

    const allReports = deletedReports.map((r) => ({
        ...r,
        reporterLang: reporterLangMap.get(r.reporterId) ?? ""
    }));

    const locales = await getAllBotLocaleData();
    const enReportLines = (locales.en?.lines?.eggs as Record<string, unknown> | undefined)
        ?.report as Record<string, unknown> | undefined;
    const enActions = (enReportLines?.actions as Record<string, string> | undefined) ?? {};

    const actionFormats = {
        rating: opts.rating ?? "",
        lang: opts.lang ?? "",
        user_id: creatorIdStr
    };

    const enActionText = formatTemplate(enActions[opts.action] ?? opts.action, actionFormats);

    const sideEffects: Promise<unknown>[] = [];

    for (const r of allReports) {
        if (r.logMessageId !== null) {
            const resolvedText =
                `**Resolved** report \`${r.id.toString()}\`.\n` +
                `**Reporter**: \`${r.reporterId.toString()}\`\n` +
                `**Egg**: \`${targetEggId}\`\n` +
                `**Reason**: ${escapeDiscordMarkdown(r.reason ?? "")}\n` +
                `**Action**: ${enActionText}`;
            sideEffects.push(editReportDiscordMessage(r.logMessageId, resolvedText));
        }

        const reporterLocale = pickLocale(locales, r.reporterLang);
        const repLines = (reporterLocale?.lines?.eggs as Record<string, unknown> | undefined)
            ?.report as Record<string, unknown> | undefined;
        const repActions = (repLines?.actions as Record<string, string> | undefined) ?? enActions;
        const repActionText = formatTemplate(
            repActions[opts.action] ?? enActionText,
            actionFormats
        );
        const resultTemplate =
            (typeof repLines?.result === "string" ? repLines.result : null) ??
            "We have taken action on your report for **Egg #{egg_id}**.\n**Result**: {action}";

        sideEffects.push(
            sendUserDm(
                r.reporterId,
                formatTemplate(resultTemplate, { egg_id: targetEggId, action: repActionText })
            )
        );
    }

    await Promise.allSettled(sideEffects);

    return {
        egg_id: targetEggId,
        action: opts.action,
        resolved_count: allReports.length,
        source_report_id: sourceReport ? sourceReport.id.toString() : null
    };
}
