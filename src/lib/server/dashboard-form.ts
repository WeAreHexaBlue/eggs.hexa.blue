import { RATINGS } from "$lib";
import { MAX_PG_BIGINT } from "$lib/server/api/http";
import {
    isValidAutoDropInterval,
    isValidEggboardEmojiInput,
    parseCustomDiscordEmojiId
} from "$lib/server/boosts";
import { isValidEggboardThreshold } from "$lib/server/eggboard";
import {
    CHANNEL_RATING_KEYS,
    isChannelRatingKey,
    isRating,
    normalizeChannelRatings,
    parseChannelRatingsJson
} from "$lib/server/guild-settings";
import type { GuildPatchInput, GuildRow } from "$lib/server/services/guilds";
import type { BotLanguage } from "$lib/server/languages";
import { createGuildInvite, fetchGuildEmojis } from "$lib/server/utils";

export function textChannels(channels: DiscordChannel[]): DiscordChannel[] {
    return channels.filter((channel) => channel.type === 0 || channel.type === 5);
}

export function inviteChannel(botGuild: DiscordGuild, channels: DiscordChannel[]): string | null {
    const available = textChannels(channels);

    if (botGuild.rules_channel_id) {
        const rules = available.find((channel) => channel.id === botGuild.rules_channel_id);
        if (rules) return rules.id;
    }

    return available.find((channel) => channel.type === 0)?.id ?? available[0]?.id ?? null;
}

function collectRatings(data: FormData, name: string) {
    return data
        .getAll(name)
        .map(String)
        .filter(isRating)
        .filter((rating, index, all) => all.indexOf(rating) === index)
        .sort((a, b) => RATINGS.indexOf(a) - RATINGS.indexOf(b));
}

function parseChannelRatingsInput(
    value: FormDataEntryValue | null
): ReturnType<typeof normalizeChannelRatings> | null {
    if (typeof value !== "string") return null;

    let parsed: unknown;

    try {
        parsed = JSON.parse(value);
    } catch {
        return null;
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;

    const record = parsed as Record<string, unknown>;
    const keys = Object.keys(record);

    if (keys.some((key) => !isChannelRatingKey(key))) return null;
    if (CHANNEL_RATING_KEYS.some((key) => !Array.isArray(record[key]))) return null;

    const normalized = normalizeChannelRatings(record);
    const normalizedCount = CHANNEL_RATING_KEYS.reduce(
        (total, key) => total + normalized[key].length,
        0
    );
    const inputCount = CHANNEL_RATING_KEYS.reduce(
        (total, key) => total + (record[key] as unknown[]).length,
        0
    );

    // A mismatch means an entry was invalid or duplicated.
    return normalizedCount === inputCount ? normalized : null;
}

export async function parseDashboardForm(opts: {
    guildId: string;
    data: FormData;
    languages: BotLanguage[];
    botGuild: DiscordGuild;
    channels: DiscordChannel[];
    current: GuildRow;
    boostTier: number;
}): Promise<{ ok: true; patch: GuildPatchInput } | { ok: false; status: number; error: string }> {
    const { guildId, data, languages, botGuild, channels, current, boostTier } = opts;

    const lang = String(data.get("lang") ?? "");
    if (!languages.some((language) => language.code === lang)) {
        return { ok: false, status: 400, error: "invalid_lang" };
    }

    const normalRatings = collectRatings(data, "ratings.normal");
    const nsfwRatings = collectRatings(data, "ratings.nsfw");
    if (normalRatings.length === 0 || nsfwRatings.length === 0) {
        return { ok: false, status: 400, error: "invalid_ratings" };
    }
    if (normalRatings.includes("EXPLICIT")) {
        return { ok: false, status: 400, error: "explicit_normal" };
    }

    const channelRatings = parseChannelRatingsInput(data.get("channelRatings"));
    if (!channelRatings) return { ok: false, status: 400, error: "invalid_channel_ratings" };

    const textChs = textChannels(channels);
    const validTextChannelIds = new Set(textChs.map((c) => c.id));
    const nsfwChannelIds = new Set(textChs.filter((c) => Boolean(c.nsfw)).map((c) => c.id));
    const currentChannelRatings = parseChannelRatingsJson(current.channelRatingsRaw);
    const existingOverrideIds = new Set(
        CHANNEL_RATING_KEYS.flatMap((key) => currentChannelRatings[key])
    );
    const existingExplicitIds = new Set(currentChannelRatings.explicit);

    const logchValue = String(data.get("logch") ?? "");
    if (
        logchValue &&
        (!/^[1-9]\d{0,18}$/.test(logchValue) || BigInt(logchValue) > MAX_PG_BIGINT)
    ) {
        return { ok: false, status: 400, error: "invalid_logch" };
    }
    if (
        logchValue &&
        !validTextChannelIds.has(logchValue) &&
        logchValue !== current.logch?.toString()
    ) {
        return { ok: false, status: 400, error: "invalid_logch" };
    }

    for (const key of CHANNEL_RATING_KEYS) {
        for (const chId of channelRatings[key]) {
            if (!validTextChannelIds.has(chId) && !existingOverrideIds.has(chId)) {
                return { ok: false, status: 400, error: "invalid_channel_ratings" };
            }
            if (
                key === "explicit" &&
                !nsfwChannelIds.has(chId) &&
                !existingExplicitIds.has(chId)
            ) {
                return { ok: false, status: 400, error: "invalid_channel_ratings" };
            }
        }
    }

    const battleMinutes = Number(data.get("battleTime"));
    if (!Number.isSafeInteger(battleMinutes) || battleMinutes < 1 || battleMinutes > 1_000_000) {
        return { ok: false, status: 400, error: "invalid_battle_time" };
    }

    const eggboardChannelValue = String(data.get("eggboardChannelId") ?? "");
    if (
        eggboardChannelValue &&
        (!/^[1-9]\d{0,18}$/.test(eggboardChannelValue) ||
            BigInt(eggboardChannelValue) > MAX_PG_BIGINT)
    ) {
        return { ok: false, status: 400, error: "invalid_eggboard_channel" };
    }
    if (
        eggboardChannelValue &&
        !validTextChannelIds.has(eggboardChannelValue) &&
        eggboardChannelValue !== current.eggboardChannelId?.toString()
    ) {
        return { ok: false, status: 400, error: "invalid_eggboard_channel" };
    }

    const eggboardThreshold = Number(data.get("eggboardThreshold"));
    if (!isValidEggboardThreshold(eggboardThreshold)) {
        return { ok: false, status: 400, error: "invalid_eggboard_threshold" };
    }

    let nextEggboardEmoji = current.eggboardEmoji ?? null;
    let nextAutoDropChannelId = current.autoDropChannelId ?? null;
    let nextAutoDropInterval = current.autoDropIntervalHours ?? null;

    if (boostTier >= 1) {
        if (data.has("eggboardEmoji")) {
            const rawEmoji = String(data.get("eggboardEmoji") ?? "").trim();
            if (!rawEmoji) {
                nextEggboardEmoji = null;
            } else {
                if (!isValidEggboardEmojiInput(rawEmoji)) {
                    return { ok: false, status: 400, error: "invalid_eggboard_emoji" };
                }
                const customId = parseCustomDiscordEmojiId(rawEmoji);
                if (customId) {
                    let emojis: Awaited<ReturnType<typeof fetchGuildEmojis>>;
                    try {
                        emojis = await fetchGuildEmojis(guildId);
                    } catch {
                        return { ok: false, status: 502, error: "save_failed" };
                    }
                    if (!emojis.some((e) => e.id === customId)) {
                        return { ok: false, status: 400, error: "invalid_eggboard_emoji" };
                    }
                }
                nextEggboardEmoji = rawEmoji;
            }
        }

        if (data.has("autoDropChannelId")) {
            const rawCh = String(data.get("autoDropChannelId") ?? "").trim();
            if (!rawCh) {
                nextAutoDropChannelId = null;
            } else if (
                !/^[1-9]\d{0,18}$/.test(rawCh) ||
                BigInt(rawCh) > MAX_PG_BIGINT ||
                (!validTextChannelIds.has(rawCh) &&
                    rawCh !== current.autoDropChannelId?.toString())
            ) {
                return { ok: false, status: 400, error: "invalid_auto_drop_channel" };
            } else {
                nextAutoDropChannelId = BigInt(rawCh);
            }
        }

        if (data.has("autoDropIntervalHours")) {
            const rawInt = String(data.get("autoDropIntervalHours") ?? "").trim();
            if (!rawInt) {
                nextAutoDropInterval = null;
            } else {
                const parsedInt = Number(rawInt);
                if (!isValidAutoDropInterval(parsedInt)) {
                    return { ok: false, status: 400, error: "invalid_auto_drop_interval" };
                }
                // Preserve a previously configured 3h interval when downgraded to Tier 1 so unrelated saves still work.
                if (
                    parsedInt === 3 &&
                    boostTier < 2 &&
                    current.autoDropIntervalHours !== 3
                ) {
                    return { ok: false, status: 403, error: "boost_tier_2_required" };
                }
                nextAutoDropInterval = parsedInt;
            }
        }
    }

    const isPublic = data.get("public") === "on";
    let invite = current.invite;
    if (isPublic && !invite) {
        const channelId = inviteChannel(botGuild, channels);
        if (!channelId) return { ok: false, status: 400, error: "invite_failed" };
        invite = await createGuildInvite(channelId);
        if (!invite) return { ok: false, status: 400, error: "invite_failed" };
    } else if (!isPublic) {
        invite = null;
    }

    return {
        ok: true,
        patch: {
            lang,
            allow_ext_lang: data.get("allowExtLang") === "on",
            view_join_button: data.get("viewJoinButton") === "on",
            description: String(data.get("description") ?? ""),
            invite,
            logch: logchValue ? BigInt(logchValue) : null,
            ratings: { normal: normalRatings, nsfw: nsfwRatings },
            battle_time_minutes: battleMinutes,
            channel_ratings: channelRatings,
            eggboard_channel_id: eggboardChannelValue ? BigInt(eggboardChannelValue) : null,
            eggboard_threshold: eggboardThreshold,
            eggboard_secret_enabled: data.get("eggboardSecretEnabled") === "on",
            eggboard_emoji: nextEggboardEmoji,
            auto_drop_channel_id: nextAutoDropChannelId,
            auto_drop_interval_hours: nextAutoDropInterval
        }
    };
}
