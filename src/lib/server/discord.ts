import { env } from "$env/dynamic/private";
import type { Rating } from "$lib/server/db/bot-schema";
import { BRAND, formatTemplate, getAllBotLocaleData, pickLocale } from "$lib/server/languages";
import { buildDiscordMessageFormData } from "./discord-multipart";
import { getContentType, mediaFilenameFromPath, readMediaFile } from "$lib/server/media";

export { buildDiscordMessageFormData };

const DISCORD_API = "https://discord.com/api/v10";
const ADMINISTRATOR = 1n << 3n;
const MANAGE_GUILD = 1n << 5n;
const CV2_FLAGS = 1 << 15;
const CV2_TEXT_LIMIT = 4000;
const CACHE_TTL = 60_000;

export interface DiscordUserInfo {
    id: string;
    username: string;
    global_name?: string | null;
}

export interface DiscordGuildInfo {
    id: string;
    name: string;
    owner_id?: string;
}

export interface DiscordRoleInfo {
    id: string;
    permissions: string;
}

export interface LogEggPayload {
    id: number;
    text: string | null;
    attachPath: string | null;
    attachLink: string | null;
    mediaCredit: string | null;
    rating: Rating;
    secret: boolean;
    creatorId: bigint | null;
    creatorPublic: boolean;
    originId: bigint | null;
    originDescription: string | null;
    collectionsCount: number;
    battleWinsCount: number;
}

const userCache = new Map<string, { value: DiscordUserInfo | null; at: number }>();
const guildCache = new Map<string, { value: DiscordGuildInfo | null; at: number }>();
const memberRolesCache = new Map<string, { value: string[] | null; at: number }>();

function botHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return { Authorization: `Bot ${env.DISCORD_TOKEN ?? ""}`, ...extra };
}

function escapeMarkdown(text: string): string {
    return text.replace(/([\\_*~|`>#[\]()])/g, "\\$1");
}

function formatUserDisplay(
    user: DiscordUserInfo | null,
    opts: { includeUsername?: boolean; includeId?: boolean; fallbackId?: string }
): string {
    if (!user) {
        return `Unknown User ${opts.fallbackId ?? ""}`.trim();
    }

    const display = user.global_name || user.username;
    const base = `**${escapeMarkdown(display)}**`;
    const parts: string[] = [];

    if (opts.includeUsername && user.username) {
        parts.push(escapeMarkdown(user.username));
    }
    if (opts.includeId) {
        parts.push(user.id);
    }

    return parts.length > 0 ? `${base} (${parts.join(", ")})` : base;
}

export async function fetchDiscordUser(userId: bigint | string): Promise<DiscordUserInfo | null> {
    if (!env.DISCORD_TOKEN) return null;

    const id = userId.toString();
    const cached = userCache.get(id);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;

    try {
        const res = await fetch(`${DISCORD_API}/users/${id}`, { headers: botHeaders() });
        const value = res.ok ? ((await res.json()) as DiscordUserInfo) : null;
        userCache.set(id, { value, at: Date.now() });
        return value;
    } catch {
        return null;
    }
}

export async function fetchDiscordGuild(
    guildId: bigint | string
): Promise<DiscordGuildInfo | null> {
    if (!env.DISCORD_TOKEN) return null;

    const id = guildId.toString();
    const cached = guildCache.get(id);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;

    try {
        const res = await fetch(`${DISCORD_API}/guilds/${id}`, { headers: botHeaders() });
        const value = res.ok ? ((await res.json()) as DiscordGuildInfo) : null;
        guildCache.set(id, { value, at: Date.now() });
        return value;
    } catch {
        return null;
    }
}

export async function fetchGuildMemberRoles(
    guildId: bigint | string,
    userId: bigint | string
): Promise<string[] | null> {
    if (!env.DISCORD_TOKEN) return null;

    const key = `${guildId.toString()}:${userId.toString()}`;
    const cached = memberRolesCache.get(key);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;

    try {
        const res = await fetch(
            `${DISCORD_API}/guilds/${guildId.toString()}/members/${userId.toString()}`,
            { headers: botHeaders() }
        );
        if (!res.ok) {
            memberRolesCache.set(key, { value: null, at: Date.now() });
            return null;
        }
        const member = (await res.json()) as { roles?: string[] };
        const value = Array.isArray(member.roles) ? member.roles : [];
        memberRolesCache.set(key, { value, at: Date.now() });
        return value;
    } catch {
        return null;
    }
}

export async function isGlobalMod(discordUserId: bigint | string): Promise<boolean> {
    const devGuildId = env.DEVELOPER_GUILD_ID?.trim();
    const modRoleId = env.MOD_ROLE_ID?.trim();
    if (!devGuildId || !modRoleId || !env.DISCORD_TOKEN) return false;

    const roles = await fetchGuildMemberRoles(devGuildId, discordUserId);
    return roles ? roles.includes(modRoleId) : false;
}

export async function hasGuildManagePermission(
    discordUserId: bigint | string,
    guildId: bigint | string
): Promise<boolean> {
    if (!env.DISCORD_TOKEN) return false;

    const uid = discordUserId.toString();
    const gid = guildId.toString();

    const [guildInfo, memberRoles] = await Promise.all([
        fetchDiscordGuild(gid),
        fetchGuildMemberRoles(gid, uid)
    ]);

    if (!guildInfo || !memberRoles) return false;
    if (guildInfo.owner_id === uid) return true;

    try {
        const res = await fetch(`${DISCORD_API}/guilds/${gid}/roles`, { headers: botHeaders() });
        if (!res.ok) return false;

        const roles = (await res.json()) as DiscordRoleInfo[];
        if (!Array.isArray(roles)) return false;

        const roleSet = new Set(memberRoles);
        roleSet.add(gid); // @everyone role has ID == guild ID

        for (const role of roles) {
            if (!roleSet.has(role.id)) continue;
            const perms = BigInt(role.permissions ?? "0");
            if (
                (perms & ADMINISTRATOR) === ADMINISTRATOR ||
                (perms & MANAGE_GUILD) === MANAGE_GUILD
            ) {
                return true;
            }
        }
    } catch {
        return false;
    }

    return false;
}

export async function logDevError(message: string): Promise<void> {
    console.warn(`[seggs] ${message}`);

    const channelId = env.DEVELOPER_LOG_CHANNEL?.trim();
    if (!channelId || !env.DISCORD_TOKEN) return;

    const content = `⚠️ ${message}`.slice(0, 1950);

    try {
        await fetch(`${DISCORD_API}/channels/${channelId}/messages`, {
            method: "POST",
            headers: botHeaders({ "content-type": "application/json" }),
            body: JSON.stringify({ content })
        });
    } catch {
        // Best-effort logging
    }
}

export async function sendUserDm(
    userId: bigint | string,
    payload: string | Record<string, unknown>
): Promise<boolean> {
    if (!env.DISCORD_TOKEN) return false;

    try {
        const dmRes = await fetch(`${DISCORD_API}/users/@me/channels`, {
            method: "POST",
            headers: botHeaders({ "content-type": "application/json" }),
            body: JSON.stringify({ recipient_id: userId.toString() })
        });
        if (!dmRes.ok) return false;

        const dm = (await dmRes.json()) as { id?: string };
        if (!dm.id) return false;

        const body = typeof payload === "string" ? { content: payload } : payload;
        const msgRes = await fetch(`${DISCORD_API}/channels/${dm.id}/messages`, {
            method: "POST",
            headers: botHeaders({ "content-type": "application/json" }),
            body: JSON.stringify(body)
        });
        return msgRes.ok;
    } catch {
        return false;
    }
}

function eggAccentColor(egg: Pick<LogEggPayload, "secret" | "rating">): number {
    if (egg.secret && egg.rating === "EXPLICIT") return 0xeb459e;
    if (egg.secret) return 0xfee75c;
    if (egg.rating === "EXPLICIT") return 0xed4245;
    if (egg.rating === "QUESTIONABLE") return 0xe67e22;
    return 0x5865f2;
}

function eggTitleMarker(egg: Pick<LogEggPayload, "secret" | "rating">, base: string): string {
    const marker = egg.rating === "EXPLICIT" ? "🌶️" : egg.rating === "QUESTIONABLE" ? "⚠️" : "";
    return `${base}${egg.secret ? " ⭐" : " "}${marker}`;
}

function fitDescription(text: string | null, fixed: string[]): string | null {
    if (!text) return null;
    const used = fixed.reduce((acc, item) => acc + item.length, 0) + fixed.length;
    const budget = Math.max(CV2_TEXT_LIMIT - used, 0);
    return text.length <= budget ? text : `${text.slice(0, budget)}…`;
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
    includeCreatorId: boolean
): Promise<{
    container: Record<string, unknown>;
    file: { bytes: Buffer; filename: string } | null;
    hasExtra: boolean;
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

    const creator = egg.creatorId ? await fetchDiscordUser(egg.creatorId) : null;
    const origin = egg.originId ? await fetchDiscordGuild(egg.originId) : null;

    const creatorHeading = getNestedString(lines, ["eggs", "send", "creator"], "Created by");
    const creatorValue = creator
        ? formatUserDisplay(creator, {
              includeUsername: egg.creatorPublic || includeCreatorId,
              includeId: includeCreatorId,
              fallbackId: egg.creatorId?.toString() ?? ""
          })
        : formatTemplate(
              getNestedString(lines, ["eggs", "send", "unknown_creator"], "Unknown User {user_id}"),
              { user_id: egg.creatorId?.toString() ?? "" }
          );

    const originHeading = getNestedString(lines, ["eggs", "send", "origin"], "In server");
    let originValue: string;
    if (!origin) {
        originValue = formatTemplate(
            getNestedString(lines, ["eggs", "send", "unknown_origin"], "Unknown Server {guild_id}"),
            { guild_id: egg.originId?.toString() ?? "" }
        );
    } else {
        const originNameLabel = getNestedString(lines, ["eggs", "send", "origin_name"], "Name");
        const parts = [`**${originNameLabel}**: ${escapeMarkdown(origin.name)}`];
        if (egg.originDescription) {
            const originDescLabel = getNestedString(
                lines,
                ["eggs", "send", "origin_desc"],
                "Description"
            );
            parts.push(`**${originDescLabel}**: ${egg.originDescription}`);
        }
        originValue = parts.join("\n");
    }

    const collHeading = getNestedString(
        lines,
        ["eggs", "send", "collection_status"],
        "Collection Status"
    );
    const collValue = formatTemplate(
        getNestedString(
            lines,
            ["eggs", "send", "collections"],
            "**Egg #{egg_id}** was collected **{count} times**."
        ),
        { egg_id: egg.id, count: egg.collectionsCount }
    );
    const winHeading = getNestedString(lines, ["eggs", "send", "battle_wins"], "Battle Wins");
    const winValue = formatTemplate(
        getNestedString(
            lines,
            ["eggs", "send", "wins"],
            "**Egg #{egg_id}** has won **{count} battles**."
        ),
        { egg_id: egg.id, count: egg.battleWinsCount }
    );

    const fields = [`### ${creatorHeading}\n${creatorValue}`];
    if (egg.mediaCredit) {
        const creditHeading = getNestedString(
            lines,
            ["eggs", "send", "media_credit"],
            "Media Credit"
        );
        fields.push(`### ${creditHeading}\n${egg.mediaCredit}`);
    }
    fields.push(
        `### ${originHeading}\n${originValue}`,
        `### ${collHeading}\n${collValue}`,
        `### ${winHeading}\n${winValue}`
    );

    const desc = fitDescription(egg.text, [header, footerText, ...fields]);
    const bodyTexts = [desc ? `${header}\n\n${desc}` : header, ...fields];

    const components: Record<string, unknown>[] = bodyTexts.map((content) => ({
        type: 10,
        content
    }));

    let file: { bytes: Buffer; filename: string } | null = null;
    let hasExtra = false;

    const filename = mediaFilenameFromPath(egg.attachPath);
    if (egg.attachPath && filename) {
        const kind = getContentType(filename);
        if (kind === "image" || kind === "video") {
            const bytes = await readMediaFile(egg.attachPath);
            if (bytes) {
                file = { bytes, filename };
                components.push({
                    type: 12,
                    items: [{ media: { url: `attachment://${filename}` }, spoiler: false }]
                });
            } else {
                console.warn(`[discord] Media file missing for Egg #${egg.id}: ${egg.attachPath}`);
            }
        } else {
            hasExtra = true;
        }
    } else if (egg.attachLink) {
        const kind = getContentType(egg.attachLink);
        if (kind === "image" || kind === "video") {
            components.push({
                type: 12,
                items: [{ media: { url: egg.attachLink }, spoiler: false }]
            });
        } else {
            hasExtra = true;
        }
    }

    components.push({ type: 10, content: footerText });

    return {
        container: {
            type: 17,
            accent_color: eggAccentColor(egg),
            spoiler: false,
            components
        },
        file,
        hasExtra,
        lines
    };
}

async function postChannelMessage(
    channelId: string,
    payload: Record<string, unknown>,
    file: { bytes: Buffer; filename: string } | null
): Promise<{ id: string } | null> {
    if (!env.DISCORD_TOKEN) return null;

    try {
        let res: Response;

        if (file) {
            const form = buildDiscordMessageFormData(payload, file);

            res = await fetch(`${DISCORD_API}/channels/${channelId}/messages`, {
                method: "POST",
                headers: botHeaders(),
                body: form
            });
        } else {
            res = await fetch(`${DISCORD_API}/channels/${channelId}/messages`, {
                method: "POST",
                headers: botHeaders({ "content-type": "application/json" }),
                body: JSON.stringify(payload)
            });
        }

        if (!res.ok) {
            console.warn(
                `[discord] POST /channels/${channelId}/messages failed (${res.status}): ${await res.text().catch(() => "")}`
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
    isEdit: boolean
): Promise<void> {
    if (!guildInfo.logch || !env.DISCORD_TOKEN) return;

    const { container, file, hasExtra, lines } = await buildEggContainerPayload(
        egg,
        guildInfo.lang,
        false
    );

    const actor = actorId ? await fetchDiscordUser(actorId) : null;
    const actorName = escapeMarkdown(
        actor?.global_name || actor?.username || (actorId ? `User ${actorId}` : "Unknown")
    );
    const username = escapeMarkdown(actor?.username || (actorId ? actorId.toString() : "unknown"));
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

    const components: Record<string, unknown>[] = [{ type: 10, content: intro }, container];

    if (hasExtra) {
        components.push({
            type: 1,
            components: [
                {
                    type: 2,
                    style: 1,
                    label: getNestedString(
                        lines,
                        ["log", "show_extra_attachment"],
                        "Show Extra Attachment"
                    ),
                    custom_id: `seggs:egg:extra:${egg.id}`
                }
            ]
        });
    }

    components.push({
        type: 1,
        components: [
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
    });

    await postChannelMessage(guildInfo.logch.toString(), { flags: CV2_FLAGS, components }, file);
}

export async function postReportLog(
    report: { id: bigint; reason: string | null },
    egg: LogEggPayload,
    reporterId: bigint
): Promise<bigint | null> {
    const channelId = env.REPORT_CHANNEL?.trim();
    if (!channelId || !env.DISCORD_TOKEN) return null;

    const reporter = await fetchDiscordUser(reporterId);
    const reporterName = reporter?.username ?? reporterId.toString();

    const { container, file, hasExtra } = await buildEggContainerPayload(egg, "en", true);

    const intro = `New report from **${reporterName}** (${reporterId.toString()}).\n**Reason**: ${report.reason ?? ""}`;
    const components: Record<string, unknown>[] = [{ type: 10, content: intro }, container];

    if (hasExtra) {
        components.push({
            type: 1,
            components: [
                {
                    type: 2,
                    style: 1,
                    label: "Show Extra Attachment",
                    custom_id: `seggs:egg:extra:${egg.id}`
                }
            ]
        });
    }

    components.push({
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
    });

    const msg = await postChannelMessage(channelId, { flags: CV2_FLAGS, components }, file);
    if (!msg?.id || !/^\d+$/.test(msg.id)) return null;
    return BigInt(msg.id);
}
