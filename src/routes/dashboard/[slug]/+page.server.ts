import { fail, redirect } from "@sveltejs/kit";

import { localizedHref } from "$lib/i18n";
import { ApiError, MAX_PG_BIGINT } from "$lib/server/api/http";
import { parseDashboardForm } from "$lib/server/dashboard-form";
import { normalizeEggboardThreshold } from "$lib/server/eggboard";
import {
    microsecondsToMinutes,
    normalizeRatings,
    parseChannelRatingsJson
} from "$lib/server/guild-settings";
import { getBotLanguages } from "$lib/server/languages";
import { getGuildBoostSummary } from "$lib/server/services/boosts";
import { getOrCreateGuildRow, updateGuildRow } from "$lib/server/services/guilds";
import { getGuildReachStats } from "$lib/server/services/servers";
import {
    botOAuthUrl,
    fetchBotGuild,
    fetchGuildChannels,
    getGuild,
    guildIconUrl,
    manageCheck,
    protect
} from "$lib/server/utils";
import { resolveWebUserProfiles } from "$lib/server/web-profiles";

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

        const [languages, data, current, boost] = await Promise.all([
            getBotLanguages(),
            request.formData(),
            getOrCreateGuildRow(BigInt(params.slug)),
            getGuildBoostSummary(BigInt(params.slug))
        ]);

        let channels: DiscordChannel[];
        try {
            channels = await fetchGuildChannels(params.slug);
        } catch {
            return fail(502, { error: "save_failed" });
        }

        const parsed = await parseDashboardForm({
            guildId: params.slug,
            data,
            languages,
            botGuild,
            channels,
            current,
            boostTier: boost.boost_tier
        });
        if (!parsed.ok) {
            return fail(parsed.status, { error: parsed.error });
        }

        try {
            await updateGuildRow(BigInt(params.slug), parsed.patch);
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
