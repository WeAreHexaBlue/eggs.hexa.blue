import { env } from "$env/dynamic/private";
import { escapeDiscordMarkdown } from "$lib/discord-markdown";
import { isValidDiscordInviteUrl } from "$lib/server/api/http";
import type { EggEmbedPreview, Rating } from "$lib/server/db/bot-schema";
import type { EggEventBadge } from "$lib/server/events";
import { BRAND, formatTemplate, getAllBotLocaleData, pickLocale } from "$lib/server/languages";
import {
    EGG_STATS_COMPONENT_ID,
    EGGBOARD_HEADER_COMPONENT_ID,
    eggAccentColor,
    eggTitleMarker,
    formatEggboardHeader
} from "$lib/server/eggboard";
import { getContentType, readPlayableMediaForEgg } from "$lib/server/media";
import { isUserSupporter } from "$lib/server/supporter";
import {
    assertDiscordId,
    botHeaders,
    DISCORD_API,
    discordFetch,
    fetchDiscordGuild,
    fetchDiscordUser,
    formatUserDisplay,
    isValidDiscordId
} from "./discord-client";
import { buildEggDataAndStatsBlocks } from "./discord-egg-blocks";
import { buildDiscordMessageFormData } from "./discord-multipart";
import { buildEmbedPreviewDisplay } from "./embed-preview-parse";

const CV2_FLAGS = 1 << 15;
const CV2_TEXT_LIMIT = 4000;

export interface LogEggPayload {
    id: number;
    text: string | null;
    attachPath: string | null;
    attachLink: string | null;
    mediaCredit: string | null;
    embedPreview: EggEmbedPreview | null;
    rating: Rating;
    secret: boolean;
    eggboard: boolean;
    event?: EggEventBadge | null;
    creatorId: bigint | null;
    creatorPublic: boolean;
    originId: bigint | null;
    originDescription: string | null;
    originInvite?: string | null;
    collectionsCount: number;
    voteScore: number;
    battleWinsCount: number;
    battleLossesCount: number;
    battleTiesCount: number;
}

export function toLogEggPayload(
    row: {
        id: number;
        text: string | null;
        attachPath: string | null;
        attachLink: string | null;
        mediaCredit: string | null;
        embedPreview?: EggEmbedPreview | null;
        rating: Rating;
        secret: boolean;
        eggboard: boolean;
        creatorId: bigint | null;
        originId: bigint | null;
        voteScore: number;
    },
    extra: {
        creatorPublic: boolean;
        originDescription: string | null;
        originInvite?: string | null;
        collectionsCount: number;
        battleStats?: { wins: number; losses: number; ties: number };
        event?: EggEventBadge | null;
    }
): LogEggPayload {
    return {
        id: row.id,
        text: row.text,
        attachPath: row.attachPath,
        attachLink: row.attachLink,
        mediaCredit: row.mediaCredit,
        embedPreview: row.embedPreview ?? null,
        rating: row.rating,
        secret: row.secret,
        eggboard: row.eggboard,
        event: extra.event ?? null,
        creatorId: row.creatorId,
        creatorPublic: extra.creatorPublic,
        originId: row.originId,
        originDescription: extra.originDescription,
        originInvite: extra.originInvite ?? null,
        collectionsCount: extra.collectionsCount,
        voteScore: row.voteScore,
        battleWinsCount: extra.battleStats?.wins ?? 0,
        battleLossesCount: extra.battleStats?.losses ?? 0,
        battleTiesCount: extra.battleStats?.ties ?? 0
    };
}

function fitDescription(text: string | null, fixed: string[]): string | null {
    if (!text) return null;
    const used = fixed.reduce((acc, item) => acc + item.length, 0) + fixed.length + 2;
    const budget = Math.max(CV2_TEXT_LIMIT - used, 0);
    if (text.length <= budget) return text;
    if (budget <= 0) return "";
    return `${text.slice(0, budget - 1)}…`;
}

function getNestedString(obj: unknown, pathParts: string[], fallback: string): string {
    let cur = obj;
    for (const part of pathParts) {
        if (!cur || typeof cur !== "object") return fallback;
        cur = (cur as Record<string, unknown>)[part];
    }
    return typeof cur === "string" ? cur : fallback;
}

async function buildEggContainerPayload(
    egg: LogEggPayload,
    langCode: string,
    includeCreatorId: boolean,
    opts: { includeLinks?: boolean; viewJoinButton?: boolean; extraFixedChars?: number } = {}
): Promise<{
    container: Record<string, unknown>;
    file: { bytes: Buffer; filename: string } | null;
    lines: Record<string, unknown>;
}> {
    const locales = await getAllBotLocaleData();
    const locale = pickLocale(locales, langCode);
    const lines = locale?.lines ?? {};

    const author = getNestedString(lines, ["embed", "author"], BRAND.name);
    const footer = getNestedString(lines, ["embed", "footer"], `${BRAND.name} by ${BRAND.owner}`);
    const titleBase = formatTemplate(
        getNestedString(lines, ["eggs", "send", "eggn"], "Egg #{egg_id}"),
        { egg_id: egg.id }
    );

    const header = `${BRAND.emojis.header} **${author}**\n# ${eggTitleMarker(egg, titleBase)}`;
    const footerText = `-# ${BRAND.emojis.footer}  ${footer}`;

    const revealCreator = egg.creatorPublic || includeCreatorId;
    const [creator, origin, creatorSupporter] = await Promise.all([
        egg.creatorId ? fetchDiscordUser(egg.creatorId) : Promise.resolve(null),
        egg.originId ? fetchDiscordGuild(egg.originId) : Promise.resolve(null),
        egg.creatorId && revealCreator ? isUserSupporter(egg.creatorId) : Promise.resolve(false)
    ]);

    const creatorValue = creator
        ? formatUserDisplay(creator, {
              includeUsername: revealCreator,
              includeId: includeCreatorId,
              fallbackId: revealCreator ? (egg.creatorId?.toString() ?? "") : "",
              isSupporter: creatorSupporter
          })
        : revealCreator
          ? formatTemplate(
                getNestedString(
                    lines,
                    ["eggs", "send", "unknown_creator"],
                    "Unknown User {user_id}"
                ),
                { user_id: egg.creatorId?.toString() ?? "" }
            )
          : "Private User";

    const unknownOrigin = formatTemplate(
        getNestedString(lines, ["eggs", "send", "unknown_origin"], "Unknown Server {guild_id}"),
        { guild_id: egg.originId?.toString() ?? "" }
    );
    const battlesRecord = formatTemplate(
        getNestedString(
            lines,
            ["eggs", "send", "battles_record"],
            "{wins} W, {losses} L, {ties} T"
        ),
        {
            wins: egg.battleWinsCount,
            losses: egg.battleLossesCount,
            ties: egg.battleTiesCount
        }
    );

    const fields = buildEggDataAndStatsBlocks({
        creatorValue,
        originName: origin ? origin.name : null,
        originDescription: egg.originDescription,
        mediaCredit: egg.mediaCredit,
        voteScore: egg.voteScore,
        collectionsCount: egg.collectionsCount,
        labels: {
            dataHeading: getNestedString(lines, ["eggs", "send", "data_heading"], "Egg Data"),
            creatorLabel: getNestedString(lines, ["eggs", "send", "creator_label"], "Creator"),
            serverLabel: getNestedString(lines, ["eggs", "send", "server_label"], "Server"),
            originName: getNestedString(lines, ["eggs", "send", "origin_name"], "Name"),
            originDesc: getNestedString(lines, ["eggs", "send", "origin_desc"], "Description"),
            unknownOrigin,
            mediaCredit: getNestedString(lines, ["eggs", "send", "media_credit"], "Media Credit"),
            statsHeading: getNestedString(
                lines,
                ["eggs", "send", "stats_heading"],
                "Egg Statistics"
            ),
            votesLabel: getNestedString(lines, ["eggs", "send", "votes_label"], "Votes"),
            collectionsLabel: getNestedString(
                lines,
                ["eggs", "send", "collections_label"],
                "Collections"
            ),
            battlesLabel: getNestedString(lines, ["eggs", "send", "battles_label"], "Battles"),
            battlesRecord
        }
    });

    const mediaPayload = await readPlayableMediaForEgg({
        id: egg.id,
        attachPath: egg.attachPath,
        attachLink: egg.attachLink
    });

    let file: { bytes: Buffer; filename: string } | null = null;
    const extraComponents: Record<string, unknown>[] = [];
    const fixedForBudget = [header, footerText, ...fields];
    if (opts.extraFixedChars && opts.extraFixedChars > 0) {
        fixedForBudget.push("x".repeat(opts.extraFixedChars));
    }

    if (mediaPayload) {
        file = mediaPayload;
        extraComponents.push({
            type: 12,
            items: [{ media: { url: `attachment://${mediaPayload.filename}` }, spoiler: false }]
        });
    } else if (egg.attachPath) {
        console.warn(`[discord] Media file missing for Egg #${egg.id}: ${egg.attachPath}`);
    } else if (egg.attachLink) {
        const kind = getContentType(egg.attachLink);
        if (kind === "image" || kind === "video") {
            extraComponents.push({
                type: 12,
                items: [{ media: { url: egg.attachLink }, spoiler: false }]
            });
        } else {
            const openLabel = getNestedString(lines, ["eggs", "send", "open_link"], "Open");
            const previewDisplay = buildEmbedPreviewDisplay(
                egg.attachLink,
                egg.embedPreview,
                openLabel
            );
            fixedForBudget.push(previewDisplay.text);
            extraComponents.push({ type: 14, divider: true, spacing: 1 });
            if (previewDisplay.buttonUrl) {
                extraComponents.push({
                    type: 9,
                    components: [{ type: 10, content: previewDisplay.text }],
                    accessory: {
                        type: 2,
                        style: 5,
                        label: previewDisplay.buttonLabel,
                        url: previewDisplay.buttonUrl
                    }
                });
            } else {
                extraComponents.push({ type: 10, content: previewDisplay.text });
            }
            if (previewDisplay.mediaUrl) {
                extraComponents.push({
                    type: 12,
                    items: [{ media: { url: previewDisplay.mediaUrl }, spoiler: false }]
                });
            }
        }
    }

    const desc = fitDescription(egg.text, fixedForBudget);
    const linkButtons: Record<string, unknown>[] = [];
    if (opts.includeLinks) {
        if (
            egg.originId !== null &&
            egg.originInvite &&
            isValidDiscordInviteUrl(egg.originInvite) &&
            opts.viewJoinButton !== false
        ) {
            linkButtons.push({
                type: 2,
                style: 5,
                label: getNestedString(
                    lines,
                    ["eggs", "send", "button", "origin"],
                    "Join Origin Server"
                ),
                url: egg.originInvite
            });
        }
        if (creator && egg.creatorId !== null && egg.creatorPublic) {
            linkButtons.push({
                type: 2,
                style: 5,
                label: getNestedString(
                    lines,
                    ["eggs", "send", "button", "creator"],
                    "View Creator Profile"
                ),
                url: `https://discord.com/users/${creator.id}`
            });
        }
    }

    const headerComponent: Record<string, unknown> = opts.includeLinks
        ? {
              type: 9,
              components: [{ type: 10, content: header }],
              accessory: {
                  type: 2,
                  style: 5,
                  emoji: { name: "🌐" },
                  url: `${BRAND.links.website}/eggs/${egg.id}`
              }
          }
        : { type: 10, content: desc ? `${header}\n\n${desc}` : header };

    const components: Record<string, unknown>[] = [
        headerComponent,
        ...(opts.includeLinks && desc ? [{ type: 10, content: desc }] : []),
        { type: 10, content: fields[0] },
        ...(linkButtons.length > 0 ? [{ type: 1, components: linkButtons }] : []),
        { type: 10, id: EGG_STATS_COMPONENT_ID, content: fields[1] },
        ...extraComponents,
        { type: 10, content: footerText }
    ];

    return {
        container: {
            type: 17,
            accent_color: eggAccentColor(egg),
            spoiler: false,
            components
        },
        file,
        lines
    };
}

async function postChannelMessage(
    channelId: string,
    payload: Record<string, unknown>,
    file: { bytes: Buffer; filename: string } | null
): Promise<{ id: string } | null> {
    if (!env.DISCORD_TOKEN || !isValidDiscordId(channelId)) return null;
    const cid = assertDiscordId(channelId);

    try {
        let res: Response;

        if (file) {
            const form = buildDiscordMessageFormData(payload, file);
            res = await discordFetch(`${DISCORD_API}/channels/${cid}/messages`, {
                method: "POST",
                headers: botHeaders(),
                body: form
            });
        } else {
            res = await discordFetch(`${DISCORD_API}/channels/${cid}/messages`, {
                method: "POST",
                headers: botHeaders({ "content-type": "application/json" }),
                body: JSON.stringify(payload)
            });
        }

        if (!res.ok) {
            console.warn(
                `[discord] POST /channels/${cid}/messages failed (${res.status}): ${await res.text().catch(() => "")}`
            );
            return null;
        }
        return (await res.json()) as { id: string };
    } catch {
        return null;
    }
}

export async function postGuildModLog(
    guildInfo: { logch: bigint | null; lang: string },
    egg: LogEggPayload,
    actorId: bigint | null,
    isEdit: boolean,
    opts: { allowManageButtons?: boolean } = {}
): Promise<void> {
    if (!guildInfo.logch || !env.DISCORD_TOKEN) return;

    const allowManageButtons = opts.allowManageButtons !== false;
    const locales = await getAllBotLocaleData();
    const locale = pickLocale(locales, guildInfo.lang);
    const lines = locale?.lines ?? {};

    const actor = actorId ? await fetchDiscordUser(actorId) : null;
    const actorName = escapeDiscordMarkdown(
        actor?.global_name || actor?.username || (actorId ? `User ${actorId}` : "Unknown")
    );
    const username = escapeDiscordMarkdown(
        actor?.username || (actorId ? actorId.toString() : "unknown")
    );
    const action = getNestedString(
        lines,
        ["eggs", "create_edit", isEdit ? "edited" : "created"],
        isEdit ? "edited" : "created"
    );

    const intro = formatTemplate(
        getNestedString(
            lines,
            ["log", "log"],
            "**{actor}** ({username}) {action} **Egg #{egg_id}**"
        ),
        { actor: actorName, username, action, egg_id: egg.id }
    );

    const { container, file } = await buildEggContainerPayload(egg, guildInfo.lang, false, {
        extraFixedChars: intro.length + 16
    });

    const actionButtons: Record<string, unknown>[] = allowManageButtons
        ? [
              {
                  type: 2,
                  style: 1,
                  label: getNestedString(lines, ["log", "change_rating"], "Change Rating"),
                  custom_id: `seggs:modlog:rating:${egg.id}`
              },
              {
                  type: 2,
                  style: 1,
                  label: getNestedString(lines, ["log", "change_lang"], "Change Language"),
                  custom_id: `seggs:modlog:lang:${egg.id}`
              },
              {
                  type: 2,
                  style: 4,
                  label: getNestedString(lines, ["log", "delete"], "Delete"),
                  custom_id: `seggs:modlog:delete:${egg.id}`
              },
              {
                  type: 2,
                  style: 4,
                  label: getNestedString(lines, ["log", "report"], "Report"),
                  custom_id: `seggs:modlog:report:${egg.id}`
              }
          ]
        : [
              {
                  type: 2,
                  style: 4,
                  label: getNestedString(lines, ["log", "report"], "Report"),
                  custom_id: `seggs:modlog:report:${egg.id}`
              }
          ];

    const components: Record<string, unknown>[] = [
        { type: 10, content: intro },
        container,
        {
            type: 1,
            components: actionButtons
        }
    ];

    await postChannelMessage(
        guildInfo.logch.toString(),
        { flags: CV2_FLAGS, components, allowed_mentions: { parse: [] } },
        file
    );
}

export async function postReportLog(
    report: { id: bigint; reason: string | null },
    egg: LogEggPayload,
    reporterId: bigint
): Promise<bigint | null> {
    const channelId = env.REPORT_CHANNEL?.trim();
    if (!channelId || !env.DISCORD_TOKEN) return null;

    const reporter = await fetchDiscordUser(reporterId);
    const reporterName = escapeDiscordMarkdown(reporter?.username ?? reporterId.toString());
    const safeReason = escapeDiscordMarkdown(report.reason ?? "");

    const intro = `New report from **${reporterName}** (${reporterId.toString()}).\n**Reason**: ${safeReason}`;
    const { container, file } = await buildEggContainerPayload(egg, "en", true, {
        extraFixedChars: intro.length + 16
    });
    const components: Record<string, unknown>[] = [
        { type: 10, content: intro },
        container,
        {
            type: 1,
            components: [
                {
                    type: 2,
                    style: 2,
                    label: "Ignore",
                    custom_id: `seggs:report:ignore:${report.id.toString()}`
                },
                {
                    type: 2,
                    style: 1,
                    label: "Change Rating",
                    custom_id: `seggs:report:rating:${report.id.toString()}`
                },
                {
                    type: 2,
                    style: 1,
                    label: "Change Language",
                    custom_id: `seggs:report:lang:${report.id.toString()}`
                },
                {
                    type: 2,
                    style: 4,
                    label: "Delete",
                    custom_id: `seggs:report:delete:${report.id.toString()}`
                },
                {
                    type: 2,
                    style: 4,
                    label: "Delete and Ban",
                    custom_id: `seggs:report:delete_ban:${report.id.toString()}`
                }
            ]
        }
    ];

    const msg = await postChannelMessage(
        channelId,
        { flags: CV2_FLAGS, components, allowed_mentions: { parse: [] } },
        file
    );
    if (!msg?.id || !/^\d+$/.test(msg.id)) return null;
    return BigInt(msg.id);
}

export async function postEggboardMessage(opts: {
    guildId: bigint;
    guildLang: string;
    viewJoinButton: boolean;
    boardChannelId: bigint;
    sourceChannelId: bigint;
    sourceMessageId: bigint;
    reactionCount: number;
    emoji?: string;
    egg: LogEggPayload;
}): Promise<bigint | null> {
    if (!env.DISCORD_TOKEN) return null;

    const headerText = formatEggboardHeader(opts.reactionCount, opts.sourceChannelId, opts.emoji);
    const { container, file, lines } = await buildEggContainerPayload(
        opts.egg,
        opts.guildLang,
        false,
        {
            includeLinks: true,
            viewJoinButton: opts.viewJoinButton,
            extraFixedChars: headerText.length + 16
        }
    );

    const jumpUrl = `https://discord.com/channels/${opts.guildId.toString()}/${opts.sourceChannelId.toString()}/${opts.sourceMessageId.toString()}`;
    const components: Record<string, unknown>[] = [
        {
            type: 10,
            id: EGGBOARD_HEADER_COMPONENT_ID,
            content: headerText
        },
        container,
        {
            type: 1,
            components: [
                {
                    type: 2,
                    style: 2,
                    emoji: { name: "⬆️" },
                    custom_id: `seggs:egg:vote:${opts.egg.id}:up`
                },
                {
                    type: 2,
                    style: 2,
                    emoji: { name: "⬇️" },
                    custom_id: `seggs:egg:vote:${opts.egg.id}:down`
                },
                {
                    type: 2,
                    style: 2,
                    emoji: { name: "⚔️" },
                    custom_id: `seggs:egg:battle:${opts.egg.id}`
                },
                {
                    type: 2,
                    style: 5,
                    label: getNestedString(lines, ["eggboard", "jump_button"], "Jump to Message"),
                    url: jumpUrl
                },
                {
                    type: 2,
                    style: 4,
                    label: getNestedString(lines, ["eggs", "send", "button", "report"], "Report"),
                    custom_id: `seggs:egg:report:${opts.egg.id}`
                }
            ]
        }
    ];

    const msg = await postChannelMessage(
        opts.boardChannelId.toString(),
        { flags: CV2_FLAGS, components, allowed_mentions: { parse: [] } },
        file
    );
    if (!msg?.id || !/^\d+$/.test(msg.id)) return null;
    return BigInt(msg.id);
}
