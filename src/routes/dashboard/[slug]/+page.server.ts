import { fail, redirect } from "@sveltejs/kit";

import { RATINGS } from "$lib";
import { localizedHref } from "$lib/i18n";
import { ApiError, MAX_PG_BIGINT } from "$lib/server/api/http";
import {
    isValidAutoDropInterval,
    isValidEggboardEmojiInput,
    parseCustomDiscordEmojiId
} from "$lib/server/boosts";
import { isValidEggboardThreshold, normalizeEggboardThreshold } from "$lib/server/eggboard";
import { getBotLanguages } from "$lib/server/languages";
import {
    CHANNEL_RATING_KEYS,
    isChannelRatingKey,
    isRating,
    microsecondsToMinutes,
    normalizeChannelRatings,
    normalizeRatings,
    parseChannelRatingsJson
} from "$lib/server/guild-settings";
import { getGuildBoostSummary } from "$lib/server/services/boosts";
import { getOrCreateGuildRow, updateGuildRow } from "$lib/server/services/guilds";
import { getGuildReachStats } from "$lib/server/services/servers";
import {
    botOAuthUrl,
    createGuildInvite,
    fetchBotGuild,
    fetchGuildChannels,
    fetchGuildEmojis,
    getGuild,
    guildIconUrl,
    manageCheck,
    protect
} from "$lib/server/utils";
import { resolveWebUserProfiles } from "$lib/server/web-profiles";

function textChannels(channels: DiscordChannel[]): DiscordChannel[] {
    return channels.filter((channel) => channel.type === 0 || channel.type === 5);
}

function inviteChannel(botGuild: DiscordGuild, channels: DiscordChannel[]): string | null {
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

export async function load({ locals, request, params, parent }) {
    if (!/^[1-9]\d{0,18}$/.test(params.slug) || BigInt(params.slug) > MAX_PG_BIGINT) {
        redirect(303, localizedHref("/dashboard"));
    }
    if (!locals.user) await protect(request, localizedHref(`/dashboard/${params.slug}`));

    const userGuild = await getGuild(locals, request, params);
    manageCheck(userGuild);

    const { viewerDiscordId, viewerIsGlobalMod } = await parent();
    const viewerUserId = viewerDiscordId ? BigInt(viewerDiscordId) : null;

    const languages = await getBotLanguages();
    const botGuild = await fetchBotGuild(params.slug);

    if (!botGuild) redirect(302, botOAuthUrl(params.slug));

    const channels = (await fetchGuildChannels(params.slug))
        .map((channel) => ({
            id: channel.id,
            name: channel.name,
            type: channel.type,
            position: channel.position,
            parentId: channel.parent_id,
            nsfw: Boolean(channel.nsfw)
        }))
        .sort((a, b) => a.position - b.position);

    const guildIdBig = BigInt(params.slug);
    const [row, reach, boost] = await Promise.all([
        getOrCreateGuildRow(guildIdBig),
        getGuildReachStats(guildIdBig),
        getGuildBoostSummary(guildIdBig, { viewerUserId, viewerIsGlobalMod })
    ]);
    const boosterProfiles =
        boost.public_booster_ids.length > 0
            ? await resolveWebUserProfiles(boost.public_booster_ids, {
                  viewerUserId,
                  isGlobalMod: viewerIsGlobalMod
              })
            : {};

    return {
        guild: {
            id: params.slug,
            name: botGuild.name ?? userGuild.name,
            icon: guildIconUrl(params.slug, botGuild.icon ?? userGuild.icon, 256)
        },
        reach,
        boost,
        boosterProfiles,
        settings: {
            lang: row.lang,
            allowExtLang: row.allowExtLang,
            viewJoinButton: row.viewJoinButton,
            description: row.description ?? "",
            public: Boolean(row.invite),
            logch: row.logch?.toString() ?? "",
            ratings: normalizeRatings(row.ratings),
            channelRatings: parseChannelRatingsJson(row.channelRatingsRaw),
            battleTime: microsecondsToMinutes(Number(row.battleTime)),
            eggboardChannelId: row.eggboardChannelId?.toString() ?? "",
            eggboardThreshold: normalizeEggboardThreshold(row.eggboardThreshold),
            eggboardSecretEnabled: row.eggboardSecretEnabled,
            eggboardEmoji: row.eggboardEmoji ?? "",
            autoDropChannelId: row.autoDropChannelId?.toString() ?? "",
            autoDropIntervalHours: row.autoDropIntervalHours
                ? String(row.autoDropIntervalHours)
                : ""
        },
        languages,
        channels
    };
}

export const actions = {
    default: async ({ locals, request, params }) => {
        if (!locals.user) return fail(401, { error: "unauthorized" });
        if (!/^[1-9]\d{0,18}$/.test(params.slug) || BigInt(params.slug) > MAX_PG_BIGINT) {
            return fail(404, { error: "not_found" });
        }

        const userGuild = await getGuild(locals, request, params);
        manageCheck(userGuild);

        const botGuild = await fetchBotGuild(params.slug);

        if (!botGuild) return fail(409, { error: "bot_missing" });

        const languages = await getBotLanguages();
        const data = await request.formData();

        const lang = String(data.get("lang") ?? "");

        if (!languages.some((language) => language.code === lang)) {
            return fail(400, { error: "invalid_lang" });
        }

        const normalRatings = collectRatings(data, "ratings.normal");
        const nsfwRatings = collectRatings(data, "ratings.nsfw");

        if (normalRatings.length === 0 || nsfwRatings.length === 0) {
            return fail(400, { error: "invalid_ratings" });
        }

        if (normalRatings.includes("EXPLICIT")) {
            return fail(400, { error: "explicit_normal" });
        }

        const channelRatings = parseChannelRatingsInput(data.get("channelRatings"));

        if (!channelRatings) return fail(400, { error: "invalid_channel_ratings" });

        let channels: DiscordChannel[];
        try {
            channels = await fetchGuildChannels(params.slug);
        } catch {
            return fail(502, { error: "save_failed" });
        }

        const textChs = textChannels(channels);
        const validTextChannelIds = new Set(textChs.map((c) => c.id));
        const nsfwChannelIds = new Set(textChs.filter((c) => Boolean(c.nsfw)).map((c) => c.id));
        const current = await getOrCreateGuildRow(BigInt(params.slug));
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
            return fail(400, { error: "invalid_logch" });
        }

        if (
            logchValue &&
            !validTextChannelIds.has(logchValue) &&
            logchValue !== current.logch?.toString()
        ) {
            return fail(400, { error: "invalid_logch" });
        }

        for (const key of CHANNEL_RATING_KEYS) {
            for (const chId of channelRatings[key]) {
                if (!validTextChannelIds.has(chId) && !existingOverrideIds.has(chId)) {
                    return fail(400, { error: "invalid_channel_ratings" });
                }
                if (
                    key === "explicit" &&
                    !nsfwChannelIds.has(chId) &&
                    !existingExplicitIds.has(chId)
                ) {
                    return fail(400, { error: "invalid_channel_ratings" });
                }
            }
        }

        const battleMinutes = Number(data.get("battleTime"));

        if (
            !Number.isSafeInteger(battleMinutes) ||
            battleMinutes < 1 ||
            battleMinutes > 1_000_000
        ) {
            return fail(400, { error: "invalid_battle_time" });
        }

        const eggboardChannelValue = String(data.get("eggboardChannelId") ?? "");

        if (
            eggboardChannelValue &&
            (!/^[1-9]\d{0,18}$/.test(eggboardChannelValue) ||
                BigInt(eggboardChannelValue) > MAX_PG_BIGINT)
        ) {
            return fail(400, { error: "invalid_eggboard_channel" });
        }

        if (
            eggboardChannelValue &&
            !validTextChannelIds.has(eggboardChannelValue) &&
            eggboardChannelValue !== current.eggboardChannelId?.toString()
        ) {
            return fail(400, { error: "invalid_eggboard_channel" });
        }

        const eggboardThreshold = Number(data.get("eggboardThreshold"));
        if (!isValidEggboardThreshold(eggboardThreshold)) {
            return fail(400, { error: "invalid_eggboard_threshold" });
        }

        const boost = await getGuildBoostSummary(BigInt(params.slug));
        let nextEggboardEmoji = current.eggboardEmoji ?? null;
        let nextAutoDropChannelId = current.autoDropChannelId ?? null;
        let nextAutoDropInterval = current.autoDropIntervalHours ?? null;

        if (boost.boost_tier >= 1) {
            if (data.has("eggboardEmoji")) {
                const rawEmoji = String(data.get("eggboardEmoji") ?? "").trim();
                if (!rawEmoji) {
                    nextEggboardEmoji = null;
                } else {
                    if (!isValidEggboardEmojiInput(rawEmoji)) {
                        return fail(400, { error: "invalid_eggboard_emoji" });
                    }
                    const customId = parseCustomDiscordEmojiId(rawEmoji);
                    if (customId) {
                        let emojis: Awaited<ReturnType<typeof fetchGuildEmojis>>;
                        try {
                            emojis = await fetchGuildEmojis(params.slug);
                        } catch {
                            return fail(502, { error: "save_failed" });
                        }
                        if (!emojis.some((e) => e.id === customId)) {
                            return fail(400, { error: "invalid_eggboard_emoji" });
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
                    return fail(400, { error: "invalid_auto_drop_channel" });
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
                        return fail(400, { error: "invalid_auto_drop_interval" });
                    }
                    if (parsedInt === 3 && boost.boost_tier < 2) {
                        return fail(403, { error: "boost_tier_2_required" });
                    }
                    nextAutoDropInterval = parsedInt;
                }
            }
        }

        const isPublic = data.get("public") === "on";
        let invite = current.invite;

        if (isPublic && !invite) {
            const channelId = inviteChannel(botGuild, channels);

            if (!channelId) return fail(400, { error: "invite_failed" });

            invite = await createGuildInvite(channelId);

            if (!invite) return fail(400, { error: "invite_failed" });
        } else if (!isPublic) {
            invite = null;
        }

        try {
            await updateGuildRow(BigInt(params.slug), {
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
            });
        } catch (error) {
            if (error instanceof ApiError) {
                return fail(error.status, { error: error.code });
            }
            console.error(error);
            return fail(500, { error: "save_failed" });
        }

        return { ok: true, code: "saved" };
    }
};
