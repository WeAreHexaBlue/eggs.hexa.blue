import { inArray } from "drizzle-orm";

import { db } from "$lib/server/db";
import { duser } from "$lib/server/db/bot-schema";
import { fetchDiscordGuild, fetchDiscordUser } from "$lib/server/discord";
import { getBotLanguages, type BotLanguage } from "$lib/server/languages";
import { getActiveSupporterIds } from "$lib/server/supporter";

import { guildIconUrl } from "$lib/server/utils";

const FALLBACK_LANGUAGES: BotLanguage[] = [
    { code: "en", name: "English" },
    { code: "it", name: "Italiano" }
];

export async function listLanguagesSafe(): Promise<BotLanguage[]> {
    try {
        const list = await getBotLanguages();
        return list.length > 0 ? list : FALLBACK_LANGUAGES;
    } catch {
        return FALLBACK_LANGUAGES;
    }
}

export interface WebUserProfile {
    id: string | null;
    displayName: string;
    username: string | null;
    avatarUrl: string | null;
    isPublic: boolean;
    isSupporter: boolean;
    linkable: boolean;
}

export interface WebGuildSummary {
    id: string;
    name: string;
    iconUrl: string | null;
}

export function discordUserAvatarUrl(id: string | bigint, avatar?: string | null): string | null {
    if (!avatar) return null;
    if (avatar.startsWith("http://") || avatar.startsWith("https://")) return avatar;
    const ext = avatar.startsWith("a_") ? "gif" : "png";
    return `https://cdn.discordapp.com/avatars/${id.toString()}/${avatar}.${ext}?size=128`;
}

export function discordGuildIconUrl(id: string | bigint, icon?: string | null): string | null {
    return guildIconUrl(id, icon, 128);
}

export async function resolveWebUserProfiles(
    userIds: Array<bigint | string | null | undefined>,
    opts: {
        viewerUserId?: bigint | null;
        isGlobalMod?: boolean;
        publicMap?: Map<string, boolean>;
    } = {}
): Promise<Record<string, WebUserProfile>> {
    const uniqueIds = [
        ...new Set(
            userIds
                .map((v) => (v !== null && v !== undefined ? v.toString().trim() : ""))
                .filter((v) => /^\d+$/.test(v))
        )
    ];

    if (uniqueIds.length === 0) return {};

    const publicLookup = new Map<string, boolean>(opts.publicMap ?? []);
    const missingPublicIds = uniqueIds.filter((id) => !publicLookup.has(id));
    const [dbRows, supporterIds] = await Promise.all([
        missingPublicIds.length > 0
            ? db
                  .select({ id: duser.id, public: duser.public })
                  .from(duser)
                  .where(
                      inArray(
                          duser.id,
                          missingPublicIds.map((id) => BigInt(id))
                      )
                  )
            : Promise.resolve([]),
        getActiveSupporterIds()
    ]);
    for (const row of dbRows) {
        publicLookup.set(row.id.toString(), row.public);
    }

    const viewerId =
        opts.viewerUserId !== undefined && opts.viewerUserId !== null
            ? opts.viewerUserId.toString()
            : null;

    const entries = await Promise.all(
        uniqueIds.map(async (id): Promise<[string, WebUserProfile]> => {
            const info = await fetchDiscordUser(id);
            const isPublic = publicLookup.get(id) ?? true;
            const isSelf = viewerId !== null && viewerId === id;
            const reveal = isPublic || isSelf || Boolean(opts.isGlobalMod);

            const fallbackName = `Collector #${id.slice(-4)}`;
            const displayName = reveal
                ? info?.global_name || info?.username || fallbackName
                : info?.global_name || "Private User";

            return [
                id,
                {
                    id: reveal ? id : null,
                    displayName,
                    username: reveal ? (info?.username ?? null) : null,
                    avatarUrl: reveal ? discordUserAvatarUrl(id, info?.avatar) : null,
                    isPublic,
                    isSupporter: reveal && supporterIds.has(id),
                    linkable: reveal
                }
            ];
        })
    );

    return Object.fromEntries(entries);
}

export async function resolveWebGuildSummaries(
    guildIds: Array<bigint | string | null | undefined>
): Promise<Record<string, WebGuildSummary>> {
    const uniqueIds = [
        ...new Set(
            guildIds
                .map((v) => (v !== null && v !== undefined ? v.toString().trim() : ""))
                .filter((v) => /^\d+$/.test(v))
        )
    ];

    if (uniqueIds.length === 0) return {};

    const results: Array<[string, WebGuildSummary]> = new Array(uniqueIds.length);
    const concurrency = Math.min(8, uniqueIds.length);
    let nextIndex = 0;

    async function worker() {
        while (nextIndex < uniqueIds.length) {
            const idx = nextIndex++;
            const id = uniqueIds[idx];
            const info = await fetchDiscordGuild(id);
            results[idx] = [
                id,
                {
                    id,
                    name: info?.name ?? `Server #${id.slice(-4)}`,
                    iconUrl: discordGuildIconUrl(id, info?.icon)
                }
            ];
        }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    return Object.fromEntries(results);
}
